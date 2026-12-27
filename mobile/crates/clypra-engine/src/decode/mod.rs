#[cfg(feature = "ffmpeg")]
pub mod demuxer;
#[cfg(feature = "ffmpeg")]
pub mod ffmpeg_decoder;
pub mod geometry;
pub mod policy;
pub mod seek_planner;

#[cfg(feature = "ffmpeg")]
pub use ffmpeg_decoder::{decode_thumbnail_rgba, DecodedVideoFrame, PortableVideoDecoder};
pub use geometry::{
    apply_source_rotation_to_spec_geometry, av_display_rotation_get, compute_aspect_fit_rect,
    resolve_conform, rotate_rgba, snap_display_rotation, ConformMode, DisplayGeometry,
    MAX_DISPLAY_DIMENSION,
};
pub use policy::{resolve_decode_path, DecodePathHealth};
pub use seek_planner::{decide_decoder_action, DecoderSeekAction};
