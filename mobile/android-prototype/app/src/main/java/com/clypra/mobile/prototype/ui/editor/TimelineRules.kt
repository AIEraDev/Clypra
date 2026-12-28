package com.clypra.mobile.prototype.ui.editor

import com.clypra.mobile.prototype.model.Clip
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.model.Track
import com.clypra.mobile.prototype.model.TrackType
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong

/**
 * Explicit unpopulated interval on a track — mirrors desktop `src/lib/timeline/gapEngine.ts`.
 */
data class TimelineGap(
    val id: String,
    val trackId: String,
    val startTimeSec: Double,
    val durationSec: Double
) {
    val endTimeSec: Double get() = startTimeSec + durationSec
}

enum class SnapEdge { NONE, HEAD, TAIL }

/**
 * Result of dual-edge magnetic snapping with screen-calibrated escape hysteresis.
 * Mirrors desktop `src/lib/timeline/playheadSnapEngine.ts` + `src/lib/snap/snapConstants.ts`.
 */
data class SnapEvalResult(
    val startTimeSec: Double,
    val snapped: Boolean,
    val guideTimeSec: Double?,
    val edge: SnapEdge,
    val anchorSec: Double?
)

data class TrimClampResult(
    val startSec: Double,
    val durationSec: Double,
    val trimStartSec: Double
)

/**
 * Single source of truth for Clypra mobile timeline/track/clip rules & invariants.
 * Ported directly from desktop:
 * - `docs/engineering/nle-architecture-and-semantics.md`
 * - `src/lib/timeline/trackTypeConfig.ts`
 * - `src/lib/timeline/placementPolicy.ts`
 * - `src/lib/timeline/gapEngine.ts`
 * - `src/lib/timeline/followMainTrack.ts`
 * - `src/lib/timeline/playheadSnapEngine.ts`
 */
object TimelineRules {
    /** Touch-calibrated magnetic hysteresis (desktop uses 6px in / 14px escape for mouse). */
    const val SNAP_IN_DP: Double = 8.0
    const val SNAP_ESCAPE_DP: Double = 18.0
    const val MAX_STILL_DURATION_SEC: Double = 3600.0
    const val EPSILON: Double = 0.001

    /** Frame-aligned touch-safe minimum clip duration (never zero or negative). */
    fun minClipDuration(fps: Int): Double = max(1.0 / max(1, fps).toDouble(), 0.15)

    /** Strict clip-kind to track-type compatibility (`trackTypeConfig.ts`). */
    fun isTrackCompatible(clipKind: ClipKind, trackType: TrackType): Boolean = when (clipKind) {
        ClipKind.VIDEO, ClipKind.IMAGE -> trackType == TrackType.VIDEO || trackType == TrackType.OVERLAY
        ClipKind.AUDIO -> trackType == TrackType.AUDIO
        ClipKind.TEXT -> trackType == TrackType.TEXT
        ClipKind.CAPTION -> trackType == TrackType.CAPTION
        ClipKind.FILTER -> trackType == TrackType.FILTER
    }

    fun defaultTrackType(clipKind: ClipKind): TrackType = when (clipKind) {
        ClipKind.VIDEO, ClipKind.IMAGE -> TrackType.VIDEO
        ClipKind.AUDIO -> TrackType.AUDIO
        ClipKind.TEXT -> TrackType.TEXT
        ClipKind.CAPTION -> TrackType.CAPTION
        ClipKind.FILTER -> TrackType.FILTER
    }

    fun isTrackLocked(trackId: String, tracks: List<Track>): Boolean =
        tracks.firstOrNull { it.id == trackId }?.locked ?: false

    fun isTrackHidden(trackId: String, tracks: List<Track>): Boolean =
        tracks.firstOrNull { it.id == trackId }?.hidden ?: false

    /**
     * Finds the topmost visible timeline `filter` clip covering `timeSec`
     * (desktop `evaluator.ts` parity: highest `track.index` / top visual lane wins).
     */
    fun activeFilterClip(tracks: List<Track>, clips: List<Clip>, timeSec: Double): Clip? {
        val trackMap = tracks.associateBy { it.id }
        return clips
            .filter { c ->
                if (c.kind != ClipKind.FILTER) return@filter false
                if (trackMap[c.trackId]?.hidden == true) return@filter false
                val fp = c.filterPreset.trim()
                if (fp.isEmpty() || fp == "None") return@filter false
                timeSec >= c.startTimeSec - 1e-4 && timeSec < c.startTimeSec + c.durationSec
            }
            .maxByOrNull { trackMap[it.trackId]?.index ?: 0 }
    }

    /** Exact desktop precedence: per-clip filter overrides the global timeline `filter` clip. */
    fun effectiveFilter(clip: Clip, tracks: List<Track>, clips: List<Clip>, timeSec: Double): Pair<String, Float> {
        val own = clip.filterPreset.trim()
        if (own.isNotEmpty() && own != "None") {
            return own to clip.filterIntensity.coerceIn(0f, 1f)
        }
        val fc = activeFilterClip(tracks, clips, timeSec)
        if (fc != null) {
            return fc.filterPreset.trim() to fc.filterIntensity.coerceIn(0f, 1f)
        }
        return "None" to 1.0f
    }

    /** Primary video track (A-roll, lowest index VIDEO track) is never auto-pruned. */
    fun primaryVideoTrackId(tracks: List<Track>): String? =
        tracks.filter { it.type == TrackType.VIDEO }.minByOrNull { it.index }?.id

    /**
     * Canonical Option A (desktop `trackTypeConfig.ts`) visual row order top-to-bottom:
     * 1. Upper visual layers (`CAPTION`, `TEXT`, `OVERLAY`) sorted highest `index` first (top = frontmost).
     * 2. Main video track(s) (`VIDEO`) sorted highest `index` first (A-roll sits below overlays, above audio).
     * 3. Audio lanes (`AUDIO`) sorted lowest `index` first (`A1`, `A2`... at bottom).
     */
    fun displayOrder(tracks: List<Track>): List<Track> = tracks.sortedWith(
        compareBy<Track>(
            { t ->
                when (t.type) {
                    TrackType.CAPTION -> 0
                    TrackType.TEXT -> 1
                    TrackType.FILTER -> 2
                    TrackType.OVERLAY -> 3
                    TrackType.VIDEO -> 4
                    TrackType.AUDIO -> 5
                }
            },
            { t -> if (t.type == TrackType.AUDIO) t.index else -t.index }
        )
    )

    /**
     * Deterministic back-to-front compositor `zIndex` map (`VIDEO` always behind `OVERLAY`,
     * ascending by `track.index`). Guarantees `OV` layers always render on top of main `V1`.
     */
    fun layerZIndexMap(tracks: List<Track>): Map<String, Int> {
        val sorted = tracks.sortedWith(
            compareBy<Track>(
                { t ->
                    when (t.type) {
                        TrackType.VIDEO -> 0
                        TrackType.OVERLAY -> 1
                        TrackType.TEXT -> 2
                        TrackType.CAPTION -> 3
                        TrackType.AUDIO -> 4
                        TrackType.FILTER -> 5
                    }
                },
                { it.index }
            )
        )
        return sorted.mapIndexed { idx, track -> track.id to idx }.toMap()
    }

    /**
     * Hit-tests a vertical drag delta (`dragOffsetYDp`) against actual cumulative track row
     * heights (`rowHeightsDp` matching `displayTracks` order).
     * - Dragging a `VIDEO`/`IMAGE` clip above the topmost visual row creates a new `OVERLAY` lane
     *   at `maxVisualIndex + 1` (above `V1`).
     * - Dragging onto an incompatible lane (e.g., image onto `AUDIO`) returns `sourceTrack.index`.
     */
    fun resolveDropTrackIndex(
        sourceTrack: Track,
        clipKind: ClipKind,
        dragOffsetYDp: Float,
        displayTracks: List<Track>,
        rowHeightsDp: List<Float>,
        trackGapDp: Float
    ): Int {
        val srcRow = displayTracks.indexOfFirst { it.id == sourceTrack.id }
        if (srcRow < 0 || rowHeightsDp.size != displayTracks.size) return sourceTrack.index

        val centers = FloatArray(displayTracks.size)
        var cursor = 0f
        for (i in displayTracks.indices) {
            centers[i] = cursor + rowHeightsDp[i] * 0.5f
            cursor += rowHeightsDp[i] + trackGapDp
        }
        val targetY = centers[srcRow] + dragOffsetYDp

        // Dragged above the top row -> spawn a new OVERLAY lane on top of the visual stack
        if ((clipKind == ClipKind.VIDEO || clipKind == ClipKind.IMAGE) && targetY < -rowHeightsDp[0] * 0.35f) {
            val maxVisualIdx = displayTracks
                .filter { it.type == TrackType.VIDEO || it.type == TrackType.OVERLAY }
                .maxOfOrNull { it.index } ?: 0
            return maxVisualIdx + 1
        }

        // Nearest existing row center
        val nearestIdx = centers.indices.minByOrNull { abs(centers[it] - targetY) } ?: srcRow
        val targetTrack = displayTracks[nearestIdx]
        return if (!targetTrack.locked && isTrackCompatible(clipKind, targetTrack.type)) {
            targetTrack.index
        } else {
            sourceTrack.index
        }
    }

    /** Auto-prunes empty non-primary tracks (`trackTypeConfig.ts`: `autoPrune: true`). */
    fun pruneEmptySecondaryTracks(tracks: List<Track>, clips: List<Clip>): List<Track> {
        val primaryId = primaryVideoTrackId(tracks)
        val occupied = clips.mapTo(HashSet()) { it.trackId }
        return tracks.filter { it.id == primaryId || it.id in occupied }
    }

    /**
     * Speed-aware, media-bound-safe trim clamping (`nle-architecture-and-semantics.md`).
     * Preserves: `0 <= start`, `duration >= minDur`, `0 <= trimIn`, `trimIn + duration * speed <= maxSource`.
     */
    fun clampTrim(
        clip: Clip,
        newStartSec: Double,
        newDurationSec: Double,
        newTrimStartSec: Double,
        fps: Int
    ): TrimClampResult {
        val minDur = minClipDuration(fps)
        val speed = max(0.1, clip.speed.toDouble())
        val isFiniteSource = clip.kind == ClipKind.VIDEO || clip.kind == ClipKind.AUDIO
        val currentSourceEnd = clip.trimStartSec + clip.durationSec * speed
        val maxSource = if (isFiniteSource) max(clip.mediaDurationSec, currentSourceEnd) else MAX_STILL_DURATION_SEC

        val safeStart = max(0.0, if (newStartSec.isFinite()) newStartSec else clip.startTimeSec)
        var safeTrim = max(0.0, if (newTrimStartSec.isFinite()) newTrimStartSec else clip.trimStartSec)
        var safeDur = max(minDur, if (newDurationSec.isFinite()) newDurationSec else clip.durationSec)

        if (isFiniteSource) {
            val maxTrimStart = max(0.0, maxSource - minDur * speed)
            safeTrim = min(safeTrim, maxTrimStart)
            val maxDurFromTrim = max(minDur, (maxSource - safeTrim) / speed)
            safeDur = min(safeDur, maxDurFromTrim)
        } else {
            safeDur = min(safeDur, MAX_STILL_DURATION_SEC)
        }

        return TrimClampResult(safeStart, safeDur, safeTrim)
    }

    /** Returns whether `[start, start + duration)` collides with any clip on `trackId`. */
    fun hasOverlap(
        start: Double,
        duration: Double,
        trackId: String,
        ignoreClipId: String? = null,
        clips: List<Clip>
    ): Boolean {
        val end = start + max(0.0, duration)
        return clips.any { c ->
            c.trackId == trackId && c.id != ignoreClipId &&
                c.startTimeSec < end - EPSILON && (c.startTimeSec + c.durationSec) > start + EPSILON
        }
    }

    /**
     * Resolves a non-overlapping start position on `trackId` by snapping cleanly to the nearest
     * free edge (before blocker if room exists, otherwise right after blocker).
     */
    fun resolveNonOverlappingStart(
        candidateStart: Double,
        duration: Double,
        trackId: String,
        ignoreClipId: String,
        clips: List<Clip>
    ): Double {
        val safeStart = max(0.0, candidateStart)
        val others = clips.filter { it.trackId == trackId && it.id != ignoreClipId }.sortedBy { it.startTimeSec }
        if (others.isEmpty()) return safeStart

        val end = safeStart + duration
        val hit = others.firstOrNull { c ->
            c.startTimeSec < end - EPSILON && (c.startTimeSec + c.durationSec) > safeStart + EPSILON
        } ?: return safeStart

        val beforePos = hit.startTimeSec - duration
        val afterPos = hit.startTimeSec + hit.durationSec
        if (beforePos >= 0.0 && !hasOverlap(beforePos, duration, trackId, ignoreClipId, others)) {
            if (abs(safeStart - beforePos) <= abs(afterPos - safeStart)) {
                return beforePos
            }
        }
        var cursor = afterPos
        for (c in others) {
            if (c.startTimeSec + c.durationSec > cursor + EPSILON) {
                if (c.startTimeSec < cursor + duration - EPSILON) {
                    cursor = c.startTimeSec + c.durationSec
                } else {
                    break
                }
            }
        }
        return cursor
    }

    /** Finds an unlocked compatible track that has no overlap during `[start, start + duration)`. */
    fun findUnoccupiedCompatibleTrack(
        clipKind: ClipKind,
        start: Double,
        duration: Double,
        tracks: List<Track>,
        clips: List<Clip>,
        preferTrackId: String? = null
    ): Track? = tracks
        .filter { !it.locked && isTrackCompatible(clipKind, it.type) }
        .sortedWith(compareBy<Track> { if (it.id == preferTrackId) 0 else 1 }.thenBy { it.index })
        .firstOrNull { t -> !hasOverlap(start, duration, t.id, null, clips) }

    /**
     * Direct mobile port of desktop `resolveAddToTimelinePlacement` (`placementPolicy.ts`):
     * - Reuses an existing unlocked track of exact `trackType` only when `[start, start + duration)` is free.
     * - If every track of that type is occupied or locked, creates a brand-new lane so clips NEVER stack.
     */
    fun resolveInsertTrack(
        trackType: TrackType,
        startSec: Double,
        durationSec: Double,
        tracks: List<Track>,
        clips: List<Clip>,
        makeId: () -> String
    ): Pair<Track, List<Track>> {
        val candidates = tracks
            .filter { it.type == trackType && !it.locked }
            .sortedBy { it.index }
        val free = candidates.firstOrNull { t ->
            !hasOverlap(startSec, durationSec, t.id, null, clips)
        }
        if (free != null) return free to tracks

        val nextIdx = (tracks.maxOfOrNull { it.index } ?: 0) + 1
        val countOfType = tracks.count { it.type == trackType } + 1
        val baseLabel = when (trackType) {
            TrackType.VIDEO -> "Video"
            TrackType.OVERLAY -> "Overlay"
            TrackType.AUDIO -> "Audio"
            TrackType.TEXT -> "Text"
            TrackType.CAPTION -> "Captions"
            TrackType.FILTER -> "Filter"
        }
        val label = if (countOfType == 1) baseLabel else "$baseLabel $countOfType"
        val created = Track(makeId(), trackType, label, nextIdx)
        return created to (tracks + created)
    }

    /** Detects explicit empty gaps between clips on `trackId` (`gapEngine.ts`). */
    fun detectGaps(trackId: String, clips: List<Clip>): List<TimelineGap> {
        val sorted = clips.filter { it.trackId == trackId }.sortedBy { it.startTimeSec }
        if (sorted.isEmpty()) return emptyList()

        val gaps = mutableListOf<TimelineGap>()
        if (sorted.first().startTimeSec > 0.08) {
            gaps.add(TimelineGap("gap-$trackId-0", trackId, 0.0, sorted.first().startTimeSec))
        }
        for (i in 0 until sorted.size - 1) {
            val curEnd = sorted[i].startTimeSec + sorted[i].durationSec
            val nextStart = sorted[i + 1].startTimeSec
            if (nextStart > curEnd + 0.08) {
                gaps.add(
                    TimelineGap(
                        "gap-$trackId-${(curEnd * 1000.0).roundToLong()}",
                        trackId,
                        curEnd,
                        nextStart - curEnd
                    )
                )
            }
        }
        return gaps
    }

    /**
     * Shifts clips on other unlocked tracks to follow removals on the main video track
     * (`followMainTrack.ts`). Clips maintain order and never overlap neighbors.
     */
    fun applyMainTrackFollow(
        tracks: List<Track>,
        clips: List<Clip>,
        mainTrackId: String,
        removedStart: Double,
        removedDuration: Double
    ): List<Clip> {
        if (removedDuration <= EPSILON) return clips
        val updates = HashMap<String, Double>()

        for (track in tracks) {
            if (track.id == mainTrackId || track.locked) continue
            val trackClips = clips.filter { it.trackId == track.id }.sortedBy { it.startTimeSec }
            var floor = 0.0
            for (c in trackClips) {
                val shift = max(0.0, min(c.startTimeSec - removedStart, removedDuration))
                val nextStart = if (shift > EPSILON) max(floor, c.startTimeSec - shift) else max(floor, c.startTimeSec)
                if (abs(nextStart - c.startTimeSec) > EPSILON) {
                    updates[c.id] = nextStart
                }
                floor = max(floor, nextStart + c.durationSec)
            }
        }

        if (updates.isEmpty()) return clips
        return clips.map { c -> updates[c.id]?.let { c.copy(startTimeSec = it) } ?: c }
    }

    /**
     * Collects sorted snap targets (sequence start/end, playhead, clip head & tail)
     * while skipping locked tracks (`playheadSnapEngine.ts`).
     */
    fun collectSnapTargets(
        clips: List<Clip>,
        tracks: List<Track>,
        playheadSec: Double,
        sequenceEndSec: Double,
        ignoreClipId: String? = null
    ): List<Double> {
        val lockedIds = tracks.filter { it.locked }.mapTo(HashSet()) { it.id }
        val raw = mutableListOf(0.0, playheadSec)
        if (sequenceEndSec > 0.05) raw.add(sequenceEndSec)
        for (c in clips) {
            if (c.id == ignoreClipId || c.trackId in lockedIds) continue
            raw.add(c.startTimeSec)
            raw.add(c.startTimeSec + c.durationSec)
        }
        return raw.sorted()
    }

    /** Dual-edge (head & tail) magnetic snapping with asymmetric snap-in / escape hysteresis. */
    fun evaluateDragSnap(
        candidateStartSec: Double,
        clipDurationSec: Double,
        ignoreClipId: String,
        clips: List<Clip>,
        tracks: List<Track>,
        playheadSec: Double,
        sequenceEndSec: Double,
        pixelsPerSecond: Float,
        snapEnabled: Boolean,
        currentAnchorSec: Double? = null
    ): SnapEvalResult {
        val clampedStart = max(0.0, candidateStartSec)
        if (!snapEnabled) {
            return SnapEvalResult(clampedStart, snapped = false, guideTimeSec = null, edge = SnapEdge.NONE, anchorSec = null)
        }
        val safePps = max(12.0, pixelsPerSecond.toDouble())
        val snapInSec = SNAP_IN_DP / safePps
        val escapeSec = SNAP_ESCAPE_DP / safePps
        val targets = collectSnapTargets(clips, tracks, playheadSec, sequenceEndSec, ignoreClipId)

        if (currentAnchorSec != null) {
            if (abs(clampedStart - currentAnchorSec) <= escapeSec) {
                return SnapEvalResult(max(0.0, currentAnchorSec), true, currentAnchorSec, SnapEdge.HEAD, currentAnchorSec)
            }
            if (abs((clampedStart + clipDurationSec) - currentAnchorSec) <= escapeSec && currentAnchorSec - clipDurationSec >= -EPSILON) {
                return SnapEvalResult(max(0.0, currentAnchorSec - clipDurationSec), true, currentAnchorSec, SnapEdge.TAIL, currentAnchorSec)
            }
        }

        var bestStart = clampedStart
        var bestDist = snapInSec
        var bestGuide: Double? = null
        var bestEdge = SnapEdge.NONE

        for (t in targets) {
            val headDist = abs(clampedStart - t)
            if (headDist < bestDist) {
                bestDist = headDist
                bestStart = max(0.0, t)
                bestGuide = t
                bestEdge = SnapEdge.HEAD
            }
            val tailTargetStart = t - clipDurationSec
            if (tailTargetStart >= -EPSILON) {
                val tailDist = abs((clampedStart + clipDurationSec) - t)
                if (tailDist < bestDist) {
                    bestDist = tailDist
                    bestStart = max(0.0, tailTargetStart)
                    bestGuide = t
                    bestEdge = SnapEdge.TAIL
                }
            }
        }

        return SnapEvalResult(bestStart, bestGuide != null, bestGuide, bestEdge, bestGuide)
    }

    /** Finds immediately following abutting clip on same track with matching source & speed (`clip.join`). */
    fun findJoinableNextClip(clip: Clip, clips: List<Clip>): Clip? {
        val assetId = clip.mediaAssetId ?: return null
        if (assetId.isBlank()) return null
        val seam = clip.startTimeSec + clip.durationSec
        return clips.firstOrNull { next ->
            next.trackId == clip.trackId &&
                next.id != clip.id &&
                next.mediaAssetId == assetId &&
                abs(next.startTimeSec - seam) < 0.08 &&
                abs(next.speed - clip.speed) < 0.01f
        }
    }

    data class EvaluatedClipTransform(
        val scale: Float,
        val offsetX: Float,
        val offsetY: Float,
        val rotationDeg: Float,
        val opacity: Float,
        val volume: Float
    )

    data class PreviewOutputSpec(val width: Int, val height: Int, val tier: String)

    /** Linearly interpolates keyframed clip properties at clip-local `localSec` with endpoint clamping. */
    fun evaluateClipTransform(clip: Clip, localSec: Double): EvaluatedClipTransform {
        if (clip.keyframes.isEmpty()) {
            return EvaluatedClipTransform(
                clip.scale, clip.offsetX, clip.offsetY, clip.rotationDeg, clip.opacity, clip.volume
            )
        }
        fun sample(prop: String, fallback: Float): Float {
            val matching = clip.keyframes
                .filter { it.property == prop }
                .sortedBy { it.timeOffsetSec }
            if (matching.isEmpty()) return fallback
            val first = matching.first()
            val last = matching.last()
            if (localSec <= first.timeOffsetSec) return first.value
            if (localSec >= last.timeOffsetSec) return last.value
            for (i in 0 until matching.size - 1) {
                val a = matching[i]
                val b = matching[i + 1]
                if (localSec in a.timeOffsetSec..b.timeOffsetSec) {
                    val span = b.timeOffsetSec - a.timeOffsetSec
                    if (span <= 1e-6) return b.value
                    val t = ((localSec - a.timeOffsetSec) / span).toFloat()
                    return a.value + (b.value - a.value) * t
                }
            }
            return last.value
        }
        return EvaluatedClipTransform(
            scale = max(0.05f, sample("scale", clip.scale)),
            offsetX = sample("offsetX", clip.offsetX),
            offsetY = sample("offsetY", clip.offsetY),
            rotationDeg = sample("rotationDeg", clip.rotationDeg),
            opacity = sample("opacity", clip.opacity).coerceIn(0f, 1f),
            volume = sample("volume", clip.volume).coerceIn(0f, 2f)
        )
    }

    /** Maps Settings `Preview Quality` label to even-pixel Rust output size & tier string. */
    fun previewOutputSize(canvasWidth: Int, canvasHeight: Int, quality: String): PreviewOutputSpec {
        val (factor, tier) = when (quality.lowercase()) {
            "low" -> 0.35 to "quarter"
            "med", "medium" -> 0.50 to "half"
            "high" -> 0.75 to "full"
            else -> 1.00 to "full"
        }
        fun even(v: Double): Int = max(128, (Math.round(v).toInt() / 2) * 2)
        return PreviewOutputSpec(
            width = even(max(128, canvasWidth) * factor),
            height = even(max(128, canvasHeight) * factor),
            tier = tier
        )
    }

    // Smart Long-Video Import Policy (Option A)
    const val SOFT_WARN_VIDEO_DURATION_SEC: Double = 600.0     // 10 min
    const val HARD_MAX_VIDEO_DURATION_SEC: Double = 3600.0     // 60 min
    const val SOFT_WARN_VIDEO_BYTES: Long = 1_000_000_000L     // ~1 GB

    sealed class VideoImportAdvice {
        data object Allow : VideoImportAdvice()
        data class WarnLong(val durationSec: Double, val bytes: Long, val reason: String) : VideoImportAdvice()
        data class BlockExtreme(val durationSec: Double, val bytes: Long, val reason: String) : VideoImportAdvice()
    }

    fun evaluateVideoImport(durationSec: Double, fileSizeBytes: Long = 0L): VideoImportAdvice {
        val dur = max(0.0, durationSec)
        val bytes = max(0L, fileSizeBytes)
        if (dur > HARD_MAX_VIDEO_DURATION_SEC) {
            val mins = Math.round(dur / 60.0).toInt()
            return VideoImportAdvice.BlockExtreme(
                durationSec = dur,
                bytes = bytes,
                reason = "This clip is $mins min long — over the 60 min single-clip limit. Trim a segment to keep editing and export reliable."
            )
        }
        if (dur > SOFT_WARN_VIDEO_DURATION_SEC || bytes > SOFT_WARN_VIDEO_BYTES) {
            val mins = Math.round(dur / 60.0).toInt()
            val gb = bytes.toDouble() / 1_073_741_824.0
            val sizeStr = if (bytes > SOFT_WARN_VIDEO_BYTES) String.format(java.util.Locale.US, " (%.1f GB)", gb) else ""
            return VideoImportAdvice.WarnLong(
                durationSec = dur,
                bytes = bytes,
                reason = "This video is $mins min$sizeStr. Trim a segment for instant editing & smaller exports, or enable Proxy Editing for smooth full-length scrubbing."
            )
        }
        return VideoImportAdvice.Allow
    }
}
