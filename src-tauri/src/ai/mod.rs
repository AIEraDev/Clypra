//! AI inference subsystem for Clypra.
//!
//! Provides on-device computer vision via ONNX Runtime:
//! - [`mediapipe_tracker`]: Face/subject detection and tracking for Auto-Reframe
//! - [`model_manager`]: Model download, storage, and SHA-256 integrity verification

pub mod birefnet_segmenter;
pub mod mediapipe_tracker;
pub mod model_manager;
pub mod modnet_segmenter;
pub mod selfie_segmenter;
pub mod subject_matte_postprocess;
pub mod u2net_segmenter;
