#[derive(Debug, Clone, Copy)]
pub struct DisplayGeometry {
    pub encoded_width: u32,
    pub encoded_height: u32,
    pub display_width: u32,
    pub display_height: u32,
    pub sar_num: i32,
    pub sar_den: i32,
    pub rotation: u32,
}

/// Maximum safe display dimension to prevent OOM allocations on corrupted video metadata
pub const MAX_DISPLAY_DIMENSION: u32 = 8192;

impl DisplayGeometry {
    pub fn from_encoded(width: u32, height: u32, sar: (i32, i32), rotation: u32) -> Self {
        if width == 0 || height == 0 {
            return Self {
                encoded_width: width,
                encoded_height: height,
                display_width: 0,
                display_height: 0,
                sar_num: sar.0,
                sar_den: sar.1,
                rotation,
            };
        }

        let (display_w, display_h) = if sar.0 > 0 && sar.1 > 0 && sar.0 != sar.1 {
            let ratio = (sar.0 as f64) / (sar.1 as f64);
            // Cap extreme SAR ratios between 1:4 and 4:1 to prevent allocation blowups
            let clamped_ratio = ratio.clamp(0.25, 4.0);
            let w = ((width as f64) * clamped_ratio).round() as u32;
            (
                w.clamp(1, MAX_DISPLAY_DIMENSION),
                height.clamp(1, MAX_DISPLAY_DIMENSION),
            )
        } else {
            (
                width.clamp(1, MAX_DISPLAY_DIMENSION),
                height.clamp(1, MAX_DISPLAY_DIMENSION),
            )
        };

        let (final_w, final_h) = if rotation == 90 || rotation == 270 {
            (display_h, display_w)
        } else {
            (display_w, display_h)
        };

        Self {
            encoded_width: width,
            encoded_height: height,
            display_width: final_w,
            display_height: final_h,
            sar_num: sar.0,
            sar_den: sar.1,
            rotation,
        }
    }
}

/// Port of FFmpeg's `av_display_rotation_get` from `libavutil/display.h`
/// (copied from desktop `src-tauri/src/filmstrip_engine/decoder/mod.rs`).
pub fn av_display_rotation_get(matrix: &[i32]) -> f64 {
    if matrix.len() < 5 {
        return 0.0;
    }
    let s0 = matrix[0] as f64;
    let s1 = matrix[1] as f64;
    let s3 = matrix[3] as f64;
    let s4 = matrix[4] as f64;

    let scale0 = s0.hypot(s3);
    let scale1 = s1.hypot(s4);
    if scale0 == 0.0 || scale1 == 0.0 {
        return 0.0;
    }

    let angle = (s1 / scale1).atan2(s0 / scale0) * 180.0 / std::f64::consts::PI;
    -angle
}

/// Snap an arbitrary signed rotation angle (in degrees) to the canonical
/// 90° step matching desktop `src-tauri/src/filmstrip_engine/decoder/mod.rs`.
pub fn snap_display_rotation(raw_deg: i32) -> u32 {
    let abs_rot = raw_deg.rem_euclid(360) as u32;
    match abs_rot {
        r if r > 45 && r <= 135 => 90,
        r if r > 135 && r <= 225 => 180,
        r if r > 225 && r <= 315 => 270,
        _ => 0,
    }
}

/// Rotate an RGBA buffer by 90°, 180°, or 270° clockwise
/// (copied from desktop `src-tauri/src/filmstrip_engine/decoder/mod.rs`).
/// For 90° and 270° the returned dimensions are swapped `(h, w)`.
pub fn rotate_rgba(src: &[u8], w: u32, h: u32, rotation: u32) -> (Vec<u8>, u32, u32) {
    let wu = w as usize;
    let hu = h as usize;
    let expected = wu * hu * 4;
    if src.len() < expected || wu == 0 || hu == 0 {
        return (src.to_vec(), w, h);
    }

    match rotation {
        90 => {
            let mut dst = vec![0u8; expected];
            for y in 0..hu {
                for x in 0..wu {
                    let src_off = (y * wu + x) * 4;
                    let dst_off = (x * hu + (hu - 1 - y)) * 4;
                    dst[dst_off..dst_off + 4].copy_from_slice(&src[src_off..src_off + 4]);
                }
            }
            (dst, h, w)
        }
        180 => {
            let mut dst = vec![0u8; expected];
            let total = wu * hu;
            for i in 0..total {
                let src_off = i * 4;
                let dst_off = (total - 1 - i) * 4;
                dst[dst_off..dst_off + 4].copy_from_slice(&src[src_off..src_off + 4]);
            }
            (dst, w, h)
        }
        270 => {
            let mut dst = vec![0u8; expected];
            for y in 0..hu {
                for x in 0..wu {
                    let src_off = (y * wu + x) * 4;
                    let dst_off = ((wu - 1 - x) * hu + y) * 4;
                    dst[dst_off..dst_off + 4].copy_from_slice(&src[src_off..src_off + 4]);
                }
            }
            (dst, h, w)
        }
        _ => (src.to_vec(), w, h),
    }
}

/// Spatial conform mode mirroring desktop `@clypra-studio/engine::ConformMode`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum ConformMode {
    #[default]
    Fit,
    Fill,
    Smart,
    None,
    Stretch,
}

impl ConformMode {
    pub fn parse(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "fill" | "cover" => Self::Fill,
            "smart" => Self::Smart,
            "none" | "original" => Self::None,
            "stretch" => Self::Stretch,
            _ => Self::Fit,
        }
    }
}

/// Exact port of desktop `@clypra-studio/engine::resolveConform`.
/// Single source of truth for spatial conform placement on the project canvas.
#[allow(clippy::too_many_arguments)]
pub fn resolve_conform(
    mode: ConformMode,
    source_width: f32,
    source_height: f32,
    canvas_width: f32,
    canvas_height: f32,
    user_scale: f32,
    user_offset_x: f32,
    user_offset_y: f32,
) -> (f32, f32, f32, f32) {
    if !source_width.is_finite()
        || !source_height.is_finite()
        || source_width <= 0.0
        || source_height <= 0.0
        || !canvas_width.is_finite()
        || !canvas_height.is_finite()
        || canvas_width <= 0.0
        || canvas_height <= 0.0
    {
        return (0.0, 0.0, canvas_width, canvas_height);
    }

    let scale = if user_scale.is_finite() && user_scale > 0.0 {
        user_scale
    } else {
        1.0
    };

    if mode == ConformMode::Stretch {
        let w = canvas_width * scale;
        let h = canvas_height * scale;
        let x = (canvas_width - w) * 0.5 + user_offset_x;
        let y = (canvas_height - h) * 0.5 + user_offset_y;
        return (x, y, w, h);
    }

    let base_scale = match mode {
        ConformMode::Fit => (canvas_width / source_width).min(canvas_height / source_height),
        ConformMode::Fill | ConformMode::Smart => {
            (canvas_width / source_width).max(canvas_height / source_height)
        }
        ConformMode::None => 1.0,
        ConformMode::Stretch => unreachable!(),
    };
    let final_scale = base_scale * scale;
    let w = source_width * final_scale;
    let h = source_height * final_scale;
    let x = (canvas_width - w) * 0.5 + user_offset_x;
    let y = (canvas_height - h) * 0.5 + user_offset_y;
    (x, y, w, h)
}

/// Exact port of desktop `apply_source_rotation_to_spec_geometry`
/// (`src-tauri/src/commands/native_preview/mod.rs:1528–1552`).
/// Swaps display `(width, height)` around center when `source_rotation_deg`
/// is 90°/270° and folds display rotation into `layer_rotation`.
pub fn apply_source_rotation_to_spec_geometry(
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    layer_rotation: f32,
    source_rotation_deg: u32,
) -> (f32, f32, f32, f32, f32) {
    let normalized = source_rotation_deg % 360;
    if normalized == 90 || normalized == 270 {
        let cx = x + width * 0.5;
        let cy = y + height * 0.5;
        (
            cx - height * 0.5,
            cy - width * 0.5,
            height,
            width,
            layer_rotation + normalized as f32,
        )
    } else if normalized == 180 {
        (x, y, width, height, layer_rotation + 180.0)
    } else {
        (x, y, width, height, layer_rotation)
    }
}

/// Compute the centered aspect-fit rectangle `(x, y, w, h)` for a source frame
/// of size `(src_w, src_h)` inside a target box `(box_x, box_y, box_w, box_h)`.
pub fn compute_aspect_fit_rect(
    src_w: f32,
    src_h: f32,
    box_x: f32,
    box_y: f32,
    box_w: f32,
    box_h: f32,
) -> (f32, f32, f32, f32) {
    let (fx, fy, fw, fh) =
        resolve_conform(ConformMode::Fit, src_w, src_h, box_w, box_h, 1.0, 0.0, 0.0);
    (box_x + fx, box_y + fy, fw, fh)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn samsung_s21_display_matrix_detects_90_cw() {
        // Real tkhd matrix from Galaxy S21 portrait video (20261225_234209.mp4)
        let matrix = [0, 65536, 0, -65536, 0, 0, 0, 0, 1073741824];
        let raw_rot = -(av_display_rotation_get(&matrix) as i32);
        assert_eq!(snap_display_rotation(raw_rot), 90);
    }

    #[test]
    fn display_matrix_handles_0_180_270() {
        let m0 = [65536, 0, 0, 0, 65536, 0];
        let m180 = [-65536, 0, 0, 0, -65536, 0];
        let m270 = [0, -65536, 0, 65536, 0, 0];
        assert_eq!(snap_display_rotation(-(av_display_rotation_get(&m0) as i32)), 0);
        assert_eq!(snap_display_rotation(-(av_display_rotation_get(&m180) as i32)), 180);
        assert_eq!(snap_display_rotation(-(av_display_rotation_get(&m270) as i32)), 270);
    }

    #[test]
    fn rotate_rgba_90_swaps_dimensions_and_moves_top_left_to_top_right() {
        // 3x2 image with unique R values 1..=6
        let src: Vec<u8> = (1u8..=6).flat_map(|v| [v, 0, 0, 255]).collect();
        let (dst, ow, oh) = rotate_rgba(&src, 3, 2, 90);
        assert_eq!((ow, oh), (2, 3));
        // Row 0 of rotated image: [pixel(0,1)=4, pixel(0,0)=1]
        assert_eq!(dst[0], 4);
        assert_eq!(dst[4], 1);
        // Row 2 of rotated image: [pixel(2,1)=6, pixel(2,0)=3]
        assert_eq!(dst[16], 6);
        assert_eq!(dst[20], 3);
    }

    #[test]
    fn rotate_rgba_270_swaps_dimensions_and_moves_top_right_to_top_left() {
        let src: Vec<u8> = (1u8..=6).flat_map(|v| [v, 0, 0, 255]).collect();
        let (dst, ow, oh) = rotate_rgba(&src, 3, 2, 270);
        assert_eq!((ow, oh), (2, 3));
        // Row 0 of 270° CW: [pixel(2,0)=3, pixel(2,1)=6]
        assert_eq!(dst[0], 3);
        assert_eq!(dst[4], 6);
    }

    #[test]
    fn aspect_fit_portrait_inside_landscape_canvas() {
        let (x, y, w, h) = compute_aspect_fit_rect(1080.0, 1920.0, 0.0, 0.0, 1920.0, 1080.0);
        assert!((w - 607.5).abs() < 0.01);
        assert!((h - 1080.0).abs() < 0.01);
        assert!((x - (1920.0 - 607.5) * 0.5).abs() < 0.01);
        assert!((y - 0.0).abs() < 0.01);
    }

    #[test]
    fn aspect_fit_landscape_inside_portrait_canvas() {
        let (x, y, w, h) = compute_aspect_fit_rect(1920.0, 1080.0, 0.0, 0.0, 1080.0, 1920.0);
        assert!((w - 1080.0).abs() < 0.01);
        assert!((h - 607.5).abs() < 0.01);
        assert!((x - 0.0).abs() < 0.01);
        assert!((y - (1920.0 - 607.5) * 0.5).abs() < 0.01);
    }

    #[test]
    fn resolve_conform_matches_desktop_modes_for_16_9_in_9_16() {
        // Fit: 1080x607.5 centered at y = 656.25
        let (fx, fy, fw, fh) =
            resolve_conform(ConformMode::Fit, 1920.0, 1080.0, 1080.0, 1920.0, 1.0, 0.0, 0.0);
        assert!((fx - 0.0).abs() < 0.01 && (fy - 656.25).abs() < 0.01);
        assert!((fw - 1080.0).abs() < 0.01 && (fh - 607.5).abs() < 0.01);

        // Fill: 3413.33x1920 centered at x = -1166.67
        let (lx, ly, lw, lh) =
            resolve_conform(ConformMode::Fill, 1920.0, 1080.0, 1080.0, 1920.0, 1.0, 0.0, 0.0);
        assert!((lw - 3413.33).abs() < 0.5 && (lh - 1920.0).abs() < 0.01);
        assert!((lx - (1080.0 - lw) * 0.5).abs() < 0.01 && ly.abs() < 0.01);

        // Stretch: fills exact canvas box
        let (sx, sy, sw, sh) =
            resolve_conform(ConformMode::Stretch, 1920.0, 1080.0, 1080.0, 1920.0, 1.0, 0.0, 0.0);
        assert!((sx - 0.0).abs() < 0.01 && (sy - 0.0).abs() < 0.01);
        assert!((sw - 1080.0).abs() < 0.01 && (sh - 1920.0).abs() < 0.01);

        // None (original): preserves native 1920x1080 pixels
        let (nx, ny, nw, nh) =
            resolve_conform(ConformMode::None, 1920.0, 1080.0, 1080.0, 1920.0, 1.0, 0.0, 0.0);
        assert!((nw - 1920.0).abs() < 0.01 && (nh - 1080.0).abs() < 0.01);
        assert!((nx + 420.0).abs() < 0.01 && (ny - 420.0).abs() < 0.01);
    }

    #[test]
    fn resolve_conform_applies_user_scale_and_offset_on_top_of_base() {
        let (x, y, w, h) =
            resolve_conform(ConformMode::Fit, 1920.0, 1080.0, 1080.0, 1920.0, 1.5, 40.0, -30.0);
        assert!((w - 1620.0).abs() < 0.01 && (h - 911.25).abs() < 0.01);
        assert!((x - ((1080.0 - 1620.0) * 0.5 + 40.0)).abs() < 0.01);
        assert!((y - ((1920.0 - 911.25) * 0.5 - 30.0)).abs() < 0.01);
    }

    #[test]
    fn apply_source_rotation_matches_desktop_center_swap() {
        let (rx, ry, rw, rh, rot) =
            apply_source_rotation_to_spec_geometry(656.25, 0.0, 607.5, 1080.0, 0.0, 90);
        assert!((rw - 1080.0).abs() < 0.01 && (rh - 607.5).abs() < 0.01);
        assert!((rx - (656.25 + 607.5 * 0.5 - 1080.0 * 0.5)).abs() < 0.01);
        assert!((ry - (1080.0 * 0.5 - 607.5 * 0.5)).abs() < 0.01);
        assert!((rot - 90.0).abs() < 0.01);
    }
}

