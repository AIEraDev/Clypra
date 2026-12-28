//! ONNX-backed selfie segmentation for durable body-mask baking.
//!
//! The preview worker and native bake both use the MediaPipe selfie-segmentation
//! model family. The native path owns the long-running bake so the UI thread is
//! never responsible for decoding or retaining an entire clip.

use ndarray::Array4;
use ort::ep::CPU;
use ort::session::{builder::SessionBuilder, Session};
use ort::value::TensorRef;
use std::sync::Arc;
use std::time::Instant;
use tokio::sync::Mutex;

const MODEL_INPUT_SIZE: usize = 256;

pub struct SelfieSegmenter {
    session: Arc<Mutex<Session>>,
    output_name: String,
}

impl SelfieSegmenter {
    pub fn new(model_path: &str) -> Result<Self, String> {
        let environment = crate::ai::mediapipe_tracker::ort_environment()?;

        let session = SessionBuilder::new(environment)
            .map_err(|error| error.to_string())?
            .with_execution_providers([CPU::default().with_arena_allocator(false).build()])
            .map_err(|error| error.to_string())?
            .with_memory_pattern(false)
            .map_err(|error| error.to_string())?
            .commit_from_file(model_path)
            .map_err(|error| format!("Failed to load selfie segmentation model: {error}"))?;

        if session.inputs().is_empty() {
            return Err("Selfie segmentation model has no input".to_string());
        }
        let output_name = session
            .outputs()
            .first()
            .map(|output| output.name().to_string())
            .ok_or_else(|| "Selfie segmentation model has no output".to_string())?;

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
                .map_err(|error| format!("Failed to create segmentation input: {error}"))?;
            let inference_started_at = Instant::now();
            let outputs = session
                .run(ort::inputs![input_tensor])
                .map_err(|error| format!("Selfie segmentation inference failed: {error}"))?;
            let inference_ms = inference_started_at.elapsed().as_millis() as u64;
            let (_, values) = outputs
                .get(&output_name)
                .ok_or_else(|| "Selfie segmentation output is missing".to_string())?
                .try_extract_tensor::<f32>()
                .map_err(|error| format!("Failed to read segmentation output: {error}"))?;
            let output_started_at = Instant::now();
            let mask = mask_values_to_r8(values, width, height)?;
            scale_convert_ms = scale_convert_ms.saturating_add(output_started_at.elapsed().as_millis() as u64);
            Ok((mask, scale_convert_ms, inference_ms))
        })
        .await
        .map_err(|error| format!("Selfie segmentation worker failed: {error}"))?
    }
}

fn rgba_to_nchw(rgba: &[u8], width: u32, height: u32) -> Result<Array4<f32>, String> {
    let expected = usize::try_from(width)
        .ok()
        .and_then(|w| usize::try_from(height).ok().and_then(|h| w.checked_mul(h)))
        .and_then(|pixels| pixels.checked_mul(4))
        .ok_or_else(|| "Decoded frame dimensions overflow".to_string())?;
    if rgba.len() != expected {
        return Err(format!(
            "Decoded frame has {} bytes; expected {}",
            rgba.len(),
            expected
        ));
    }

    let mut tensor = vec![0.0f32; 3 * MODEL_INPUT_SIZE * MODEL_INPUT_SIZE];
    for y in 0..MODEL_INPUT_SIZE {
        let source_y = y * usize::try_from(height).unwrap_or(0) / MODEL_INPUT_SIZE;
        for x in 0..MODEL_INPUT_SIZE {
            let source_x = x * usize::try_from(width).unwrap_or(0) / MODEL_INPUT_SIZE;
            let source = (source_y * usize::try_from(width).unwrap_or(0) + source_x) * 4;
            let pixel = y * MODEL_INPUT_SIZE + x;
            tensor[pixel] = rgba[source] as f32 / 255.0;
            tensor[MODEL_INPUT_SIZE * MODEL_INPUT_SIZE + pixel] = rgba[source + 1] as f32 / 255.0;
            tensor[2 * MODEL_INPUT_SIZE * MODEL_INPUT_SIZE + pixel] =
                rgba[source + 2] as f32 / 255.0;
        }
    }

    Array4::from_shape_vec([1, 3, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE], tensor)
        .map_err(|error| format!("Invalid segmentation input shape: {error}"))
}

fn mask_values_to_r8(values: &[f32], width: u32, height: u32) -> Result<Vec<u8>, String> {
    let target_width = usize::try_from(width)
        .ok()
        .ok_or_else(|| "Mask width overflow".to_string())?;
    let target_height = usize::try_from(height)
        .ok()
        .ok_or_else(|| "Mask height overflow".to_string())?;
    let target_pixels = target_width
        .checked_mul(target_height)
        .ok_or_else(|| "Mask dimensions overflow".to_string())?;

    // Some converted MediaPipe exports return a fixed 256×256 tensor even
    // when the requested matte dimensions are different. Accept both that
    // native model shape and already-resized output, then resample below.
    let native_pixels = MODEL_INPUT_SIZE * MODEL_INPUT_SIZE;
    let (source_width, source_height, channels) = if values.len() >= target_pixels
        && values.len().is_multiple_of(target_pixels)
        && values.len() / target_pixels <= 2
    {
        (target_width, target_height, values.len() / target_pixels)
    } else if values.len() >= native_pixels && values.len().is_multiple_of(native_pixels) {
        (
            MODEL_INPUT_SIZE,
            MODEL_INPUT_SIZE,
            values.len() / native_pixels,
        )
    } else {
        return Err(format!(
            "Segmentation output has {} values for {} pixels",
            values.len(),
            target_pixels
        ));
    };
    if channels > 2 {
        return Err(format!(
            "Unsupported segmentation output channels: {channels}"
        ));
    }
    let source_pixels = source_width * source_height;
    let channel_offset = if channels == 2 { source_pixels } else { 0 };
    let mut output = Vec::with_capacity(target_pixels);
    for y in 0..target_height {
        let source_y = y * source_height / target_height.max(1);
        for x in 0..target_width {
            let source_x = x * source_width / target_width.max(1);
            let source_index = source_y * source_width + source_x;
            let raw = values[channel_offset + source_index];
            if !raw.is_finite() {
                return Err("Segmentation output contains a non-finite value".to_string());
            }
            let probability = if (0.0..=1.0).contains(&raw) {
                raw
            } else {
                1.0 / (1.0 + (-raw).exp())
            };
            output.push((probability.clamp(0.0, 1.0) * 255.0).round() as u8);
        }
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::{mask_values_to_r8, rgba_to_nchw, MODEL_INPUT_SIZE};

    #[test]
    fn converts_rgba_to_normalized_nchw_input() {
        let input = rgba_to_nchw(&[255, 128, 0, 255], 1, 1).unwrap();
        assert_eq!(input.shape(), &[1, 3, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE]);
        assert_eq!(input[[0, 0, 0, 0]], 1.0);
        assert!((input[[0, 1, 0, 0]] - 128.0 / 255.0).abs() < 0.001);
        assert_eq!(input[[0, 2, 0, 0]], 0.0);
    }

    #[test]
    fn converts_probability_and_logit_masks_to_r8() {
        let probability = mask_values_to_r8(&[0.0, 0.5, 1.0, 2.0], 2, 2).unwrap();
        assert_eq!(probability, vec![0, 128, 255, 225]);
        assert!(mask_values_to_r8(&[0.0, f32::NAN], 2, 1).is_err());
    }

    #[test]
    fn resamples_fixed_mediapipe_output_to_requested_matte_dimensions() {
        let values = vec![0.5f32; MODEL_INPUT_SIZE * MODEL_INPUT_SIZE];
        let output = mask_values_to_r8(&values, 512, 288).unwrap();
        assert_eq!(output.len(), 512 * 288);
        assert!(output.iter().all(|value| *value == 128));
    }

    #[tokio::test]
    async fn loads_and_runs_declared_model_when_fixture_is_provided() {
        let Some(model_path) = std::env::var_os("CLYPRA_SELFIE_SEGMENTER_MODEL") else {
            return;
        };
        let model_path = model_path.to_string_lossy();
        let segmenter = super::SelfieSegmenter::new(&model_path).unwrap();
        let rgba = vec![128u8; 256 * 256 * 4];
        let mask = segmenter.segment_rgba(rgba, 256, 256).await.unwrap();
        assert_eq!(mask.len(), 256 * 256);
        assert!(mask.iter().any(|value| *value > 0));
    }
}
