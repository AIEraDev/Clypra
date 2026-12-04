/**
 * snapConstants.ts — Single Source of Truth for all snapping thresholds.
 *
 * Every snap threshold in Clypra lives here. No magic numbers should appear
 * in any snap implementation or test; import the relevant constant instead.
 *
 * Hierarchy:
 *   SNAP_PX          — pixel-space thresholds (canvas transform drag, timeline drag)
 *   SNAP_TIME        — time-domain thresholds (timeline, worker, keyframe)
 *   SNAP_ROTATION    — rotation degree thresholds (canvas transform)
 *   SNAP_PLAYHEAD    — playhead scrub snap-in / escape hysteresis
 *   SNAP_SLIDER      — slider auto-center snap zone
 *   SNAP_PANEL       — panel resize snap distance
 */

// ─── Pixel-space (canvas transform drag, timeline clip drag) ─────────────────

/**
 * Default pixel radius within which a clip edge or canvas alignment line
 * captures the dragged element. Applied to native preview transform drag and
 * all timeline clip-drag call sites.
 *
 * Lower = less sticky, requires more precision to snap.
 */
export const SNAP_THRESHOLD_PX = 5;

/**
 * Scale-adjusted canvas threshold formula: `max(SNAP_THRESHOLD_PX, SNAP_SCALE_NUMERATOR / scale)`.
 * Keeps hit targets physically consistent in screen pixels regardless of zoom.
 */
export const SNAP_SCALE_NUMERATOR = 8;

/** Transform-only canvas snapping; separate from timeline snapping. */
export const SNAP_TRANSFORM_THRESHOLD_PX = 3;
export const SNAP_TRANSFORM_SCALE_NUMERATOR = 4;

// ─── Time-domain (timeline clip drag, playhead, worker) ──────────────────────

/**
 * Maximum time (seconds) a dragged clip edge or the playhead can be from a
 * snap target before it snaps. Used as the shared default across:
 *   - useTimelineDrag
 *   - Clip.tsx trim drag
 *   - timelineSnapWorkerClient default
 *   - snapTargets.ts findSnap default (when no pixelsPerSecond available)
 */
export const SNAP_THRESHOLD_SECONDS = 0.06;

/**
 * Fallback snap radius in the background compute worker when no explicit radius
 * is provided by the caller. Slightly tighter than SNAP_THRESHOLD_SECONDS so
 * async results never over-commit.
 */
export const SNAP_WORKER_RADIUS_SECONDS = 0.08;

// ─── Rotation snap (canvas transform) ────────────────────────────────────────

/**
 * Angular tolerance (degrees) within which a rotation snaps to a cardinal
 * angle (0°, ±90°, ±180°). Lower = only snaps when very close.
 */
export const SNAP_ROTATION_CARDINAL_DEG = 5;

/**
 * Angular tolerance (degrees) within which a rotation snaps to a diagonal
 * angle (±45°, ±135°). Intentionally tighter than cardinal.
 */
export const SNAP_ROTATION_DIAGONAL_DEG = 4;

/**
 * General rotation controller snap threshold (degrees). Governs the
 * top-level TransformController rotation snap gate.
 */
export const SNAP_ROTATION_THRESHOLD_DEG = 6;

// ─── Playhead scrub (magnetic snap + escape hysteresis) ──────────────────────

/**
 * Pixel distance the pointer must be from a snap target to trigger snap-in
 * during playhead scrubbing.
 *
 * Lower = snaps less eagerly (requires the pointer to be closer).
 */
export const SNAP_PLAYHEAD_IN_PX = 6;

/**
 * Pixel distance the pointer must move from the snap anchor before the
 * playhead breaks free of its locked target (hysteresis / sticky resistance).
 *
 * Must be > SNAP_PLAYHEAD_IN_PX to create the asymmetric pull/release feel.
 * Lower = snaps feel lighter and easier to escape.
 */
export const SNAP_PLAYHEAD_ESCAPE_PX = 14;

/**
 * Two snap targets whose times are within this many seconds are considered
 * coincident; the higher-priority one wins.
 */
export const SNAP_COINCIDENT_EPSILON_SEC = 0.001;

// ─── Slider auto-center snap ─────────────────────────────────────────────────

/**
 * Half-width of the automatic snap-to-zero zone for symmetric sliders,
 * expressed as a fraction of the full range.
 *
 * Example: for a [-100, 100] slider (range = 200), threshold = 200 × 0.03 = ±6 units.
 * Lower = must drag closer to 0 before snapping.
 */
export const SNAP_SLIDER_CENTER_RATIO = 0.03;

// ─── Panel resize snap ───────────────────────────────────────────────────────

/**
 * Default pixel tolerance for panel resize snap points (e.g. snapping the
 * properties panel back to its default width).
 */
export const SNAP_PANEL_THRESHOLD_PX = 5;
