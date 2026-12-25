//! Evaluation-only U²-Net ONNX adapter.
//!
//! The selected public export accepts a normalized 320x320 RGB tensor and
//! returns the fused foreground map as its first output. It is intentionally
//! isolated from production matte baking because U²-Net is salient-object
//! segmentation rather than an alpha-matting model.

use ndarray::Array4;
use ort::ep::CPU;
use ort::session::{builder::SessionBuilder, Session};
use ort::value::TensorRef;
use std::sync::Arc;
use tokio::sync::Mutex;

const MODEL_INPUT_SIZE: usize = 320;
const MEAN: [f32; 3] = [0.485, 0.456, 0.406];
const STD: [f32; 3] = [0.229, 0.224, 0.225];

pub struct U2netSegmenter {
    session: Arc<Mutex<Session>>,
    output_name: String,
}

impl U2netSegmenter {
    pub fn new(model_path: &str) -> Result<Self, String> {
        let environment = crate::ai::mediapipe_tracker::ort_environment()?;
        let session = SessionBuilder::new(environment)
            .map_err(|error| error.to_string())?
            .with_execution_providers([CPU::default().build()])
            .map_err(|error| error.to_string())?
            .commit_from_file(model_path)
            .map_err(|error| format!("Failed to load U²-Net model: {error}"))?;
        if session.inputs().is_empty() {
            return Err("U²-Net model has no input".to_string());
        }
        let output_name = session
            .outputs()
            .first()
            .map(|output| output.name().to_string())
            .ok_or_else(|| "U²-Net model has no output".to_string())?;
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
        let session = Arc::clone(&self.session);
        let output_name = self.output_name.clone();
        tokio::task::spawn_blocking(move || {
            let input = rgba_to_nchw(&rgba, width, height)?;
            let mut session = session.blocking_lock();
            let input_tensor = TensorRef::from_array_view(&input)
                .map_err(|error| format!("Failed to create U²-Net input: {error}"))?;
            let outputs = session
                .run(ort::inputs![input_tensor])
                .map_err(|error| format!("U²-Net inference failed: {error}"))?;
            let (_, values) = outputs
                .get(&output_name)
                .ok_or_else(|| "U²-Net output is missing".to_string())?
                .try_extract_tensor::<f32>()
                .map_err(|error| format!("Failed to read U²-Net output: {error}"))?;
            mask_values_to_r8(values, width, height)
        })
        .await
        .map_err(|error| format!("U²-Net worker failed: {error}"))?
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
            for channel in 0..3 {
                let value = rgba[source + channel] as f32 / 255.0;
                tensor[channel * plane + pixel] = (value - MEAN[channel]) / STD[channel];
            }
        }
    }
    Array4::from_shape_vec([1, 3, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE], tensor)
        .map_err(|error| format!("Invalid U²-Net input shape: {error}"))
}

fn mask_values_to_r8(values: &[f32], width: u32, height: u32) -> Result<Vec<u8>, String> {
    let target_width = usize::try_from(width).map_err(|_| "Mask width overflow".to_string())?;
    let target_height = usize::try_from(height).map_err(|_| "Mask height overflow".to_string())?;
    let target_pixels = target_width
        .checked_mul(target_height)
        .ok_or_else(|| "Mask dimensions overflow".to_string())?;
    let native_pixels = MODEL_INPUT_SIZE * MODEL_INPUT_SIZE;
    if values.len() != native_pixels {
        return Err(format!(
            "U²-Net output has {} values; expected {native_pixels}",
            values.len()
        ));
    }
    let mut output = Vec::with_capacity(target_pixels);
    for y in 0..target_height {
        let source_y = y * MODEL_INPUT_SIZE / target_height.max(1);
        for x in 0..target_width {
            let source_x = x * MODEL_INPUT_SIZE / target_width.max(1);
            let value = values[source_y * MODEL_INPUT_SIZE + source_x];
            if !value.is_finite() {
                return Err("U²-Net output contains a non-finite value".to_string());
            }
            let alpha = if (0.0..=1.0).contains(&value) {
                value
            } else {
                1.0 / (1.0 + (-value).exp())
            };
            output.push((alpha.clamp(0.0, 1.0) * 255.0).round() as u8);
        }
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::{mask_values_to_r8, rgba_to_nchw, MODEL_INPUT_SIZE};

    #[test]
    fn normalizes_u2net_input_channels() {
        let input = rgba_to_nchw(&[255, 128, 0, 255], 1, 1).unwrap();
        assert_eq!(input.shape(), &[1, 3, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE]);
        assert!((input[[0, 0, 0, 0]] - (1.0 - 0.485) / 0.229).abs() < 0.01);
    }

    #[test]
    fn converts_probability_masks_to_requested_dimensions() {
        let mut values = vec![0.0f32; MODEL_INPUT_SIZE * MODEL_INPUT_SIZE];
        values[0] = 1.0;
        let output = mask_values_to_r8(&values, 2, 2).unwrap();
        assert_eq!(output.len(), 4);
        assert_eq!(output[0], 255);
        assert_eq!(output[1], 0);
    }
}
