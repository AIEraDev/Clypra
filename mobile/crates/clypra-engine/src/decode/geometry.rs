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
    if !src_w.is_finite()
        || !src_h.is_finite()
        || src_w <= 0.0
        || src_h <= 0.0
        || !box_w.is_finite()
        || !box_h.is_finite()
        || box_w <= 0.0
        || box_h <= 0.0
    {
        return (box_x, box_y, box_w, box_h);
    }

    let src_aspect = src_w / src_h;
    let box_aspect = box_w / box_h;
    let (fit_w, fit_h) = if src_aspect > box_aspect {
        (box_w, box_w / src_aspect)
    } else {
        (box_h * src_aspect, box_h)
    };
    let fit_x = box_x + (box_w - fit_w) * 0.5;
    let fit_y = box_y + (box_h - fit_h) * 0.5;
    (fit_x, fit_y, fit_w, fit_h)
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
}

