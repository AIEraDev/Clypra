//! ONNX-backed MODNet portrait matting for durable subject-mask baking.
//!
//! MODNet expects RGB input normalized around 0.5 and returns a single alpha
//! channel. The adapter keeps the model's fixed 512px inference resolution
//! isolated from the timeline's requested matte dimensions.

use ndarray::Array4;
use ort::ep::CPU;
use ort::session::{builder::SessionBuilder, Session};
use ort::value::TensorRef;
use std::sync::Arc;
use std::time::Instant;
use tokio::sync::Mutex;

const MODEL_INPUT_SIZE: usize = 512;

pub struct ModnetSegmenter {
    session: Arc<Mutex<Session>>,
    output_name: String,
}

impl ModnetSegmenter {
    pub fn new(model_path: &str) -> Result<Self, String> {
        Self::new_with_intra_threads(model_path, None)
    }

    fn new_with_intra_threads(
        model_path: &str,
        intra_threads: Option<usize>,
    ) -> Result<Self, String> {
        let environment = crate::ai::mediapipe_tracker::ort_environment()?;
        let mut builder = SessionBuilder::new(environment)
            .map_err(|error| error.to_string())?
            // Disable ORT's retaining CPU memory arena and memory pattern so
            // large activation buffers are returned when idle instead of
            // keeping ~650–1,000 MB resident after a MODNet bake finishes.
            .with_execution_providers([CPU::default().with_arena_allocator(false).build()])
            .map_err(|error| error.to_string())?
            .with_memory_pattern(false)
            .map_err(|error| error.to_string())?;
        if let Some(threads) = intra_threads {
            builder = builder
                .with_intra_threads(threads)
                .map_err(|error| error.to_string())?;
        }
        let session = builder
            .commit_from_file(model_path)
            .map_err(|error| format!("Failed to load MODNet model: {error}"))?;

        if session.inputs().is_empty() {
            return Err("MODNet model has no input".to_string());
        }
        let output_name = session
            .outputs()
            .first()
            .map(|output| output.name().to_string())
            .ok_or_else(|| "MODNet model has no output".to_string())?;

        Ok(Self {
            session: Arc::new(Mutex::new(session)),
            output_name,
        })
    }

    pub async fn segment_rgba(
        &self,
        rgba: Vec<u8>,
        width: u32,
        height: u32,
    ) -> Result<Vec<u8>, String> {
        self.segment_rgba_timed(rgba, width, height)
            .await
            .map(|(mask, _, _)| mask)
    }

    pub async fn segment_rgba_timed(
        &self,
        rgba: Vec<u8>,
        width: u32,
        height: u32,
    ) -> Result<(Vec<u8>, u64, u64), String> {
        let session = Arc::clone(&self.session);
        let output_name = self.output_name.clone();

        tokio::task::spawn_blocking(move || {
            let scale_started_at = Instant::now();
            let input = rgba_to_nchw(&rgba, width, height)?;
            let mut scale_convert_ms = scale_started_at.elapsed().as_millis() as u64;
            let mut session = session.blocking_lock();
            let input_tensor = TensorRef::from_array_view(&input)
                .map_err(|error| format!("Failed to create MODNet input: {error}"))?;
            let inference_started_at = Instant::now();
            let outputs = session
                .run(ort::inputs![input_tensor])
                .map_err(|error| format!("MODNet inference failed: {error}"))?;
            let inference_ms = inference_started_at.elapsed().as_millis() as u64;
            let (_, values) = outputs
                .get(&output_name)
                .ok_or_else(|| "MODNet output is missing".to_string())?
                .try_extract_tensor::<f32>()
                .map_err(|error| format!("Failed to read MODNet output: {error}"))?;
            let output_started_at = Instant::now();
            let mask = mask_values_to_r8(values, width, height)?;
            scale_convert_ms =
                scale_convert_ms.saturating_add(output_started_at.elapsed().as_millis() as u64);
            Ok((mask, scale_convert_ms, inference_ms))
        })
        .await
        .map_err(|error| format!("MODNet worker failed: {error}"))?
    }
}

fn rgba_to_nchw(rgba: &[u8], width: u32, height: u32) -> Result<Array4<f32>, String> {
    let source_width = usize::try_from(width).map_err(|_| "Frame width overflow".to_string())?;
    let source_height = usize::try_from(height).map_err(|_| "Frame height overflow".to_string())?;
    let expected = source_width
        .checked_mul(source_height)
        .and_then(|pixels| pixels.checked_mul(4))
        .ok_or_else(|| "Decoded frame dimensions overflow".to_string())?;
    if rgba.len() != expected {
        return Err(format!(
            "Decoded frame has {} bytes; expected {expected}",
            rgba.len()
        ));
    }

    let plane = MODEL_INPUT_SIZE * MODEL_INPUT_SIZE;
    let mut tensor = vec![0.0f32; 3 * plane];
    for y in 0..MODEL_INPUT_SIZE {
        let source_y = y * source_height / MODEL_INPUT_SIZE;
        for x in 0..MODEL_INPUT_SIZE {
            let source_x = x * source_width / MODEL_INPUT_SIZE;
            let source = (source_y * source_width + source_x) * 4;
            let pixel = y * MODEL_INPUT_SIZE + x;
            tensor[pixel] = rgba[source] as f32 / 127.5 - 1.0;
            tensor[plane + pixel] = rgba[source + 1] as f32 / 127.5 - 1.0;
            tensor[2 * plane + pixel] = rgba[source + 2] as f32 / 127.5 - 1.0;
        }
    }

    Array4::from_shape_vec([1, 3, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE], tensor)
        .map_err(|error| format!("Invalid MODNet input shape: {error}"))
}

fn mask_values_to_r8(values: &[f32], width: u32, height: u32) -> Result<Vec<u8>, String> {
    let target_width = usize::try_from(width).map_err(|_| "Mask width overflow".to_string())?;
    let target_height = usize::try_from(height).map_err(|_| "Mask height overflow".to_string())?;
    let target_pixels = target_width
        .checked_mul(target_height)
        .ok_or_else(|| "Mask dimensions overflow".to_string())?;
    if values.is_empty()
        || !values
            .len()
            .is_multiple_of(MODEL_INPUT_SIZE * MODEL_INPUT_SIZE)
    {
        return Err("MODNet output is not a valid image tensor".to_string());
    }
    let channels = values.len() / (MODEL_INPUT_SIZE * MODEL_INPUT_SIZE);
    if channels != 1 {
        return Err(format!("Unsupported MODNet output channels: {channels}"));
    }

    let mut output = Vec::with_capacity(target_pixels);
    for y in 0..target_height {
        let source_y = y * MODEL_INPUT_SIZE / target_height.max(1);
        for x in 0..target_width {
            let source_x = x * MODEL_INPUT_SIZE / target_width.max(1);
            let raw = values[source_y * MODEL_INPUT_SIZE + source_x];
            if !raw.is_finite() {
                return Err("MODNet output contains a non-finite value".to_string());
            }
            let alpha = raw.clamp(0.0, 1.0);
            output.push((alpha * 255.0).round() as u8);
        }
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::{mask_values_to_r8, rgba_to_nchw, MODEL_INPUT_SIZE};

    #[test]
    fn normalizes_rgb_channels_for_modnet() {
        let input = rgba_to_nchw(&[255, 128, 0, 255], 1, 1).unwrap();
        assert_eq!(input.shape(), &[1, 3, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE]);
        assert!((input[[0, 0, 0, 0]] - 1.0).abs() < 0.001);
        assert!(input[[0, 1, 0, 0]].abs() < 0.01);
        assert!((input[[0, 2, 0, 0]] + 1.0).abs() < 0.001);
    }

    #[test]
    fn resamples_alpha_output_to_requested_matte_dimensions() {
        let mut values = vec![0.0f32; MODEL_INPUT_SIZE * MODEL_INPUT_SIZE];
        values[0] = 1.0;
        let output = mask_values_to_r8(&values, 2, 2).unwrap();
        assert_eq!(output.len(), 4);
        assert_eq!(output[0], 255);
        assert!(output[1..].iter().all(|value| *value == 0));
    }

    #[tokio::test]
    async fn loads_and_runs_declared_modnet_model_when_fixture_is_provided() {
        let Some(model_path) = std::env::var_os("CLYPRA_MODNET_MODEL") else {
            return;
        };
        let model_path = model_path.to_string_lossy();
        let segmenter = super::ModnetSegmenter::new(&model_path).unwrap();
        let rgba = vec![128u8; 64 * 64 * 4];
        let mask = segmenter.segment_rgba(rgba, 64, 64).await.unwrap();
        assert_eq!(mask.len(), 64 * 64);
        assert!(mask.iter().any(|value| *value > 0));
    }

    #[tokio::test]
    async fn runs_on_a_real_video_frame_when_fixtures_are_provided() {
        let (Some(model_path), Some(frame_path)) = (
            std::env::var_os("CLYPRA_MODNET_MODEL"),
            std::env::var_os("CLYPRA_MODNET_FRAME"),
        ) else {
            return;
        };
        let model_path = model_path.to_string_lossy();
        let frame = image::open(frame_path)
            .expect("MODNet frame fixture should decode")
            .to_rgba8();
        let (width, height) = frame.dimensions();
        let segmenter = super::ModnetSegmenter::new(&model_path).unwrap();
        let mask = segmenter
            .segment_rgba(frame.into_raw(), width, height)
            .await
            .unwrap();
        assert_eq!(mask.len(), (width * height) as usize);
        assert!(mask.iter().any(|value| *value > 0));
        assert!(mask.iter().any(|value| *value < 255));

        let temp_dir = std::env::temp_dir().join(format!(
            "clypra_modnet_mattee2e_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let matte_path = temp_dir.join("modnet.clymatte");
        let mut writer = crate::clymatte::ClymatteWriter::create(
            &matte_path,
            width as u16,
            height as u16,
            30,
            1,
            [0x4D; 32],
            [0x53; 32],
            crate::clymatte::CODEC_LZ4,
        )
        .unwrap();
        writer.append_frame(0, &mask).unwrap();
        writer.finish().unwrap();

        let reader = crate::clymatte::ClymatteReader::open(&matte_path).unwrap();
        let entry = reader.find_entry(0, 1_000).unwrap();
        assert_eq!(reader.decode_entry(entry).unwrap(), mask);
        std::fs::remove_dir_all(temp_dir).unwrap();
    }

    /// Headless Lever 2 measurement. This deliberately lives beside the
    /// adapter contract instead of using the UI bake or the HTTP driver. The
    /// frame directory is private and is supplied only for an explicit local
    /// measurement run.
    #[tokio::test]
    async fn benchmarks_native_adapter_on_saved_frames_when_fixtures_are_provided() {
        let (Some(model_path), Some(frames_dir)) = (
            std::env::var_os("CLYPRA_MODNET_MODEL"),
            std::env::var_os("CLYPRA_MODNET_FRAMES_DIR"),
        ) else {
            return;
        };
        let mut frame_paths = std::fs::read_dir(frames_dir)
            .expect("MODNet frames directory should be readable")
            .filter_map(Result::ok)
            .map(|entry| entry.path())
            .filter(|path| {
                path.extension()
                    .is_some_and(|extension| extension.eq_ignore_ascii_case("png"))
            })
            .collect::<Vec<_>>();
        frame_paths.sort();
        assert!(
            !frame_paths.is_empty(),
            "MODNet frames directory must contain PNG frames"
        );
        let frames = frame_paths
            .iter()
            .map(|path| {
                let image = image::open(path)
                    .expect("MODNet saved frame should decode")
                    .to_rgba8();
                let (width, height) = image.dimensions();
                (image.into_raw(), width, height)
            })
            .collect::<Vec<_>>();
        let segmenter = super::ModnetSegmenter::new(&model_path.to_string_lossy())
            .expect("MODNet model should load for the native adapter benchmark");

        const REPEATS: usize = 5;
        let mut repeat_ms = Vec::with_capacity(REPEATS);
        let mut repeat_inference_ms = Vec::with_capacity(REPEATS);
        for _ in 0..REPEATS {
            let started_at = std::time::Instant::now();
            let mut inference_ms = 0_u64;
            for (rgba, width, height) in &frames {
                segmenter
                    .segment_rgba_timed(rgba.clone(), *width, *height)
                    .await
                    .map(|(_, _, elapsed_ms)| {
                        inference_ms = inference_ms.saturating_add(elapsed_ms);
                    })
                    .expect("native MODNet adapter should segment every saved frame");
            }
            repeat_ms.push(started_at.elapsed().as_secs_f64() * 1_000.0);
            repeat_inference_ms.push(inference_ms as f64);
        }
        let mut sorted = repeat_ms.clone();
        sorted.sort_by(f64::total_cmp);
        let mut sorted_inference = repeat_inference_ms.clone();
        sorted_inference.sort_by(f64::total_cmp);
        let median_ms = sorted[sorted.len() / 2];
        let p90_ms = sorted[((sorted.len() - 1) as f64 * 0.9).ceil() as usize];
        let median_inference_ms = sorted_inference[sorted_inference.len() / 2];
        let p90_inference_ms =
            sorted_inference[((sorted_inference.len() - 1) as f64 * 0.9).ceil() as usize];
        let frame_count = frames.len() as f64;
        println!(
            "LEVER2_RUST_MODNET {}",
            serde_json::json!({
                "frames": frames.len(),
                "repeats": REPEATS,
                "repeat_ms": repeat_ms,
                "median_ms_per_frame": median_ms / frame_count,
                "p90_ms_per_frame": p90_ms / frame_count,
                "repeat_inference_ms": repeat_inference_ms,
                "median_inference_ms_per_frame": median_inference_ms / frame_count,
                "p90_inference_ms_per_frame": p90_inference_ms / frame_count,
                "provider": "CPUExecutionProvider",
                "input_shape": [1, 3, 512, 512],
                "threads": "ort defaults (intra=0, inter=0)",
                "graph_optimization": "ORT default/all",
            })
        );
    }

    /// Interleaved intra-op thread sweep for the native adapter. This is an
    /// explicit local measurement, not a product default and not a release
    /// performance claim. Every arm processes the same saved frames in each
    /// repeat so drift in the machine condition is visible in the output.
    #[tokio::test]
    async fn sweeps_native_adapter_intra_threads_when_fixtures_are_provided() {
        let (Some(model_path), Some(frames_dir)) = (
            std::env::var_os("CLYPRA_MODNET_MODEL"),
            std::env::var_os("CLYPRA_MODNET_FRAMES_DIR"),
        ) else {
            return;
        };
        let mut frame_paths = std::fs::read_dir(frames_dir)
            .expect("MODNet frames directory should be readable")
            .filter_map(Result::ok)
            .map(|entry| entry.path())
            .filter(|path| {
                path.extension()
                    .is_some_and(|extension| extension.eq_ignore_ascii_case("png"))
            })
            .collect::<Vec<_>>();
        frame_paths.sort();
        assert!(
            !frame_paths.is_empty(),
            "MODNet frames directory must contain PNG frames"
        );
        let frames = frame_paths
            .iter()
            .map(|path| {
                let image = image::open(path)
                    .expect("MODNet saved frame should decode")
                    .to_rgba8();
                let (width, height) = image.dimensions();
                (image.into_raw(), width, height)
            })
            .collect::<Vec<_>>();
        let model_path = model_path.to_string_lossy();
        let arms = [2_usize, 4, 6, 8];
        let segmenters = arms
            .iter()
            .map(|threads| {
                (
                    *threads,
                    super::ModnetSegmenter::new_with_intra_threads(&model_path, Some(*threads))
                        .expect("MODNet model should load for each thread arm"),
                )
            })
            .collect::<Vec<_>>();
        const REPEATS: usize = 5;
        let mut measurements = arms
            .iter()
            .map(|threads| (*threads, Vec::<f64>::with_capacity(REPEATS)))
            .collect::<std::collections::BTreeMap<_, _>>();

        for repeat in 0..REPEATS {
            for (threads, segmenter) in &segmenters {
                let started_at = std::time::Instant::now();
                for (rgba, width, height) in &frames {
                    segmenter
                        .segment_rgba(rgba.clone(), *width, *height)
                        .await
                        .expect("native MODNet adapter should segment every saved frame");
                }
                measurements
                    .get_mut(threads)
                    .expect("thread arm should be registered")
                    .push(started_at.elapsed().as_secs_f64() * 1_000.0 / frames.len() as f64);
                println!(
                    "LEVER2_THREAD_SWEEP arm={} repeat={} ms_per_frame={:.3}",
                    threads,
                    repeat + 1,
                    measurements[threads].last().copied().unwrap_or_default()
                );
            }
        }

        let summary = measurements
            .into_iter()
            .map(|(threads, mut values)| {
                values.sort_by(f64::total_cmp);
                let p90_index = ((values.len() - 1) as f64 * 0.9).ceil() as usize;
                (
                    threads.to_string(),
                    serde_json::json!({
                        "median_ms_per_frame": values[values.len() / 2],
                        "p90_ms_per_frame": values[p90_index],
                        "repeats": values,
                    }),
                )
            })
            .collect::<serde_json::Map<_, _>>();
        println!(
            "LEVER2_THREAD_SWEEP_SUMMARY {}",
            serde_json::Value::Object(summary)
        );
    }
}
