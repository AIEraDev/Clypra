//! Shared post-processing for native subject matte model output.
//!
//! This stage runs exactly once after a model produces an R8 alpha frame and
//! before the frame is scored or written to `.clymatte`. It is intentionally
//! conservative: only small changes that stay on the same side of the alpha
//! threshold are blended with the previous frame. Feathering remains a
//! render-time concern.

/// Canonical identity version for the native subject-matte post-process stage.
pub const SUBJECT_MATTE_POST_PROCESS_VERSION: &str = "native-r8-v2-temporal-v3";

const FOREGROUND_THRESHOLD: u8 = 128;
const CONFIDENT_BACKGROUND_MAX: u8 = 96;
const MAX_BLEND_DELTA: u8 = 32;
const PREVIOUS_WEIGHT: u16 = 1;
const CURRENT_WEIGHT: u16 = 7;
const WEIGHT_TOTAL: u16 = PREVIOUS_WEIGHT + CURRENT_WEIGHT;

#[derive(Default)]
pub struct TemporalMattePostProcessor {
    previous: Option<Vec<u8>>,
}

impl TemporalMattePostProcessor {
    pub fn new() -> Self {
        Self::default()
    }

    /// Process a model output and retain the raw current frame as the next
    /// temporal reference. Keeping the reference raw prevents cumulative blur.
    pub fn process(&mut self, current: &[u8]) -> Result<Vec<u8>, String> {
        if current.is_empty() {
            return Err("Subject matte post-process received an empty frame".to_string());
        }
        let processed = match self.previous.as_deref() {
            Some(previous) if previous.len() == current.len() => {
                blend_small_same_side_changes(previous, current)
            }
            _ => current.to_vec(),
        };
        self.previous = Some(current.to_vec());
        Ok(processed)
    }

    /// Restore sequence state when a cache hit supplies an already processed
    /// frame instead of executing the model for that frame.
    pub fn accept_cached(&mut self, frame: &[u8]) -> Result<(), String> {
        if frame.is_empty() {
            return Err("Subject matte post-process received an empty cached frame".to_string());
        }
        self.previous = Some(frame.to_vec());
        Ok(())
    }
}

fn blend_small_same_side_changes(previous: &[u8], current: &[u8]) -> Vec<u8> {
    previous
        .iter()
        .zip(current)
        .map(|(previous, current)| {
            let same_side = (*previous >= FOREGROUND_THRESHOLD) == (*current >= FOREGROUND_THRESHOLD);
            let delta = previous.abs_diff(*current);
            let confident_background = *previous <= CONFIDENT_BACKGROUND_MAX
                && *current <= CONFIDENT_BACKGROUND_MAX
                && *current > *previous;
            if same_side && confident_background && delta <= MAX_BLEND_DELTA {
                let weighted = u16::from(*previous) * PREVIOUS_WEIGHT
                    + u16::from(*current) * CURRENT_WEIGHT;
                ((weighted + WEIGHT_TOTAL / 2) / WEIGHT_TOTAL) as u8
            } else {
                *current
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::{TemporalMattePostProcessor, SUBJECT_MATTE_POST_PROCESS_VERSION};

    #[test]
    fn version_is_explicit_and_stable() {
        assert_eq!(SUBJECT_MATTE_POST_PROCESS_VERSION, "native-r8-v2-temporal-v3");
    }

    #[test]
    fn first_frame_is_unchanged_and_static_sequence_is_lossless() {
        let mut processor = TemporalMattePostProcessor::new();
        let frame = vec![0, 64, 128, 255];
        assert_eq!(processor.process(&frame).unwrap(), frame);
        assert_eq!(processor.process(&frame).unwrap(), frame);
    }

    #[test]
    fn confident_same_side_noise_is_smoothed_without_crossing_the_threshold() {
        let mut processor = TemporalMattePostProcessor::new();
        processor.process(&[60, 200]).unwrap();
        let result = processor.process(&[68, 192]).unwrap();
        assert_eq!(result, vec![67, 192]);
        assert!(result[0] < 128);
        assert_eq!(result[1], 192);
    }

    #[test]
    fn boundary_values_are_preserved_for_iou_safety() {
        let mut processor = TemporalMattePostProcessor::new();
        processor.process(&[100, 155, 128]).unwrap();
        let result = processor.process(&[108, 163, 120]).unwrap();
        assert_eq!(result, vec![108, 163, 120]);
    }

    #[test]
    fn foreground_transitions_and_large_changes_are_preserved() {
        let mut processor = TemporalMattePostProcessor::new();
        processor.process(&[100, 200, 0]).unwrap();
        let result = processor.process(&[200, 100, 255]).unwrap();
        assert_eq!(result, vec![200, 100, 255]);
    }

    #[test]
    fn cached_frame_restores_temporal_state() {
        let mut processor = TemporalMattePostProcessor::new();
        processor.accept_cached(&[100]).unwrap();
        assert_eq!(processor.process(&[120]).unwrap(), vec![120]);
    }

    #[test]
    fn rejects_empty_frames() {
        let mut processor = TemporalMattePostProcessor::new();
        assert!(processor.process(&[]).is_err());
        assert!(processor.accept_cached(&[]).is_err());
    }
}
