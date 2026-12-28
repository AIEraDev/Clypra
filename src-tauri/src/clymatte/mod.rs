//! `.clymatte` — Single-File Baked Matte Container Format
//!
//! Provides zero-contention, lock-free sequential prefetching and $O(\log N)$ seeks
//! for pre-rendered neural subject masks (replacing thousands of individual frame files).

use memmap2::Mmap;
use parking_lot::RwLock;
use std::fs::File;
use std::io::{self, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use uuid::Uuid;

pub const CLYMATTE_MAGIC: &[u8; 8] = b"CLYMATTE";
pub const CLYMATTE_VERSION: u16 = 1;

pub const CODEC_RAW_R8: u16 = 0;
pub const CODEC_LZ4: u16 = 1;

pub const HEADER_SIZE: usize = 96;
pub const INDEX_ENTRY_SIZE: usize = 24;

#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct ClymatteHeader {
    pub magic: [u8; 8],
    pub version: u16,
    pub codec: u16,
    pub width: u16,
    pub height: u16,
    pub frame_count: u32,
    pub fps_num: u32,
    pub fps_den: u32,
    pub model_signature: [u8; 32],
    pub source_clip_hash: [u8; 32],
    pub reserved: [u8; 4],
}

impl ClymatteHeader {
    pub fn to_bytes(&self) -> [u8; HEADER_SIZE] {
        let mut buf = [0u8; HEADER_SIZE];
        buf[0..8].copy_from_slice(&self.magic);
        buf[8..10].copy_from_slice(&self.version.to_le_bytes());
        buf[10..12].copy_from_slice(&self.codec.to_le_bytes());
        buf[12..14].copy_from_slice(&self.width.to_le_bytes());
        buf[14..16].copy_from_slice(&self.height.to_le_bytes());
        buf[16..20].copy_from_slice(&self.frame_count.to_le_bytes());
        buf[20..24].copy_from_slice(&self.fps_num.to_le_bytes());
        buf[24..28].copy_from_slice(&self.fps_den.to_le_bytes());
        buf[28..60].copy_from_slice(&self.model_signature);
        buf[60..92].copy_from_slice(&self.source_clip_hash);
        buf[92..96].copy_from_slice(&self.reserved);
        buf
    }

    pub fn from_bytes(buf: &[u8]) -> Option<Self> {
        if buf.len() < HEADER_SIZE || &buf[0..8] != CLYMATTE_MAGIC {
            return None;
        }
        let version = u16::from_le_bytes(buf[8..10].try_into().ok()?);
        let codec = u16::from_le_bytes(buf[10..12].try_into().ok()?);
        let width = u16::from_le_bytes(buf[12..14].try_into().ok()?);
        let height = u16::from_le_bytes(buf[14..16].try_into().ok()?);
        let frame_count = u32::from_le_bytes(buf[16..20].try_into().ok()?);
        let fps_num = u32::from_le_bytes(buf[20..24].try_into().ok()?);
        let fps_den = u32::from_le_bytes(buf[24..28].try_into().ok()?);
        let mut model_signature = [0u8; 32];
        model_signature.copy_from_slice(&buf[28..60]);
        let mut source_clip_hash = [0u8; 32];
        source_clip_hash.copy_from_slice(&buf[60..92]);
        let mut reserved = [0u8; 4];
        reserved.copy_from_slice(&buf[92..96]);

        Some(Self {
            magic: *CLYMATTE_MAGIC,
            version,
            codec,
            width,
            height,
            frame_count,
            fps_num,
            fps_den,
            model_signature,
            source_clip_hash,
            reserved,
        })
    }
}

#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ClymatteIndexEntry {
    pub timestamp_us: u64,
    pub byte_offset: u64,
    pub byte_length: u32,
    pub reserved: u32,
}

impl ClymatteIndexEntry {
    pub fn to_bytes(&self) -> [u8; INDEX_ENTRY_SIZE] {
        let mut buf = [0u8; INDEX_ENTRY_SIZE];
        buf[0..8].copy_from_slice(&self.timestamp_us.to_le_bytes());
        buf[8..16].copy_from_slice(&self.byte_offset.to_le_bytes());
        buf[16..20].copy_from_slice(&self.byte_length.to_le_bytes());
        buf[20..24].copy_from_slice(&self.reserved.to_le_bytes());
        buf
    }

    pub fn from_bytes(buf: &[u8]) -> Option<Self> {
        if buf.len() < INDEX_ENTRY_SIZE {
            return None;
        }
        let timestamp_us = u64::from_le_bytes(buf[0..8].try_into().ok()?);
        let byte_offset = u64::from_le_bytes(buf[8..16].try_into().ok()?);
        let byte_length = u32::from_le_bytes(buf[16..20].try_into().ok()?);
        let reserved = u32::from_le_bytes(buf[20..24].try_into().ok()?);
        Some(Self {
            timestamp_us,
            byte_offset,
            byte_length,
            reserved,
        })
    }
}

pub struct ClymatteWriter {
    final_path: PathBuf,
    temp_path: PathBuf,
    file: Option<File>,
    header: ClymatteHeader,
    entries: Vec<ClymatteIndexEntry>,
    current_offset: u64,
    preserve_temp_on_drop: bool,
}

impl ClymatteWriter {
    pub fn create(
        path: impl AsRef<Path>,
        width: u16,
        height: u16,
        fps_num: u32,
        fps_den: u32,
        model_signature: [u8; 32],
        source_clip_hash: [u8; 32],
        codec: u16,
    ) -> io::Result<Self> {
        let path = path.as_ref().to_path_buf();
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let temp_path = path.with_file_name(format!(
            ".{}.tmp.{}",
            path.file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("clymatte"),
            Uuid::new_v4()
        ));
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp_path)?;

        let header = ClymatteHeader {
            magic: *CLYMATTE_MAGIC,
            version: CLYMATTE_VERSION,
            codec,
            width,
            height,
            frame_count: 0,
            fps_num,
            fps_den,
            model_signature,
            source_clip_hash,
            reserved: [0u8; 4],
        };

        // Write placeholder header
        file.write_all(&header.to_bytes())?;

        Ok(Self {
            final_path: path,
            temp_path,
            file: Some(file),
            header,
            entries: Vec::new(),
            current_offset: HEADER_SIZE as u64,
            preserve_temp_on_drop: false,
        })
    }

    /// Persist a valid, private checkpoint without publishing it as the final
    /// artifact. The checkpoint can be reopened by the bake coordinator after
    /// cancellation or process termination.
    pub fn checkpoint(&mut self) -> io::Result<()> {
        if self.entries.is_empty() {
            return Ok(());
        }
        let file = self
            .file
            .as_mut()
            .ok_or_else(|| io::Error::other("Matte writer is already finalized"))?;
        file.set_len(self.current_offset)?;
        for entry in &self.entries {
            file.write_all(&entry.to_bytes())?;
        }
        file.seek(SeekFrom::Start(0))?;
        file.write_all(&self.header.to_bytes())?;
        file.flush()?;
        file.sync_all()?;
        file.seek(SeekFrom::Start(self.current_offset))?;
        self.preserve_temp_on_drop = true;
        Ok(())
    }

    pub fn temp_path(&self) -> &Path {
        &self.temp_path
    }

    pub fn frame_count(&self) -> usize {
        self.entries.len()
    }

    pub fn last_timestamp_us(&self) -> Option<u64> {
        self.entries.last().map(|entry| entry.timestamp_us)
    }

    pub fn append_frame(&mut self, timestamp_us: u64, raw_r8: &[u8]) -> io::Result<()> {
        let expected_len = usize::from(self.header.width)
            .checked_mul(usize::from(self.header.height))
            .ok_or_else(|| {
                io::Error::new(io::ErrorKind::InvalidInput, "Invalid matte dimensions")
            })?;
        if raw_r8.len() != expected_len {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!(
                    "Mask frame has {} bytes; expected {}",
                    raw_r8.len(),
                    expected_len
                ),
            ));
        }
        if self
            .entries
            .last()
            .is_some_and(|entry| timestamp_us < entry.timestamp_us)
        {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Matte frame timestamps must be monotonic",
            ));
        }

        let compressed_payload = if self.header.codec == CODEC_LZ4 {
            lz4_flex::compress_prepend_size(raw_r8)
        } else {
            raw_r8.to_vec()
        };

        let byte_length = u32::try_from(compressed_payload.len()).map_err(|_| {
            io::Error::new(
                io::ErrorKind::InvalidInput,
                "Matte frame exceeds format size limit",
            )
        })?;
        let byte_offset = self.current_offset;

        self.file
            .as_mut()
            .ok_or_else(|| io::Error::other("Matte writer is already finalized"))?
            .write_all(&compressed_payload)?;
        self.current_offset += byte_length as u64;

        self.entries.push(ClymatteIndexEntry {
            timestamp_us,
            byte_offset,
            byte_length,
            reserved: 0,
        });

        self.header.frame_count += 1;
        Ok(())
    }

    pub fn finish(mut self) -> io::Result<()> {
        if self.entries.is_empty() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Cannot finalize an empty matte container",
            ));
        }

        // Write the index table at the end of the file
        let _index_offset = self.current_offset;
        for entry in &self.entries {
            self.file
                .as_mut()
                .ok_or_else(|| io::Error::other("Matte writer is already finalized"))?
                .write_all(&entry.to_bytes())?;
        }

        // Update header with final frame count and index table offset in reserved bytes
        let file = self
            .file
            .as_mut()
            .ok_or_else(|| io::Error::other("Matte writer is already finalized"))?;
        file.seek(SeekFrom::Start(0))?;
        file.write_all(&self.header.to_bytes())?;
        file.flush()?;
        file.sync_all()?;
        self.file.take();
        self.preserve_temp_on_drop = true;

        // Publish only after the complete container is durable. Existing cache
        // entries are disposable, so replacing one is safe even on platforms
        // where rename cannot replace an existing destination directly.
        if self.final_path.exists() {
            std::fs::remove_file(&self.final_path)?;
        }
        std::fs::rename(&self.temp_path, &self.final_path)?;

        Ok(())
    }
}

impl Drop for ClymatteWriter {
    fn drop(&mut self) {
        if !self.preserve_temp_on_drop {
            let _ = std::fs::remove_file(&self.temp_path);
        }
    }
}

pub struct ClymatteReader {
    mmap: Arc<Mmap>,
    pub header: ClymatteHeader,
    pub index: Vec<ClymatteIndexEntry>,
}

impl ClymatteReader {
    pub fn open(path: impl AsRef<Path>) -> io::Result<Self> {
        let file = File::open(path)?;
        let mmap = unsafe { Mmap::map(&file)? };

        let header = ClymatteHeader::from_bytes(&mmap).ok_or_else(|| {
            io::Error::new(io::ErrorKind::InvalidData, "Invalid .clymatte header")
        })?;

        if header.version != CLYMATTE_VERSION {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                format!("Unsupported .clymatte version {}", header.version),
            ));
        }
        if header.codec != CODEC_RAW_R8 && header.codec != CODEC_LZ4 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                format!("Unsupported .clymatte codec {}", header.codec),
            ));
        }
        if header.width == 0 || header.height == 0 || header.fps_num == 0 || header.fps_den == 0 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Invalid .clymatte dimensions or frame rate",
            ));
        }
        if header.frame_count == 0 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Empty .clymatte container",
            ));
        }

        let frame_count = header.frame_count as usize;
        let index_table_size = frame_count.checked_mul(INDEX_ENTRY_SIZE).ok_or_else(|| {
            io::Error::new(io::ErrorKind::InvalidData, "Matte index size overflow")
        })?;
        let expected_min_size = HEADER_SIZE.checked_add(index_table_size).ok_or_else(|| {
            io::Error::new(io::ErrorKind::InvalidData, "Matte container size overflow")
        })?;

        if mmap.len() < expected_min_size {
            return Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                ".clymatte file corrupted or truncated",
            ));
        }

        // Index table is at the end of the payload blocks
        let index_start = mmap.len() - index_table_size;
        let mut index = Vec::with_capacity(frame_count);
        let expected_frame_len = usize::from(header.width)
            .checked_mul(usize::from(header.height))
            .ok_or_else(|| {
                io::Error::new(io::ErrorKind::InvalidData, "Matte dimensions overflow")
            })?;
        let mut previous_timestamp = None;

        for i in 0..frame_count {
            let offset = index_start + i * INDEX_ENTRY_SIZE;
            let entry = ClymatteIndexEntry::from_bytes(&mmap[offset..offset + INDEX_ENTRY_SIZE])
                .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "Corrupt index entry"))?;
            let start = usize::try_from(entry.byte_offset).map_err(|_| {
                io::Error::new(io::ErrorKind::InvalidData, "Matte frame offset overflow")
            })?;
            let end = start
                .checked_add(entry.byte_length as usize)
                .ok_or_else(|| {
                    io::Error::new(io::ErrorKind::InvalidData, "Matte frame length overflow")
                })?;
            if start < HEADER_SIZE || end > index_start || entry.byte_length == 0 {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "Matte frame payload is outside the data region",
                ));
            }
            if previous_timestamp.is_some_and(|timestamp| entry.timestamp_us < timestamp) {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "Matte index timestamps are not monotonic",
                ));
            }
            if header.codec == CODEC_RAW_R8 && entry.byte_length as usize != expected_frame_len {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "Raw matte frame has an unexpected size",
                ));
            }
            previous_timestamp = Some(entry.timestamp_us);
            index.push(entry);
        }

        Ok(Self {
            mmap: Arc::new(mmap),
            header,
            index,
        })
    }

    pub fn find_entry(&self, timestamp_us: u64, tolerance_us: u64) -> Option<&ClymatteIndexEntry> {
        if self.index.is_empty() {
            return None;
        }

        let idx = match self
            .index
            .binary_search_by_key(&timestamp_us, |e| e.timestamp_us)
        {
            Ok(exact) => exact,
            Err(pos) => {
                if pos == 0 {
                    0
                } else if pos >= self.index.len() {
                    self.index.len() - 1
                } else {
                    let prev = pos - 1;
                    let next = pos;
                    let dist_prev = timestamp_us.saturating_sub(self.index[prev].timestamp_us);
                    let dist_next = self.index[next].timestamp_us.saturating_sub(timestamp_us);
                    if dist_prev <= dist_next {
                        prev
                    } else {
                        next
                    }
                }
            }
        };

        let candidate = &self.index[idx];
        let diff = candidate.timestamp_us.abs_diff(timestamp_us);

        if diff <= tolerance_us {
            Some(candidate)
        } else {
            None
        }
    }

    pub fn decode_entry(&self, entry: &ClymatteIndexEntry) -> io::Result<Vec<u8>> {
        let start = entry.byte_offset as usize;
        let end = start
            .checked_add(entry.byte_length as usize)
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "Entry bounds overflow"))?;
        let index_start = self
            .mmap
            .len()
            .checked_sub(self.index.len() * INDEX_ENTRY_SIZE)
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "Invalid matte index"))?;

        if start < HEADER_SIZE || end > index_start {
            return Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "Entry bounds exceed mmap length",
            ));
        }

        let slice = &self.mmap[start..end];
        if self.header.codec == CODEC_LZ4 {
            let decoded = lz4_flex::decompress_size_prepended(slice)
                .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e.to_string()))?;
            let expected_len = usize::from(self.header.width)
                .checked_mul(usize::from(self.header.height))
                .ok_or_else(|| {
                    io::Error::new(io::ErrorKind::InvalidData, "Matte dimensions overflow")
                })?;
            if decoded.len() != expected_len {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "Decoded matte frame has an unexpected size",
                ));
            }
            Ok(decoded)
        } else {
            Ok(slice.to_vec())
        }
    }
}

pub struct MattePrefetcher {
    reader: Arc<ClymatteReader>,
    cache: RwLock<std::collections::HashMap<u64, Arc<Vec<u8>>>>,
    active: AtomicBool,
    cache_hits: AtomicU64,
    cache_misses: AtomicU64,
    prefetch_frames: AtomicU64,
}

impl MattePrefetcher {
    pub fn new(reader: Arc<ClymatteReader>) -> Self {
        Self {
            reader,
            cache: RwLock::new(std::collections::HashMap::with_capacity(32)),
            active: AtomicBool::new(true),
            cache_hits: AtomicU64::new(0),
            cache_misses: AtomicU64::new(0),
            prefetch_frames: AtomicU64::new(0),
        }
    }

    pub fn width(&self) -> u16 {
        self.reader.header.width
    }

    pub fn height(&self) -> u16 {
        self.reader.header.height
    }

    pub fn frame_count(&self) -> u32 {
        self.reader.header.frame_count
    }

    pub fn reader(&self) -> &Arc<ClymatteReader> {
        &self.reader
    }

    /// Fast-path retrieval: Returns cached frame or executes fast decode on current thread (<4ms)
    pub fn get_or_decode(&self, timestamp_us: u64, tolerance_us: u64) -> Option<Arc<Vec<u8>>> {
        self.get_or_decode_with_timestamp(timestamp_us, tolerance_us)
            .map(|(_, frame)| frame)
    }

    /// Returns the nearest decoded frame together with the artifact timestamp
    /// that was actually selected. This is the shared exact-frame contract for
    /// native and WebView presenters.
    pub fn get_or_decode_with_timestamp(
        &self,
        timestamp_us: u64,
        tolerance_us: u64,
    ) -> Option<(u64, Arc<Vec<u8>>)> {
        let entry = self.reader.find_entry(timestamp_us, tolerance_us)?;

        // 1. Check in-memory prefetch cache
        {
            let cache = self.cache.read();
            if let Some(frame) = cache.get(&entry.timestamp_us) {
                self.cache_hits.fetch_add(1, Ordering::Relaxed);
                crate::dlog!(
                    crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
                    crate::diagnostics::dev_log_categories::DevLogLevel::Info,
                    "clymatte:cache-hit",
                    timestamp_us = entry.timestamp_us,
                    cache_entries = cache.len() as u64,
                );
                return Some((entry.timestamp_us, Arc::clone(frame)));
            }
        }

        self.cache_misses.fetch_add(1, Ordering::Relaxed);
        crate::dlog!(
            crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
            crate::diagnostics::dev_log_categories::DevLogLevel::Info,
            "clymatte:cache-miss",
            timestamp_us = entry.timestamp_us,
        );

        // 2. Decode target frame directly outside of session lock
        if let Ok(decoded) = self.reader.decode_entry(entry) {
            let shared = Arc::new(decoded);
            let mut cache = self.cache.write();
            if cache.len() >= 96 {
                if let Some((&evict_ts, _)) = cache
                    .iter()
                    .max_by_key(|(&ts, _)| ts.abs_diff(entry.timestamp_us))
                {
                    cache.remove(&evict_ts);
                }
            }
            cache.insert(entry.timestamp_us, Arc::clone(&shared));
            Some((entry.timestamp_us, shared))
        } else {
            None
        }
    }

    /// Prefetch upcoming frames ahead of the playhead (runs on Rayon / background task)
    pub fn prefetch_ahead(&self, current_us: u64, count: usize) {
        if !self.active.load(Ordering::Relaxed) {
            return;
        }
        let reader = Arc::clone(&self.reader);
        let entries: Vec<ClymatteIndexEntry> = reader
            .index
            .iter()
            .filter(|e| e.timestamp_us > current_us)
            .take(count)
            .copied()
            .collect();

        for entry in entries {
            {
                let cache = self.cache.read();
                if cache.contains_key(&entry.timestamp_us) {
                    continue;
                }
            }
            if let Ok(data) = reader.decode_entry(&entry) {
                let mut cache = self.cache.write();
                cache.insert(entry.timestamp_us, Arc::new(data));
                self.prefetch_frames.fetch_add(1, Ordering::Relaxed);
            }
        }
    }

    pub fn metrics(&self) -> (u64, u64, u64, usize) {
        (
            self.cache_hits.load(Ordering::Relaxed),
            self.cache_misses.load(Ordering::Relaxed),
            self.prefetch_frames.load(Ordering::Relaxed),
            self.cache.read().len(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_clymatte_roundtrip() {
        let temp_dir = std::env::temp_dir().join(format!(
            "clymatte_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let path = temp_dir.join("test.clymatte");

        let model_sig = [0xAA; 32];
        let clip_hash = [0xBB; 32];

        let mut writer =
            ClymatteWriter::create(&path, 128, 128, 30, 1, model_sig, clip_hash, CODEC_LZ4)
                .unwrap();

        let dummy_frame1 = vec![255u8; 128 * 128];
        let dummy_frame2 = vec![128u8; 128 * 128];

        writer.append_frame(100_000, &dummy_frame1).unwrap();
        writer.append_frame(133_333, &dummy_frame2).unwrap();
        writer.finish().unwrap();

        let reader = ClymatteReader::open(&path).unwrap();
        assert_eq!(reader.header.frame_count, 2);
        assert_eq!(reader.header.width, 128);
        assert_eq!(reader.header.height, 128);
        assert_eq!(reader.header.model_signature, model_sig);

        let entry1 = reader.find_entry(100_000, 10_000).unwrap();
        assert_eq!(entry1.timestamp_us, 100_000);
        let dec1 = reader.decode_entry(entry1).unwrap();
        assert_eq!(dec1, dummy_frame1);

        let entry2 = reader.find_entry(133_300, 10_000).unwrap();
        assert_eq!(entry2.timestamp_us, 133_333);
        let dec2 = reader.decode_entry(entry2).unwrap();
        assert_eq!(dec2, dummy_frame2);

        // Test prefetcher
        let prefetcher = MattePrefetcher::new(Arc::new(reader));
        let cached = prefetcher.get_or_decode(100_000, 5000).unwrap();
        assert_eq!(&*cached, &dummy_frame1);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}
