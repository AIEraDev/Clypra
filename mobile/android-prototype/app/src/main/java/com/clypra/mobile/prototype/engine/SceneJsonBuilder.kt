package com.clypra.mobile.prototype.engine

import com.clypra.mobile.prototype.model.Clip
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.model.Project
import java.util.Locale
import kotlin.math.abs

/**
 * Canonical FrameRequest v2 serializer aligned with mobile/crates/clypra-engine-api/src/scene.rs.
 * Converts the Kotlin/Compose prototype Project model directly into the Rust engine JSON contract.
 */
object SceneJsonBuilder {
    fun buildFrameRequestJson(
        project: Project,
        timeSec: Double,
        generation: Long
    ): String {
        val frameIndex = (timeSec * project.fps).toInt().coerceAtLeast(0)
        val ticks = (timeSec * 1_000_000.0).toLong().coerceAtLeast(0L)
        val trackOrder = project.tracks.associate { it.id to it.index }

        val activeVisuals = project.clips
            .filter { c ->
                (c.kind == ClipKind.VIDEO || c.kind == ClipKind.IMAGE) &&
                    timeSec >= c.startTimeSec &&
                    (timeSec < c.startTimeSec + c.durationSec ||
                        (project.totalDurationSec > 0 &&
                            abs(timeSec - project.totalDurationSec) < 0.05 &&
                            abs(c.startTimeSec + c.durationSec - project.totalDurationSec) < 0.05))
            }
            .sortedBy { trackOrder[it.trackId] ?: 0 }

        val layersJson = buildString {
            append("[")
            activeVisuals.forEachIndexed { idx, clip ->
                if (idx > 0) append(",")
                append(serializeVideoLayer(clip, project, timeSec, trackOrder[clip.trackId] ?: 0))
            }
            append("]")
        }

        return """{
            "contractVersion":2,
            "requestId":"kt-$generation",
            "frameTime":{"frameIndex":$frameIndex,"ticks":$ticks,"timescale":1000000},
            "project":{
                "schemaVersion":1,
                "projectRevision":"${project.id}",
                "frameRate":${project.fps},
                "canvasWidth":${project.width},
                "canvasHeight":${project.height},
                "clearColor":[0.003,0.004,0.006,1.0],
                "videoLayers":$layersJson
            },
            "outputWidth":${project.width},
            "outputHeight":${project.height},
            "quality":"full",
            "colorPolicy":{
                "version":1,
                "workingSpace":"linear-rec709",
                "outputFormat":"rgba8Srgb",
                "toneMapHdrToSdr":true,
                "displayProfile":"srgb-reference"
            },
            "renderGraphVersion":1,
            "generation":$generation
        }""".trimIndent()
    }

    private fun serializeVideoLayer(clip: Clip, project: Project, timeSec: Double, zIndex: Int): String {
        val localSec = if (clip.kind == ClipKind.IMAGE) 0.0 else (timeSec - clip.startTimeSec + clip.trimStartSec).coerceAtLeast(0.0)
        val clipTicks = (localSec * 1_000_000.0).toLong()
        val clipFrame = (localSec * project.fps).toInt()
        val w = project.width * clip.scale
        val h = project.height * clip.scale
        val x = project.width * (0.5f + clip.offsetX) - w * 0.5f
        val y = project.height * (0.5f + clip.offsetY) - h * 0.5f
        val safePath = (clip.mediaAssetId ?: clip.name).replace("\\", "\\\\").replace("\"", "\\\"")
        return String.format(
            Locale.US,
            """{"layerId":"%s","assetId":"%s","videoPath":"%s","sourceTime":{"frameIndex":%d,"ticks":%d,"timescale":1000000},"x":%.2f,"y":%.2f,"width":%.2f,"height":%.2f,"rotation":%.2f,"opacity":%.3f,"zIndex":%d,"blendMode":"%s","fitMode":"%s"}""",
            clip.id, clip.id, safePath, clipFrame, clipTicks, x, y, w, h, clip.rotationDeg, clip.opacity, zIndex, clip.blendMode.lowercase(Locale.US), clip.fitMode.lowercase(Locale.US)
        )
    }
}
