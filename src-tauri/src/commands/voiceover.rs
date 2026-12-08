//! Native CPAL Voiceover Capture Commands
//!
//! Captures live microphone audio directly via OS audio APIs (CoreAudio on macOS,
//! WASAPI on Windows, ALSA/Pulse on Linux), bypassing WebView `getUserMedia`
//! sandbox/silence issues and writing sample-accurate 16-bit PCM WAV files.

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, Sample, SampleFormat, SizedSample};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceoverInputDevice {
    pub id: String,
    pub name: String,
    pub is_default: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceoverCaptureResult {
    pub path: String,
    pub duration_secs: f64,
    pub size_bytes: usize,
    pub sample_rate: u32,
}

struct ActiveVoiceoverCapture {
    stop_tx: mpsc::Sender<()>,
    join_handle: Option<JoinHandle<()>>,
    samples: Arc<Mutex<Vec<i16>>>,
    is_capturing: Arc<AtomicBool>,
    level_bits: Arc<AtomicU32>,
    sample_rate: u32,
}

pub struct VoiceoverRecorderState {
    active: Mutex<Option<ActiveVoiceoverCapture>>,
}

impl VoiceoverRecorderState {
    pub fn new() -> Self {
        Self {
            active: Mutex::new(None),
        }
    }
}

fn device_display_name(device: &cpal::Device) -> String {
    device
        .description()
        .map(|d| d.to_string())
        .unwrap_or_else(|_| "Microphone".to_string())
}

fn build_input_stream<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    channels: usize,
    samples: Arc<Mutex<Vec<i16>>>,
    is_capturing: Arc<AtomicBool>,
    level_bits: Arc<AtomicU32>,
) -> Result<cpal::Stream, String>
where
    T: SizedSample,
    f32: FromSample<T>,
{
    let err_fn = |err| {
        log::warn!("[voiceover] cpal input stream error: {err}");
    };

    device
        .build_input_stream(
            config.clone(),
            move |data: &[T], _info: &cpal::InputCallbackInfo| {
                if data.is_empty() || channels == 0 {
                    return;
                }
                let frames = data.len() / channels;
                if frames == 0 {
                    return;
                }

                let mut sum_sq: f64 = 0.0;
                let capturing = is_capturing.load(Ordering::Acquire);
                let mut mono_i16 = if capturing {
                    Vec::with_capacity(frames)
                } else {
                    Vec::new()
                };

                for frame in data.chunks_exact(channels) {
                    let mut sum: f32 = 0.0;
                    for &sample in frame {
                        sum += f32::from_sample(sample);
                    }
                    let mono = (sum / channels as f32).clamp(-1.0, 1.0);
                    sum_sq += (mono as f64) * (mono as f64);
                    if capturing {
                        let quantized = if mono < 0.0 {
                            (mono * 32768.0).round() as i16
                        } else {
                            (mono * 32767.0).round() as i16
                        };
                        mono_i16.push(quantized);
                    }
                }

                let rms = (sum_sq / frames as f64).sqrt() as f32;
                let normalized = (rms * 4.5).clamp(0.0, 1.0);
                level_bits.store(normalized.to_bits(), Ordering::Release);

                if capturing && !mono_i16.is_empty() {
                    if let Ok(mut guard) = samples.lock() {
                        guard.extend_from_slice(&mono_i16);
                    }
                }
            },
            err_fn,
            None,
        )
        .map_err(|e| format!("Unable to open microphone input stream: {e}"))
}

fn encode_pcm_wav_i16(samples: &[i16], sample_rate: u32) -> Vec<u8> {
    let data_len = (samples.len() * 2) as u32;
    let mut out = Vec::with_capacity(44 + data_len as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_len).to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM
    out.extend_from_slice(&1u16.to_le_bytes()); // mono
    out.extend_from_slice(&sample_rate.to_le_bytes());
    out.extend_from_slice(&(sample_rate * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    for &s in samples {
        out.extend_from_slice(&s.to_le_bytes());
    }
    out
}

#[tauri::command]
pub fn list_voiceover_input_devices() -> Result<Vec<VoiceoverInputDevice>, String> {
    let host = cpal::default_host();
    let default_name = host
        .default_input_device()
        .map(|d| device_display_name(&d));
    let devices = host
        .input_devices()
        .map_err(|e| format!("Unable to enumerate microphone devices: {e}"))?;

    let mut result = Vec::new();
    for device in devices {
        let name = device_display_name(&device);
        let is_default = default_name.as_deref() == Some(name.as_str());
        result.push(VoiceoverInputDevice {
            id: name.clone(),
            name,
            is_default,
        });
    }
    Ok(result)
}

#[tauri::command]
pub fn start_voiceover_capture(
    state: tauri::State<'_, Arc<VoiceoverRecorderState>>,
    device_name: Option<String>,
    start_immediately: Option<bool>,
) -> Result<u32, String> {
    let mut guard = state
        .active
        .lock()
        .map_err(|_| "Voiceover recorder state is poisoned".to_string())?;
    if guard.is_some() {
        return Err("Voiceover capture is already active".to_string());
    }

    let samples = Arc::new(Mutex::new(Vec::<i16>::new()));
    let is_capturing = Arc::new(AtomicBool::new(start_immediately.unwrap_or(false)));
    let level_bits = Arc::new(AtomicU32::new(0.0f32.to_bits()));

    let (init_tx, init_rx) = mpsc::channel::<Result<u32, String>>();
    let (stop_tx, stop_rx) = mpsc::channel::<()>();

    let thread_samples = samples.clone();
    let thread_capturing = is_capturing.clone();
    let thread_level = level_bits.clone();

    let join_handle = std::thread::Builder::new()
        .name("voiceover-cpal-capture".to_string())
        .spawn(move || {
            let host = cpal::default_host();
            let device = if let Some(ref target_name) = device_name {
                host.input_devices()
                    .ok()
                    .and_then(|mut list| list.find(|d| device_display_name(d) == *target_name))
                    .or_else(|| host.default_input_device())
            } else {
                host.default_input_device()
            };

            let Some(device) = device else {
                let _ = init_tx.send(Err("No microphone input device is available.".to_string()));
                return;
            };

            let supported = match device.default_input_config() {
                Ok(cfg) => cfg,
                Err(err) => {
                    let _ = init_tx.send(Err(format!(
                        "Unable to read microphone input configuration: {err}"
                    )));
                    return;
                }
            };

            let sample_rate = supported.sample_rate();
            let channels = supported.channels().max(1) as usize;
            let sample_format = supported.sample_format();
            let config: cpal::StreamConfig = supported.into();

            let stream_res = match sample_format {
                SampleFormat::F32 => build_input_stream::<f32>(
                    &device,
                    &config,
                    channels,
                    thread_samples,
                    thread_capturing,
                    thread_level,
                ),
                SampleFormat::I16 => build_input_stream::<i16>(
                    &device,
                    &config,
                    channels,
                    thread_samples,
                    thread_capturing,
                    thread_level,
                ),
                SampleFormat::I32 => build_input_stream::<i32>(
                    &device,
                    &config,
                    channels,
                    thread_samples,
                    thread_capturing,
                    thread_level,
                ),
                SampleFormat::U16 => build_input_stream::<u16>(
                    &device,
                    &config,
                    channels,
                    thread_samples,
                    thread_capturing,
                    thread_level,
                ),
                other => Err(format!("Unsupported microphone sample format: {other:?}")),
            };

            let stream = match stream_res {
                Ok(s) => s,
                Err(err) => {
                    let _ = init_tx.send(Err(err));
                    return;
                }
            };

            if let Err(err) = stream.play() {
                let _ = init_tx.send(Err(format!("Unable to start microphone stream: {err}")));
                return;
            }

            let _ = init_tx.send(Ok(sample_rate));
            let _ = stop_rx.recv();
            drop(stream);
        })
        .map_err(|e| format!("Failed to spawn voiceover capture thread: {e}"))?;

    let sample_rate = init_rx
        .recv()
        .map_err(|_| "Voiceover capture thread exited unexpectedly".to_string())??;

    *guard = Some(ActiveVoiceoverCapture {
        stop_tx,
        join_handle: Some(join_handle),
        samples,
        is_capturing,
        level_bits,
        sample_rate,
    });

    Ok(sample_rate)
}

#[tauri::command]
pub fn begin_voiceover_capture_recording(
    state: tauri::State<'_, Arc<VoiceoverRecorderState>>,
) -> Result<(), String> {
    let guard = state
        .active
        .lock()
        .map_err(|_| "Voiceover recorder state is poisoned".to_string())?;
    let Some(active) = guard.as_ref() else {
        return Err("No active voiceover session".to_string());
    };
    if let Ok(mut buf) = active.samples.lock() {
        buf.clear();
    }
    active.is_capturing.store(true, Ordering::Release);
    Ok(())
}

#[tauri::command]
pub fn get_voiceover_input_level(
    state: tauri::State<'_, Arc<VoiceoverRecorderState>>,
) -> Result<f32, String> {
    let guard = state
        .active
        .lock()
        .map_err(|_| "Voiceover recorder state is poisoned".to_string())?;
    let Some(active) = guard.as_ref() else {
        return Ok(0.0);
    };
    Ok(f32::from_bits(active.level_bits.load(Ordering::Acquire)))
}

#[tauri::command]
pub fn stop_voiceover_capture(
    app: AppHandle,
    state: tauri::State<'_, Arc<VoiceoverRecorderState>>,
    discard: Option<bool>,
) -> Result<Option<VoiceoverCaptureResult>, String> {
    let mut active = {
        let mut guard = state
            .active
            .lock()
            .map_err(|_| "Voiceover recorder state is poisoned".to_string())?;
        guard.take()
    };

    let Some(ref mut capture) = active else {
        return Ok(None);
    };

    capture.is_capturing.store(false, Ordering::Release);
    let _ = capture.stop_tx.send(());
    if let Some(handle) = capture.join_handle.take() {
        let _ = handle.join();
    }

    if discard.unwrap_or(false) {
        return Ok(None);
    }

    let samples = capture
        .samples
        .lock()
        .map_err(|_| "Voiceover sample buffer poisoned".to_string())?;

    if samples.is_empty() {
        return Err("No audio was captured from the microphone.".to_string());
    }

    let wav_bytes = encode_pcm_wav_i16(&samples, capture.sample_rate);
    let duration_secs = (samples.len() as f64 / capture.sample_rate.max(1) as f64).max(0.5);

    let base_dir: PathBuf = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("Unable to resolve appLocalDataDir: {e}"))?;
    std::fs::create_dir_all(&base_dir)
        .map_err(|e| format!("Unable to create voiceover directory: {e}"))?;

    let epoch_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let file_path = base_dir.join(format!("voiceover_{epoch_ms}.wav"));
    std::fs::write(&file_path, &wav_bytes)
        .map_err(|e| format!("Unable to write voiceover WAV file: {e}"))?;

    Ok(Some(VoiceoverCaptureResult {
        path: file_path.to_string_lossy().to_string(),
        duration_secs,
        size_bytes: wav_bytes.len(),
        sample_rate: capture.sample_rate,
    }))
}
