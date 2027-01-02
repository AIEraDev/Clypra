package com.clypra.mobile.prototype.engine

import com.clypra.mobile.prototype.model.CatalogKind
import com.clypra.mobile.prototype.model.CatalogRepository
import com.clypra.mobile.prototype.model.Clip
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.model.Project
import com.clypra.mobile.prototype.ui.editor.LiveElementTransform
import com.clypra.mobile.prototype.ui.editor.TimelineRules
import java.util.Locale
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * Canonical FrameRequest v2 serializer aligned with mobile/crates/clypra-engine-api/src/scene.rs.
 * Converts the Kotlin/Compose prototype Project model directly into the Rust engine JSON contract.
 */
object SceneJsonBuilder {
    fun buildFrameRequestJson(
        project: Project,
        timeSec: Double,
        generation: Long,
        catalogRepo: CatalogRepository? = null,
        bypassGrades: Boolean = false,
        useProxy: Boolean = false,
        previewQuality: String = "Full",
        liveTransforms: Map<String, LiveElementTransform> = emptyMap()
    ): String {
        val frameIndex = (timeSec * project.fps).toInt().coerceAtLeast(0)
        val ticks = (timeSec * 1_000_000.0).toLong().coerceAtLeast(0L)
        val trackOrder = TimelineRules.layerZIndexMap(project.tracks)
        val outSpec = TimelineRules.previewOutputSize(project.width, project.height, previewQuality)

        val hiddenTracks = project.tracks.filter { it.hidden }.map { it.id }.toSet()
        val activeVisuals = project.clips
            .filter { c ->
                c.trackId !in hiddenTracks &&
                (c.kind == ClipKind.VIDEO || c.kind == ClipKind.IMAGE) &&
                    timeSec >= c.startTimeSec &&
                    (timeSec < c.startTimeSec + c.durationSec ||
                        (project.totalDurationSec > 0 &&
                            abs(timeSec - project.totalDurationSec) < 0.05 &&
                            abs(c.startTimeSec + c.durationSec - project.totalDurationSec) < 0.05))
            }
            .sortedBy { trackOrder[it.trackId] ?: 0 }

        val activeTransition = findActiveTransition(project, timeSec, catalogRepo)
        val effectiveVisuals = if (activeTransition != null) {
            val ids = setOf(activeTransition.outgoingClip.id, activeTransition.incomingClip.id)
            (activeVisuals + listOf(activeTransition.outgoingClip, activeTransition.incomingClip))
                .distinctBy { it.id }
                .sortedBy { trackOrder[it.trackId] ?: 0 }
        } else activeVisuals

        val layersJson = buildString {
            append("[")
            var emitted = 0
            effectiveVisuals.forEach { clip ->
                val serialized = serializeVideoLayer(clip, project, timeSec, trackOrder[clip.trackId] ?: 0, catalogRepo, bypassGrades, useProxy, liveTransforms[clip.id])
                if (serialized != null) {
                    if (emitted > 0) append(",")
                    append(serialized)
                    emitted++
                }
            }
            append("]")
        }

        val transitionJson = if (activeTransition != null) {
            String.format(
                Locale.US,
                ""","transition":{"outgoingLayer":"%s","incomingLayer":"%s","transitionType":"%s","progress":%.4f,"feather":0.08,"intensity":1.0}""",
                activeTransition.outgoingClip.id,
                activeTransition.incomingClip.id,
                activeTransition.transitionKey.replace("\\", "\\\\").replace("\"", "\\\""),
                activeTransition.progress
            )
        } else ""

        val prewarmJson = if (activeTransition == null) {
            val upcoming = findUpcomingTransitionClip(project, timeSec, catalogRepo)
            if (upcoming != null && upcoming.kind == ClipKind.VIDEO) {
                val rawPath = upcoming.mediaAssetId ?: ""
                val path = ProxyManager.resolvePlaybackPath(rawPath, useProxy)
                if (path.startsWith("/")) {
                    val safe = path.replace("\\", "\\\\").replace("\"", "\\\"")
                    val targetUs = (upcoming.trimStartSec.coerceAtLeast(0.0) * 1_000_000.0).toLong()
                    ""","prewarmLayer":{"layerId":"${upcoming.id}","videoPath":"$safe","targetUs":$targetUs}"""
                } else ""
            } else ""
        } else ""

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
                "videoLayers":$layersJson$transitionJson
            },
            "outputWidth":${outSpec.width},
            "outputHeight":${outSpec.height},
            "quality":"${outSpec.tier}",
            "colorPolicy":{
                "version":1,
                "workingSpace":"linear-rec709",
                "outputFormat":"rgba8Srgb",
                "toneMapHdrToSdr":true,
                "displayProfile":"srgb-reference"
            },
            "renderGraphVersion":1,
            "generation":$generation$prewarmJson
        }""".trimIndent()
    }

    fun hasRenderableVisual(project: Project, timeSec: Double): Boolean {
        val hiddenTracks = project.tracks.filter { it.hidden }.map { it.id }.toSet()
        return project.clips.any { c ->
            val active = c.trackId !in hiddenTracks &&
                (c.kind == ClipKind.VIDEO || c.kind == ClipKind.IMAGE) &&
                timeSec >= c.startTimeSec &&
                (timeSec < c.startTimeSec + c.durationSec ||
                    (project.totalDurationSec > 0 &&
                        abs(timeSec - project.totalDurationSec) < 0.05 &&
                        abs(c.startTimeSec + c.durationSec - project.totalDurationSec) < 0.05))
            if (!active) return@any false
            val rawPath = c.mediaAssetId ?: return@any false
            if (!rawPath.startsWith("/")) return@any false
            if (c.kind == ClipKind.IMAGE && ImageRgbaCache.isSupportedImagePath(rawPath)) {
                ImageRgbaCache.getCached(rawPath) != null
            } else {
                true
            }
        }
    }

    private fun serializeVideoLayer(
        clip: Clip,
        project: Project,
        timeSec: Double,
        zIndex: Int,
        catalogRepo: CatalogRepository?,
        bypassGrades: Boolean,
        useProxy: Boolean,
        liveTransform: LiveElementTransform? = null
    ): String? {
        val clipLocalSec = (timeSec - clip.startTimeSec).coerceAtLeast(0.0)
        val effSpeed = clip.speed.toDouble().coerceAtLeast(0.1)
        val localSec = if (clip.kind == ClipKind.IMAGE) 0.0 else (clipLocalSec * effSpeed + clip.trimStartSec).coerceAtLeast(0.0)
        val clipTicks = (localSec * 1_000_000.0).toLong()
        val clipFrame = (localSec * project.fps).toInt()
        val kf = TimelineRules.evaluateClipTransform(clip, clipLocalSec)
        val effScale = liveTransform?.scale ?: kf.scale
        val effOffsetX = liveTransform?.offsetX ?: kf.offsetX
        val effOffsetY = liveTransform?.offsetY ?: kf.offsetY
        val effRotation = liveTransform?.rotationDeg ?: kf.rotationDeg
        val rawPath = clip.mediaAssetId ?: clip.name
        val playbackPath: String
        val x: Float
        val y: Float
        val w: Float
        val h: Float

        if (clip.kind == ClipKind.IMAGE && ImageRgbaCache.isSupportedImagePath(rawPath)) {
            val cached = ImageRgbaCache.getCached(rawPath) ?: return null
            playbackPath = cached.rgbaPath
            val rect = ImageRgbaCache.resolveConformRect(
                fitMode = clip.fitMode,
                srcWidth = cached.width.toFloat(),
                srcHeight = cached.height.toFloat(),
                canvasWidth = project.width.toFloat(),
                canvasHeight = project.height.toFloat(),
                userScale = effScale,
                offsetXNorm = effOffsetX,
                offsetYNorm = effOffsetY
            )
            x = rect[0]
            y = rect[1]
            w = rect[2]
            h = rect[3]
        } else {
            w = project.width * effScale
            h = project.height * effScale
            x = project.width * (0.5f + effOffsetX) - w * 0.5f
            y = project.height * (0.5f + effOffsetY) - h * 0.5f
            playbackPath = if (clip.kind == ClipKind.VIDEO) ProxyManager.resolvePlaybackPath(rawPath, useProxy) else rawPath
        }
        val safePath = playbackPath.replace("\\", "\\\\").replace("\"", "\\\"")
        val colorJson = if (bypassGrades) {
            """{"exposure":0,"contrast":1,"saturation":1,"temperature":0,"tint":0,"brightness":0,"sepia":0,"grayscale":0,"hueRotate":0,"vignette":0,"grainIntensity":0,"blurStrength":0,"blurRadius":0,"glowStrength":0}"""
        } else {
            colorGradeJson(clip, project, timeSec, catalogRepo)
        }
        return String.format(
            Locale.US,
            """{"layerId":"%s","assetId":"%s","videoPath":"%s","sourceTime":{"frameIndex":%d,"ticks":%d,"timescale":1000000},"x":%.2f,"y":%.2f,"width":%.2f,"height":%.2f,"rotation":%.2f,"flipX":%s,"flipY":%s,"opacity":%.3f,"zIndex":%d,"blendMode":"%s","fitMode":"%s","colorGrade":%s}""",
            clip.id, clip.id, safePath, clipFrame, clipTicks, x, y, w, h, effRotation, clip.flipX, clip.flipY, kf.opacity, zIndex, clip.blendMode.lowercase(Locale.US), clip.fitMode.lowercase(Locale.US), colorJson
        )
    }

    private fun colorGradeJson(clip: Clip, project: Project, timeSec: Double, catalogRepo: CatalogRepository?): String {
        var exp = clip.exposure
        var con = clip.contrast
        var sat = clip.saturation
        var temp = clip.temperature
        var tint = clip.tint
        var bright = clip.brightness
        var sepia = 0f
        var gray = 0f
        var vig = clip.vignette
        var grain = clip.grainIntensity
        var grainSize = 0f
        var blurStr = 0f
        var blurRad = 0f
        var glow = 0f
        var hueRotate = 0f
        var pixelateSize = 0f
        var rgbSplitX = 0f
        var rgbSplitY = 0f
        var chromaticAmount = 0f
        var chromaticAngle = 0f
        var chromaticFeather = 0f
        var glitchIntensity = 0f
        var glitchTime = 0f
        var glitchSlices = 0f
        var glitchColorShift = 0f
        val (activeFilterPreset, t) = TimelineRules.effectiveFilter(clip, project.tracks, project.clips, timeSec)

        if (t > 0.001f) {
            val filterParams = catalogRepo?.resolveParams(CatalogKind.FILTER, activeFilterPreset)
            if (filterParams != null) {
                filterParams["exposure"]?.let { exp += it.toFloat() * t }
                filterParams["contrast"]?.let { con *= 1f + (it.toFloat() - 1f) * t }
                filterParams["saturation"]?.let { sat *= 1f + (it.toFloat() - 1f) * t }
                filterParams["temperature"]?.let { temp += it.toFloat() * t }
                filterParams["sepia"]?.let { sepia = max(sepia, it.toFloat() * t) }
                filterParams["grayscale"]?.let { gray = max(gray, it.toFloat() * t) }
                filterParams["hueRotate"]?.let { hueRotate += it.toFloat() * t }
                filterParams["vignette"]?.let { vig = max(vig, it.toFloat() * t) }
            } else {
                when (activeFilterPreset) {
                    "Cinematic" -> { con *= 1f + 0.12f * t; sat *= 1f - 0.12f * t; temp -= 0.08f * t; vig = 0.35f * t }
                    "Warm" -> { temp += 0.28f * t; sat *= 1f + 0.08f * t; sepia = 0.14f * t }
                    "Cool" -> { temp -= 0.28f * t; sat *= 1f - 0.06f * t }
                    "B&W" -> { gray = t; con *= 1f + 0.1f * t }
                }
            }
        }

        val effectParams = catalogRepo?.resolveParams(CatalogKind.VIDEO_EFFECT, clip.effectKind)
        if (effectParams != null) {
            (effectParams["grain_intensity"] ?: effectParams["grainIntensity"])?.let { grain = max(grain, it.toFloat()) }
            (effectParams["grain_size"] ?: effectParams["grainSize"])?.let { grainSize = max(grainSize, it.toFloat()) }
            effectParams["vignette"]?.let { vig = max(vig, it.toFloat()) }
            (effectParams["blur_strength"] ?: effectParams["blurStrength"])?.let { blurStr = max(blurStr, it.toFloat()) }
            (effectParams["blur_radius"] ?: effectParams["blurRadius"])?.let { blurRad = max(blurRad, it.toFloat()) }
            val glowVal = effectParams["glowIntensity"] ?: effectParams["glow_strength"] ?: effectParams["glowStrength"]
            if (glowVal != null) {
                glow = max(glow, glowVal.toFloat())
            } else {
                effectParams["glowAmount"]?.let { glow = max(glow, min(1.0f, it.toFloat() / 60f)) }
            }
            effectParams["leakIntensity"]?.let {
                temp += it.toFloat() * 0.35f
                glow = max(glow, it.toFloat() * 0.45f)
            }
            (effectParams["pixelateSize"] ?: effectParams["pixelate_size"])?.let { raw ->
                val intensity = (effectParams["intensity"]?.toFloat() ?: 1.0f).coerceIn(0f, 1f)
                pixelateSize = max(pixelateSize, if (intensity > 0f) 1f + (raw.toFloat() - 1f) * intensity else 0f)
            }
            (effectParams["rgb_split_x"] ?: effectParams["splitX"] ?: effectParams["split_x"])?.let { rgbSplitX = max(rgbSplitX, it.toFloat()) }
            (effectParams["rgb_split_y"] ?: effectParams["splitY"] ?: effectParams["split_y"])?.let { rgbSplitY = max(rgbSplitY, it.toFloat()) }
            effectParams["amount"]?.let {
                chromaticAmount = max(chromaticAmount, it.toFloat())
                chromaticAngle = effectParams["angleDegrees"]?.toFloat() ?: 0f
                chromaticFeather = (effectParams["edgeFeather"]?.toFloat() ?: 0.75f).coerceIn(0f, 1f)
            }
            (effectParams["glitchIntensity"] ?: effectParams["glitch_intensity"])?.let {
                glitchIntensity = max(glitchIntensity, it.toFloat())
                glitchTime = timeSec.toFloat().coerceAtLeast(0f)
                glitchSlices = (effectParams["sliceCount"] ?: effectParams["slice_count"])?.toFloat() ?: 18f
                glitchColorShift = ((effectParams["colorShift"] ?: effectParams["color_shift"])?.toFloat() ?: 0.4f).coerceIn(0f, 2f)
            }
        } else {
            when (clip.effectKind) {
                "Blur" -> { blurStr = 1.0f; blurRad = 10.0f }
                "Glow" -> { glow = 0.55f }
                "Grain" -> { grain = 0.22f }
                "Pixelate", "fx-pixelate" -> { pixelateSize = 16.0f }
            }
        }

        val fp = activeFilterPreset.trim()
        val isLut = fp.startsWith("builtin:") || fp.lowercase(Locale.US).endsWith(".cube")
        val lutJson = if (isLut) {
            val esc = fp.replace("\\", "\\\\").replace("\"", "\\\"")
            String.format(Locale.US, ""","lutPath":"%s","lutIntensity":%.3f""", esc, t)
        } else ""

        return String.format(
            Locale.US,
            """{"exposure":%.3f,"contrast":%.3f,"saturation":%.3f,"temperature":%.3f,"tint":%.3f,"brightness":%.3f,"sepia":%.3f,"grayscale":%.3f,"hueRotate":%.3f,"vignette":%.3f,"grainIntensity":%.3f,"grainSize":%.3f,"blurStrength":%.3f,"blurRadius":%.3f,"glowStrength":%.3f,"pixelateSize":%.3f,"rgbSplitX":%.3f,"rgbSplitY":%.3f,"chromaticAmount":%.3f,"chromaticAngleDegrees":%.3f,"chromaticEdgeFeather":%.3f,"glitchIntensity":%.3f,"glitchTime":%.3f,"glitchSliceCount":%.3f,"glitchColorShift":%.3f%s}""",
            exp, con, sat, temp, tint, bright, sepia, gray, hueRotate, vig, grain, grainSize, blurStr, blurRad, glow, pixelateSize, rgbSplitX, rgbSplitY, chromaticAmount, chromaticAngle, chromaticFeather, glitchIntensity, glitchTime, glitchSlices, glitchColorShift, lutJson
        )
    }

    private data class ActiveTransitionWindow(
        val outgoingClip: Clip,
        val incomingClip: Clip,
        val transitionKey: String,
        val progress: Float
    )

    private fun findActiveTransition(
        project: Project,
        timeSec: Double,
        catalogRepo: CatalogRepository?
    ): ActiveTransitionWindow? {
        val videoClips = project.clips
            .filter { (it.kind == ClipKind.VIDEO || it.kind == ClipKind.IMAGE) }
            .sortedBy { it.startTimeSec }
        for (i in 0 until videoClips.size - 1) {
            val a = videoClips[i]
            val trRaw = a.transitionAfter?.trim().orEmpty()
            if (trRaw.isEmpty() || trRaw == "None") continue
            val b = videoClips.subList(i + 1, videoClips.size)
                .firstOrNull { it.trackId == a.trackId } ?: continue
            val joinTime = a.startTimeSec + a.durationSec
            if (abs(b.startTimeSec - joinTime) > 0.25) continue
            val item = catalogRepo?.fetch(CatalogKind.TRANSITION, false, includeBuiltIn = false)
                ?.items?.firstOrNull { it.title == trRaw || it.id == trRaw }
            val dur = (a.transitionDurationSec ?: item?.durationSec ?: 0.6).coerceIn(0.15, min(a.durationSec, b.durationSec))
            val half = dur * 0.5
            if (timeSec < joinTime - half || timeSec > joinTime + half) continue
            val linearT = ((timeSec - (joinTime - half)) / dur).toFloat().coerceIn(0f, 1f)
            val easedT = if (item?.easing?.contains("linear", ignoreCase = true) == true) {
                linearT
            } else {
                // smooth easeInOut matching Cross Dissolve (v2)
                linearT * linearT * (3f - 2f * linearT)
            }
            return ActiveTransitionWindow(
                outgoingClip = a,
                incomingClip = b,
                transitionKey = item?.renderer ?: item?.id ?: trRaw,
                progress = easedT
            )
        }
        return null
    }

    private fun findUpcomingTransitionClip(
        project: Project,
        timeSec: Double,
        catalogRepo: CatalogRepository?
    ): Clip? {
        val videoClips = project.clips
            .filter { (it.kind == ClipKind.VIDEO || it.kind == ClipKind.IMAGE) }
            .sortedBy { it.startTimeSec }
        for (i in 0 until videoClips.size - 1) {
            val a = videoClips[i]
            val trRaw = a.transitionAfter?.trim().orEmpty()
            if (trRaw.isEmpty() || trRaw == "None") continue
            val b = videoClips.subList(i + 1, videoClips.size)
                .firstOrNull { it.trackId == a.trackId } ?: continue
            val joinTime = a.startTimeSec + a.durationSec
            if (abs(b.startTimeSec - joinTime) > 0.25) continue
            val item = catalogRepo?.fetch(CatalogKind.TRANSITION, false, includeBuiltIn = false)
                ?.items?.firstOrNull { it.title == trRaw || it.id == trRaw }
            val dur = (a.transitionDurationSec ?: item?.durationSec ?: 0.6).coerceIn(0.15, min(a.durationSec, b.durationSec))
            val half = dur * 0.5
            val trStart = joinTime - half
            if (timeSec >= trStart - 1.2 && timeSec < trStart) {
                return b
            }
        }
        return null
    }
}
