package com.clypra.mobile.prototype.ui.editor

import androidx.annotation.DrawableRes
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.clypra.mobile.prototype.model.Track
import com.clypra.mobile.prototype.model.TrackType
import com.clypra.mobile.prototype.ui.ClypraIcons
import java.util.Locale
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Exact mobile port of desktop `src/lib/timeline/rulerScale.ts` and
 * `src/lib/timeline/trackTypeConfig.ts` (Option A · Unified Studio Canvas).
 */
object TimelineMetrics {
    val HeaderWidth: Dp = 54.dp
    val RulerHeight: Dp = 26.dp
    val TrackGap: Dp = 6.dp
    val ClipCornerRadius: Dp = 7.dp
    val TrimHandleVisualWidth: Dp = 12.dp
    val TrimHandleHitWidth: Dp = 30.dp
    const val MIN_RULER_LABEL_GAP_DP: Float = 90f
    const val FRAME_CELL_MIN_DP_PER_FRAME: Float = 10f
    const val MIN_PPS: Float = 24f
    const val MAX_PPS: Float = 420f
}

enum class TimelineRulerLabelMode { FRAMES, TIMECODE }

data class TimelineRulerScale(
    val majorIntervalSeconds: Double,
    val minorIntervalSeconds: Double,
    val labelMode: TimelineRulerLabelMode
)

data class TrackVisualSpec(
    val badge: String,
    val rowHeight: Dp,
    val clipHeight: Dp,
    @DrawableRes val iconRes: Int,
    val isAudio: Boolean
)

object TimelineMath {
    private val secondCandidates = listOf(
        1.0 to 5, 2.0 to 4, 3.0 to 3, 5.0 to 5, 10.0 to 5,
        15.0 to 3, 30.0 to 6, 60.0 to 6, 120.0 to 4, 300.0 to 5
    )

    /** Direct port of desktop `getTimelineRulerScale(pixelsPerSecond, frameRate)`. */
    fun rulerScale(pixelsPerSecond: Float, frameRate: Int): TimelineRulerScale {
        val safePps = if (pixelsPerSecond.isFinite() && pixelsPerSecond > 0f) pixelsPerSecond.toDouble() else 50.0
        val safeFps = if (frameRate > 0) frameRate else 30

        val candidates = mutableListOf<Triple<Double, Int, TimelineRulerLabelMode>>()
        for (frames in listOf(2, 3, 5, 10, 15)) {
            if (frames < safeFps) {
                val div = when {
                    frames <= 3 -> frames
                    frames == 5 -> 5
                    frames == 10 -> 5
                    else -> 3
                }
                candidates.add(Triple(frames.toDouble() / safeFps.toDouble(), div, TimelineRulerLabelMode.FRAMES))
            }
        }
        for ((sec, div) in secondCandidates) {
            candidates.add(Triple(sec, div, TimelineRulerLabelMode.TIMECODE))
        }

        val selected = candidates.firstOrNull { (major, _, _) ->
            major * safePps >= TimelineMetrics.MIN_RULER_LABEL_GAP_DP
        } ?: candidates.last()

        return TimelineRulerScale(
            majorIntervalSeconds = selected.first,
            minorIntervalSeconds = selected.first / selected.second.toDouble(),
            labelMode = selected.third
        )
    }

    /** Direct port of desktop `formatTimelineRulerLabel`. */
    fun formatRulerLabel(seconds: Double, frameRate: Int, mode: TimelineRulerLabelMode): String {
        val safeFps = max(1, frameRate)
        if (mode == TimelineRulerLabelMode.TIMECODE) {
            val s = max(0, seconds.roundToInt())
            return String.format(Locale.US, "%02d:%02d", s / 60, s % 60)
        }
        val totalFrames = max(0, (seconds * safeFps).roundToInt())
        val frameInSec = totalFrames % safeFps
        if (frameInSec == 0) {
            val wholeSec = totalFrames / safeFps
            return String.format(Locale.US, "%02d:%02d", wholeSec / 60, wholeSec % 60)
        }
        return "${frameInSec}f"
    }

    /** Shared TrackVisualSpec heights & icons aligned with desktop `trackTypeConfig.ts`. */
    fun trackSpec(track: Track): TrackVisualSpec = when (track.type) {
        TrackType.VIDEO -> TrackVisualSpec("V${track.index + 1}", 56.dp, 50.dp, ClypraIcons.ClipsTab, false)
        TrackType.OVERLAY -> TrackVisualSpec("OV", 40.dp, 36.dp, ClypraIcons.Layers, false)
        TrackType.AUDIO -> TrackVisualSpec("A1", 38.dp, 34.dp, ClypraIcons.AudioTab, true)
        TrackType.TEXT -> TrackVisualSpec("TX", 32.dp, 28.dp, ClypraIcons.TextTab, false)
        TrackType.CAPTION -> TrackVisualSpec("CC", 32.dp, 28.dp, ClypraIcons.CaptionsTab, false)
    }
}
