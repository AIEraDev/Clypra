use std::fs;

use crate::filmstrip_engine::decoder::{get_decoder, VideoStreamMetadata};
use crate::models::{MediaMetadata, VideoMetadata};
use base64::Engine;

use super::path::normalize_file_path;

/// Unified media metadata extraction for images, videos, and audio.
/// Professional NLE approach: single probe pipeline for all media types.
#[tauri::command]
pub async fn get_media_metadata(path: String) -> Result<MediaMetadata, String> {
    let path = normalize_file_path(&path);
    let start = std::time::Instant::now();
    let filename = std::path::Path::new(&path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(&path);

    // Determine media type from extension
    let extension = std::path::Path::new(&path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();

    let result = match extension.as_str() {
        // Image formats - use image crate for native decoding
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "tiff" | "tif" => {
            get_image_metadata(&path).await
        }
        // Video/audio formats - use FFmpeg decoder
        _ => get_video_metadata_internal(&path).await,
    };

    if let Ok(ref meta) = result {
        log::debug!(
            "🦀 [get_media_metadata] [{}] Probed in {:?} ({}x{}, {:.2}s)",
            filename,
            start.elapsed(),
            meta.width,
            meta.height,
            meta.duration
        );
    } else if let Err(ref e) = result {
        log::debug!(
            "🦀 [get_media_metadata] [{}] Failed in {:?}: {}",
            filename,
            start.elapsed(),
            e
        );
    }

    result
}

/// Decode a still image into an exact-size RGBA8 buffer for the native
/// compositor. This is intentionally separate from the video frame decoder:
/// image layers must preserve alpha and must not be aspect-fit into a smaller
/// buffer than the layer contract declares.
#[tauri::command]
pub async fn decode_image_rgba(
    path: String,
    width: u32,
    height: u32,
) -> Result<tauri::ipc::Response, String> {
    if width == 0 || height == 0 || width > 8192 || height > 8192 {
        return Err("Still image decode dimensions are outside the native limit".to_string());
    }

    let rgba =
        tauri::async_runtime::spawn_blocking(move || decode_image_rgba_bytes(&path, width, height))
            .await
            .map_err(|error| format!("Still image decode task failed: {}", error))??;
    Ok(tauri::ipc::Response::new(rgba))
}

fn decode_dynamic_image_with_exif<R: std::io::BufRead + std::io::Seek>(
    reader: image::ImageReader<R>,
) -> Result<image::DynamicImage, String> {
    use image::ImageDecoder;

    let mut decoder = reader
        .with_guessed_format()
        .map_err(|error| format!("Failed to guess image format: {}", error))?
        .into_decoder()
        .map_err(|error| format!("Failed to create image decoder: {}", error))?;
    let orientation = decoder
        .orientation()
        .unwrap_or(image::metadata::Orientation::NoTransforms);
    let mut dyn_img = image::DynamicImage::from_decoder(decoder)
        .map_err(|error| format!("Failed to decode image: {}", error))?;
    dyn_img.apply_orientation(orientation);
    Ok(dyn_img)
}

pub fn decode_image_rgba_bytes(path: &str, width: u32, height: u32) -> Result<Vec<u8>, String> {
    let image = if path.starts_with("data:image/") || path.starts_with("data:") {
        let b64_str = if let Some(idx) = path.find(";base64,") {
            &path[idx + 8..]
        } else if let Some(idx) = path.find(',') {
            &path[idx + 1..]
        } else {
            path
        };
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(b64_str.trim())
            .map_err(|e| format!("Failed to decode base64 data URL: {}", e))?;
        let reader = image::ImageReader::new(std::io::Cursor::new(bytes));
        decode_dynamic_image_with_exif(reader)
            .map_err(|error| format!("Failed to decode image from memory: {}", error))?
            .to_rgba8()
    } else {
        let reader = image::ImageReader::open(path)
            .map_err(|error| format!("Failed to open still image {}: {}", path, error))?;
        decode_dynamic_image_with_exif(reader)
            .map_err(|error| format!("Failed to decode still image {}: {}", path, error))?
            .to_rgba8()
    };
    let resized = if image.width() == width && image.height() == height {
        image
    } else {
        image::imageops::resize(&image, width, height, image::imageops::FilterType::Triangle)
    };
    Ok(resized.into_raw())
}

/// Return the complete native stream contract used by deterministic preview
/// rendering. This intentionally remains separate from the legacy UI metadata
/// response so color and timestamp fields are not discarded.
#[tauri::command]
pub async fn get_video_render_metadata(path: String) -> Result<VideoStreamMetadata, String> {
    let decoder = get_decoder(&path).await?;
    let guard = decoder.lock().await;
    Ok(guard.metadata())
}

/// Extract metadata from image files using the image crate.
/// Handles: dimensions, alpha channel, EXIF orientation.
pub(super) async fn get_image_metadata(path: &str) -> Result<MediaMetadata, String> {
    use image::ImageDecoder;

    log::debug!("🦀 [get_image_metadata] Loading image: {}", path);

    let mut decoder = image::ImageReader::open(path)
        .map_err(|e| format!("Failed to open image: {}", e))?
        .with_guessed_format()
        .map_err(|e| format!("Failed to guess image format: {}", e))?
        .into_decoder()
        .map_err(|e| format!("Failed to create image decoder: {}", e))?;

    let orientation = decoder
        .orientation()
        .unwrap_or(image::metadata::Orientation::NoTransforms);
    let (raw_width, raw_height) = decoder.dimensions();
    let (width, height) = match orientation {
        image::metadata::Orientation::Rotate90
        | image::metadata::Orientation::Rotate270
        | image::metadata::Orientation::Rotate90FlipH
        | image::metadata::Orientation::Rotate270FlipH => (raw_height, raw_width),
        _ => (raw_width, raw_height),
    };

    let has_alpha = matches!(
        decoder.color_type(),
        image::ColorType::La8
            | image::ColorType::La16
            | image::ColorType::Rgba8
            | image::ColorType::Rgba16
            | image::ColorType::Rgba32F
    );

    let size = fs::metadata(path).map(|m| m.len()).unwrap_or(0);

    log::debug!(
        "🦀 [get_image_metadata] Dimensions: {}×{}, Alpha: {}",
        width,
        height,
        has_alpha
    );

    Ok(MediaMetadata {
        duration: 0.0,
        width,
        height,
        fps: 0.0,
        size,
        rotation: None,
        has_alpha: Some(has_alpha),
    })
}

/// Extract metadata from video/audio files using FFmpeg decoder.
/// Handles: dimensions, duration, fps, rotation, SAR.
pub(super) async fn get_video_metadata_internal(path: &str) -> Result<MediaMetadata, String> {
    match get_decoder(path).await {
        Ok(decoder) => {
            let guard = decoder.lock().await;

            // ✅ Use display_dimensions() which handles SAR + rotation
            let (width, height) = guard.display_dimensions();

            let duration = guard.duration;
            let fps = guard.fps();
            let rotation = guard.rotation();

            drop(guard);

            let size = fs::metadata(path).map(|m| m.len()).unwrap_or(0);

            log::debug!(
                "🦀 [get_video_metadata_internal] Display dimensions: {}×{}, Rotation: {}°",
                width,
                height,
                rotation
            );

            Ok(MediaMetadata {
                duration,
                width,
                height,
                fps,
                size,
                rotation: if rotation != 0 { Some(rotation) } else { None },
                has_alpha: None,
            })
        }
        Err(e) if e.contains("No video stream") => {
            // Audio-only file
            let size = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
            let duration = get_audio_duration(path).await.unwrap_or(0.0);

            Ok(MediaMetadata {
                duration,
                width: 0,
                height: 0,
                fps: 0.0,
                size,
                rotation: None,
                has_alpha: None,
            })
        }
        Err(e) => Err(e),
    }
}

/// Legacy command for backward compatibility.
/// New code should use get_media_metadata instead.
///
/// Use get_media_metadata for unified media type handling
#[deprecated(note = "Use get_media_metadata instead")]
#[tauri::command]
pub async fn get_video_metadata(path: String) -> Result<VideoMetadata, String> {
    log::debug!("⚠️  DEPRECATED: get_video_metadata called, use get_media_metadata instead");
    get_video_metadata_internal(&path).await
}

pub(super) async fn get_audio_duration(path: &str) -> Result<f64, String> {
    log::debug!(
        "[get_audio_duration] Attempting to get duration for: {}",
        path
    );

    let output = crate::commands::binary_resolver::create_async_command("ffprobe")
        .args([
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            path,
        ])
        .output()
        .await
        .map_err(|e| {
            log::debug!("[get_audio_duration] Failed to run ffprobe: {}", e);
            format!("Failed to run ffprobe: {}", e)
        })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        log::debug!("[get_audio_duration] ffprobe failed: {}", stderr);
        return Err(format!("ffprobe failed: {}", stderr));
    }

    let duration_str = String::from_utf8_lossy(&output.stdout);
    log::debug!("[get_audio_duration] ffprobe output: {}", duration_str);

    let duration = duration_str.trim().parse::<f64>().map_err(|e| {
        log::debug!(
            "[get_audio_duration] Failed to parse duration '{}': {}",
            duration_str,
            e
        );
        format!("Failed to parse duration: {}", e)
    })?;

    log::debug!(
        "[get_audio_duration] Successfully parsed duration: {}s",
        duration
    );
    Ok(duration)
}

/// Natively checks whether a media file exists on disk.
/// Bypasses webview plugin-fs permission scope restrictions.
#[tauri::command]
pub fn check_file_exists(path: String) -> bool {
    let normalized = normalize_file_path(&path);
    std::path::Path::new(&normalized).exists()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Build a minimal valid JPEG with an injected EXIF APP1 Orientation tag.
    fn make_jpeg_with_exif_orientation(
        width: u32,
        height: u32,
        top_rgb: [u8; 3],
        bottom_rgb: [u8; 3],
        exif_orientation: u16,
    ) -> Vec<u8> {
        let mut img = image::RgbImage::new(width, height);
        for y in 0..height {
            let color = if y < height / 2 { top_rgb } else { bottom_rgb };
            for x in 0..width {
                img.put_pixel(x, y, image::Rgb(color));
            }
        }
        let mut raw_jpeg = Vec::new();
        {
            let mut encoder =
                image::codecs::jpeg::JpegEncoder::new_with_quality(&mut raw_jpeg, 100);
            encoder
                .encode_image(&image::DynamicImage::ImageRgb8(img))
                .expect("JPEG encode should succeed");
        }
        // Raw JPEG starts with SOI (FF D8). Insert APP1 EXIF segment right after SOI.
        assert_eq!(&raw_jpeg[0..2], &[0xFF, 0xD8]);
        let mut app1 = Vec::new();
        // APP1 marker
        app1.extend_from_slice(&[0xFF, 0xE1]);
        // Length (big-endian, excludes the 2-byte marker itself): 2 + 6 + 8 + 2 + 12 + 4 = 34
        app1.extend_from_slice(&34u16.to_be_bytes());
        // "Exif\0\0"
        app1.extend_from_slice(b"Exif\0\0");
        // TIFF header (big-endian "MM", 0x002A, IFD0 offset = 8)
        app1.extend_from_slice(b"MM");
        app1.extend_from_slice(&42u16.to_be_bytes());
        app1.extend_from_slice(&8u32.to_be_bytes());
        // IFD0: 1 entry
        app1.extend_from_slice(&1u16.to_be_bytes());
        // Tag 0x0112 (Orientation), Type 3 (SHORT), Count 1, Value (u16 in upper 2 bytes of 4-byte field)
        app1.extend_from_slice(&0x0112u16.to_be_bytes());
        app1.extend_from_slice(&3u16.to_be_bytes());
        app1.extend_from_slice(&1u32.to_be_bytes());
        app1.extend_from_slice(&exif_orientation.to_be_bytes());
        app1.extend_from_slice(&0u16.to_be_bytes());
        // Next IFD offset = 0
        app1.extend_from_slice(&0u32.to_be_bytes());

        let mut out = Vec::with_capacity(raw_jpeg.len() + app1.len());
        out.extend_from_slice(&raw_jpeg[0..2]);
        out.extend_from_slice(&app1);
        out.extend_from_slice(&raw_jpeg[2..]);
        out
    }

    #[tokio::test]
    async fn test_decode_image_rgba_bytes_applies_exif_orientation_180_and_90() {
        let dir = std::env::temp_dir().join(format!(
            "clypra-exif-test-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();

        // Orientation 3 = 180 deg: raw top is red, raw bottom is blue.
        // After applying EXIF orientation 3, decoded top must be blue (B > R) and bottom must be red (R > B).
        let path_180 = dir.join("orient3.jpg");
        let jpeg_180 = make_jpeg_with_exif_orientation(16, 16, [255, 0, 0], [0, 0, 255], 3);
        std::fs::write(&path_180, &jpeg_180).unwrap();

        let rgba = decode_image_rgba_bytes(path_180.to_str().unwrap(), 16, 16)
            .expect("decode should succeed");
        // Top-left pixel (y=0, x=0)
        let top_r = rgba[0];
        let top_b = rgba[2];
        assert!(
            u16::from(top_b) > u16::from(top_r) + 100,
            "EXIF Orientation 3 (180°) should flip raw bottom (blue) to top, got R={top_r} B={top_b}"
        );

        // Orientation 6 = 90 deg CW: raw 16x8 becomes display 8x16.
        let path_90 = dir.join("orient6.jpg");
        let jpeg_90 = make_jpeg_with_exif_orientation(16, 8, [255, 0, 0], [0, 0, 255], 6);
        std::fs::write(&path_90, &jpeg_90).unwrap();

        let meta = get_image_metadata(path_90.to_str().unwrap())
            .await
            .expect("get_image_metadata should succeed");
        assert_eq!(
            (meta.width, meta.height),
            (8, 16),
            "EXIF Orientation 6 (90° CW) should swap raw 16x8 dimensions to 8x16"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }
}
