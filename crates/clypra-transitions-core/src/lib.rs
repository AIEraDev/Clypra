//! Single source of truth mapping transition preset keys/aliases to the
//! uniform `(transition_type, angle_rad)` consumed by `gpu_transitions.wgsl`
//! (byte-identical between desktop `src-tauri` and mobile `clypra-engine`).

use std::f32::consts::{FRAC_PI_2, FRAC_PI_4, PI};

/// Canonical result for `gpu_transitions.wgsl` uniforms.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ResolvedTransition {
    pub transition_type: u32,
    pub angle_rad: f32,
    pub default_fade_color: [f32; 4],
}

/// Resolves canonical `blur_strength` for `gpu_transitions.wgsl` so desktop
/// and mobile render identical `zoom-blur` and `blur-fade` intensity.
pub fn resolve_blur_strength(transition_type: u32, intensity: f32) -> f32 {
    let clamped = intensity.clamp(0.0, 2.0);
    if transition_type == 2 {
        // zoom-blur uses `scale = 1 + i/8 * strength`; 0.25 keeps zoom natural (<= 1.25x at 1.0).
        0.25 * clamped
    } else {
        // blur-fade divides strength by 80.0; keep full clamped intensity.
        clamped
    }
}

/// Resolves any desktop or mobile transition key/alias to the canonical
/// `(transition_type, angle_rad, default_fade_color)` for `gpu_transitions.wgsl`.
pub fn resolve_transition(raw_key: &str) -> ResolvedTransition {
    let key = raw_key.trim().to_ascii_lowercase().replace('_', "-");
    let (transition_type, angle_rad) = match key.as_str() {
        "cross-dissolve" | "crossdissolve" | "dissolve" | "tr-cross-dissolve"
        | "cross-dissolve-smooth" => (0, 0.0),
        "wipe" | "directional-wipe" | "wipe-right" => (1, 0.0),
        "wipe-left" => (1, PI),
        "wipe-up" => (1, -FRAC_PI_2),
        "wipe-down" => (1, FRAC_PI_2),
        "wipe-diagonal" => (1, FRAC_PI_4),
        "zoom-blur" => (2, 0.0),
        "iris" | "iris-wipe" => (3, 0.0),
        "slide-left" => (4, 0.0),
        "slide-right" => (5, 0.0),
        "slide-up" => (6, 0.0),
        "slide-down" => (7, 0.0),
        "fade-through-color" | "dip-to-black" | "dip-to-white" => (8, 0.0),
        "blur-fade" => (9, 0.0),
        "glitch" | "glitch-cut" => (10, 0.0),
        "rgb-split" | "chromatic" => (11, 0.0),
        "film-burn" => (12, 0.0),
        "light-leak" => (13, 0.0),
        "whip-pan" | "whip-pan-fast" => (14, 0.0),
        "wipe-clockwise" | "clock-wipe" => (15, 0.0),
        "circle-wipe" => (16, 0.0),
        "diamond-wipe" => (17, 0.0),
        "rectangle-wipe" => (18, 0.0),
        "zoom-in" => (19, 0.0),
        "zoom-out" => (20, 0.0),
        _ => (0, 0.0),
    };
    let default_fade_color = if key == "dip-to-white" {
        [1.0, 1.0, 1.0, 1.0]
    } else {
        [0.0, 0.0, 0.0, 1.0]
    };
    ResolvedTransition {
        transition_type,
        angle_rad,
        default_fade_color,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn covers_all_21_gpu_transition_modes() {
        let cases: &[(&str, u32, f32)] = &[
            ("cross-dissolve", 0, 0.0),
            ("tr-cross-dissolve", 0, 0.0),
            ("wipe-right", 1, 0.0),
            ("wipe-left", 1, PI),
            ("wipe-up", 1, -FRAC_PI_2),
            ("wipe-down", 1, FRAC_PI_2),
            ("wipe-diagonal", 1, FRAC_PI_4),
            ("directional_wipe", 1, 0.0),
            ("zoom-blur", 2, 0.0),
            ("iris-wipe", 3, 0.0),
            ("slide-left", 4, 0.0),
            ("slide-right", 5, 0.0),
            ("slide-up", 6, 0.0),
            ("slide-down", 7, 0.0),
            ("fade-through-color", 8, 0.0),
            ("dip-to-white", 8, 0.0),
            ("blur-fade", 9, 0.0),
            ("glitch-cut", 10, 0.0),
            ("chromatic", 11, 0.0),
            ("rgb_split", 11, 0.0),
            ("film-burn", 12, 0.0),
            ("light-leak", 13, 0.0),
            ("whip-pan-fast", 14, 0.0),
            ("wipe-clockwise", 15, 0.0),
            ("clock-wipe", 15, 0.0),
            ("circle-wipe", 16, 0.0),
            ("diamond-wipe", 17, 0.0),
            ("rectangle-wipe", 18, 0.0),
            ("zoom-in", 19, 0.0),
            ("zoom-out", 20, 0.0),
        ];
        for &(key, expected_type, expected_angle) in cases {
            let r = resolve_transition(key);
            assert_eq!(r.transition_type, expected_type, "key={key}");
            assert!((r.angle_rad - expected_angle).abs() < 1e-6, "key={key}");
        }
        assert_eq!(resolve_transition("dip-to-white").default_fade_color, [1.0, 1.0, 1.0, 1.0]);
        assert_eq!(resolve_transition("dip-to-black").default_fade_color, [0.0, 0.0, 0.0, 1.0]);
        assert_eq!(resolve_transition("unknown-key").transition_type, 0);
        assert!((resolve_blur_strength(2, 1.0) - 0.25).abs() < 1e-6);
        assert!((resolve_blur_strength(9, 1.0) - 1.0).abs() < 1e-6);
        assert!((resolve_blur_strength(9, 5.0) - 2.0).abs() < 1e-6);
    }
}
