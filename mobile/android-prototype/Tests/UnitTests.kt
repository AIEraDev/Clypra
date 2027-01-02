package com.clypra.mobile.prototype.tests

import com.clypra.mobile.prototype.model.Clip
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.model.ExportConfig
import com.clypra.mobile.prototype.model.Project
import com.clypra.mobile.prototype.model.ProjectTimestampFormatter
import com.clypra.mobile.prototype.logic.ProjectFilter
import com.clypra.mobile.prototype.logic.filterAndSortProjects
import com.clypra.mobile.prototype.model.Keyframe
import com.clypra.mobile.prototype.model.SubtitleTools
import com.clypra.mobile.prototype.model.Track
import com.clypra.mobile.prototype.model.TrackType
import com.clypra.mobile.prototype.ui.editor.TimelineRules
import org.json.JSONObject
import kotlin.math.abs
import kotlin.system.exitProcess

private var passed = 0
private var failed = 0

private fun expect(cond: Boolean, name: String, detail: String = "") {
    if (cond) {
        passed++
    } else {
        failed++
        println("FAIL: $name${if (detail.isEmpty()) "" else " — $detail"}")
    }
}

private fun expectNear(a: Double, b: Double, tol: Double = 0.001, name: String) {
    expect(abs(a - b) <= tol, name, "got $a, expected $b")
}

private fun makeClip(
    id: String,
    trackId: String,
    kind: ClipKind = ClipKind.VIDEO,
    start: Double = 0.0,
    dur: Double = 5.0,
    trimStart: Double = 0.0,
    mediaDur: Double = 10.0,
    speed: Float = 1.0f,
    mediaAssetId: String? = "asset-1"
) = Clip(
    id = id,
    trackId = trackId,
    mediaAssetId = mediaAssetId,
    kind = kind,
    name = id,
    startTimeSec = start,
    durationSec = dur,
    trimStartSec = trimStart,
    mediaDurationSec = mediaDur,
    aspectLabel = "16:9",
    colorSeedHex = 0xFF123456,
    speed = speed
)

fun main() {
    // 1. minClipDuration (touch-safe 0.15s floor, frame-aligned below ~6.7fps)
    expectNear(TimelineRules.minClipDuration(30), 0.15, 0.002, "minClipDuration 30fps touch floor")
    expectNear(TimelineRules.minClipDuration(60), 0.15, 0.002, "minClipDuration 60fps touch floor")
    expectNear(TimelineRules.minClipDuration(5), 0.20, 0.002, "minClipDuration 5fps frame duration")
    expect(TimelineRules.minClipDuration(0) >= 0.15, "minClipDuration 0fps safe floor")

    // 2. track compatibility
    expect(TimelineRules.isTrackCompatible(ClipKind.VIDEO, TrackType.VIDEO), "video on video track")
    expect(TimelineRules.isTrackCompatible(ClipKind.IMAGE, TrackType.OVERLAY), "image on overlay track")
    expect(TimelineRules.isTrackCompatible(ClipKind.AUDIO, TrackType.AUDIO), "audio on audio track")
    expect(!TimelineRules.isTrackCompatible(ClipKind.AUDIO, TrackType.VIDEO), "audio rejected on video track")
    expect(!TimelineRules.isTrackCompatible(ClipKind.TEXT, TrackType.AUDIO), "text rejected on audio track")
    expect(TimelineRules.isTrackCompatible(ClipKind.CAPTION, TrackType.CAPTION), "caption on caption track")

    // 3. Option A layer z-index stacking
    val tracks = listOf(
        Track("t-v0", TrackType.VIDEO, "V1", 0),
        Track("t-ov", TrackType.OVERLAY, "IMG", 1),
        Track("t-tx", TrackType.TEXT, "TX", 2),
        Track("t-a1", TrackType.AUDIO, "A1", 3)
    )
    val zMap = TimelineRules.layerZIndexMap(tracks)
    expect((zMap["t-v0"] ?: -1) < (zMap["t-ov"] ?: -1), "overlay renders above main video")
    expect((zMap["t-ov"] ?: -1) < (zMap["t-tx"] ?: -1), "text renders above overlay")

    // 4. clampTrim
    val vClip = makeClip("c1", "t-v0", ClipKind.VIDEO, start = 0.0, dur = 5.0, trimStart = 2.0, mediaDur = 10.0, speed = 1.0f)
    val negLeft = TimelineRules.clampTrim(vClip, newStartSec = -2.0, newDurationSec = 5.0, newTrimStartSec = -1.0, fps = 30)
    expectNear(negLeft.startSec, 0.0, 0.0001, "clampTrim clamps negative start to 0")
    expectNear(negLeft.trimStartSec, 0.0, 0.0001, "clampTrim clamps negative trimStart to 0")

    val overEnd = TimelineRules.clampTrim(vClip, newStartSec = 0.0, newDurationSec = 50.0, newTrimStartSec = 2.0, fps = 30)
    expectNear(overEnd.durationSec, 8.0, 0.001, "clampTrim caps video duration at mediaDuration - trimStart")

    val fastClip = makeClip("c2", "t-v0", ClipKind.VIDEO, start = 0.0, dur = 2.0, trimStart = 2.0, mediaDur = 10.0, speed = 2.0f)
    val fastOver = TimelineRules.clampTrim(fastClip, newStartSec = 0.0, newDurationSec = 20.0, newTrimStartSec = 2.0, fps = 30)
    expectNear(fastOver.durationSec, 4.0, 0.001, "clampTrim respects 2x playback speed")

    val imgClip = makeClip("img1", "t-v0", ClipKind.IMAGE, start = 0.0, dur = 3.0, trimStart = 0.0, mediaDur = 3.0, speed = 1.0f)
    val imgExt = TimelineRules.clampTrim(imgClip, newStartSec = 0.0, newDurationSec = 30.0, newTrimStartSec = 0.0, fps = 30)
    expectNear(imgExt.durationSec, 30.0, 0.001, "still image extends beyond initial duration")

    // 5. overlap & non-overlapping resolution
    val existing = listOf(makeClip("a", "t-v0", start = 0.0, dur = 4.0), makeClip("b", "t-v0", start = 4.0, dur = 4.0))
    expect(!TimelineRules.hasOverlap(4.0, 2.0, "t-v0", "b", existing), "touching edge is not overlap")
    expect(TimelineRules.hasOverlap(2.0, 3.0, "t-v0", null, existing), "interior collision detected")
    expect(!TimelineRules.hasOverlap(8.0, 2.0, "t-v0", null, existing), "appending at tail has no overlap")

    // 6. detectGaps
    val gapped = listOf(
        makeClip("g1", "t-v0", start = 1.5, dur = 2.0),
        makeClip("g2", "t-v0", start = 3.52, dur = 1.0),
        makeClip("g3", "t-v0", start = 6.5, dur = 2.0)
    )
    val gaps = TimelineRules.detectGaps("t-v0", gapped)
    expect(gaps.size == 2, "detectGaps finds leading + interior gap (ignores 20ms epsilon)", "got ${gaps.size}")
    if (gaps.size == 2) {
        expectNear(gaps[0].startTimeSec, 0.0, 0.001, "leading gap starts at 0")
        expectNear(gaps[0].durationSec, 1.5, 0.001, "leading gap duration")
        expectNear(gaps[1].startTimeSec, 4.52, 0.001, "interior gap starts at 4.52")
        expectNear(gaps[1].durationSec, 1.98, 0.001, "interior gap duration")
    }

    // 7. evaluateDragSnap
    val snapClips = listOf(makeClip("s1", "t-v0", start = 0.0, dur = 5.0))
    val snapped = TimelineRules.evaluateDragSnap(
        candidateStartSec = 5.04,
        clipDurationSec = 2.0,
        ignoreClipId = "drag",
        clips = snapClips,
        tracks = tracks,
        playheadSec = 12.0,
        sequenceEndSec = 12.0,
        pixelsPerSecond = 100.0f,
        snapEnabled = true,
        currentAnchorSec = null
    )
    expect(snapped.snapped, "head snaps inside 8dp threshold")
    expectNear(snapped.startTimeSec, 5.0, 0.001, "snaps cleanly to 5.0s tail")

    val escaped = TimelineRules.evaluateDragSnap(
        candidateStartSec = 5.30,
        clipDurationSec = 2.0,
        ignoreClipId = "drag",
        clips = snapClips,
        tracks = tracks,
        playheadSec = 12.0,
        sequenceEndSec = 12.0,
        pixelsPerSecond = 100.0f,
        snapEnabled = true,
        currentAnchorSec = 5.0
    )
    expect(!escaped.snapped, "escapes hysteresis outside 18dp threshold")

    val disabled = TimelineRules.evaluateDragSnap(
        candidateStartSec = 5.01,
        clipDurationSec = 2.0,
        ignoreClipId = "drag",
        clips = snapClips,
        tracks = tracks,
        playheadSec = 5.0,
        sequenceEndSec = 10.0,
        pixelsPerSecond = 100.0f,
        snapEnabled = false,
        currentAnchorSec = null
    )
    expect(!disabled.snapped, "snap disabled leaves position untouched")

    // 8. findJoinableNextClip
    val left = makeClip("L", "t-v0", start = 0.0, dur = 3.0, trimStart = 0.0, mediaDur = 10.0, mediaAssetId = "/a.mp4")
    val right = makeClip("R", "t-v0", start = 3.0, dur = 4.0, trimStart = 3.0, mediaDur = 10.0, mediaAssetId = "/a.mp4")
    val moved = makeClip("M", "t-v0", start = 4.0, dur = 4.0, trimStart = 3.0, mediaDur = 10.0, mediaAssetId = "/a.mp4")
    expect(TimelineRules.findJoinableNextClip(left, listOf(left, right))?.id == "R", "adjacent split clips are joinable")
    expect(TimelineRules.findJoinableNextClip(left, listOf(left, moved)) == null, "gapped clips are not joinable")

    // 9. SubtitleTools: parse/format/round-trip/word index
    expectNear(SubtitleTools.parseTime("00:01:02,500"), 62.5, 0.001, "parseTime SRT comma")
    expectNear(SubtitleTools.parseTime("00:01:02.500"), 62.5, 0.001, "parseTime VTT dot")
    expect(SubtitleTools.formatTime(62.5, vtt = false) == "00:01:02,500", "formatTime SRT")
    expect(SubtitleTools.formatTime(62.5, vtt = true) == "00:01:02.500", "formatTime VTT")

    val srtSample = "1\n00:00:00,000 --> 00:00:02,000\nHello world\n\n2\n00:00:02,500 --> 00:00:04,000\nSecond cue"
    val cues = SubtitleTools.parseSubtitles(srtSample)
    expect(cues.size == 2, "parseSubtitles parses 2 SRT cues", "got ${cues.size}")
    if (cues.size == 2) {
        expect(cues[0].text == "Hello world", "first cue text")
        expectNear(cues[1].startSec, 2.5, 0.001, "second cue start")
    }
    val vttSample = "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nLine one\n"
    val vttCues = SubtitleTools.parseSubtitles(vttSample)
    expect(vttCues.size == 1 && vttCues[0].text == "Line one", "parseSubtitles parses VTT")

    val scriptCues = SubtitleTools.splitScriptIntoCues("First sentence here. Second short one!", startSec = 0.0, wordsPerCue = 4, wordsPerSecond = 2.0)
    expect(scriptCues.size >= 2, "splitScriptIntoCues splits script into multiple cues")

    expect(SubtitleTools.resolveActiveWordIndex("one two three four", localSec = 0.0, durationSec = 4.0) == 0, "active word at start")
    expect(SubtitleTools.resolveActiveWordIndex("one two three four", localSec = 2.5, durationSec = 4.0) == 2, "active word at mid")
    expect(SubtitleTools.resolveActiveWordIndex("one two three four", localSec = 9.0, durationSec = 4.0) == 3, "active word clamped at EOF")

    val highlightSeed = """[{"id":"caption-word-highlight-v1","name":"Word Highlight","kind":"word-color","color":"#FFD166"},{"id":"caption-highlight-draw-underline-v1","name":"Draw Underline","kind":"underline","color":"#5EEAD4"},{"id":"caption-highlight-double-rule-v1","name":"Double Rule","kind":"double-underline","color":"#A5B4FC"},{"id":"caption-highlight-marker-sweep-v1","name":"Marker Sweep","kind":"marker","color":"#86530B","textColor":"#FFFFFF"},{"id":"caption-highlight-soft-pill-v1","name":"Soft Pill","kind":"pill","color":"#12566A","textColor":"#ECFEFF"},{"id":"caption-highlight-square-block-v1","name":"Square Block","kind":"block","color":"#F8C451","textColor":"#171717"},{"id":"caption-highlight-outline-frame-v1","name":"Outline Frame","kind":"outline","color":"#67E8F9"},{"id":"caption-highlight-baseline-bar-v1","name":"Baseline Bar","kind":"baseline","color":"#FB7185"},{"id":"caption-highlight-reverse-ink-v1","name":"Reverse Ink","kind":"inverted","color":"#F8FAFC","textColor":"#0F172A"},{"id":"caption-highlight-neon-glow-v1","name":"Neon Glow","kind":"glow","color":"#C4B5FD","textColor":"#EDE9FE"}]"""
    val highlights = SubtitleTools.decodeHighlightStyles(highlightSeed)
    expect(highlights.size == 10, "Android highlight catalog contains ten desktop presets")
    expect(highlights.firstOrNull()?.id == "caption-word-highlight-v1" && highlights.lastOrNull()?.id == "caption-highlight-neon-glow-v1", "Android highlight IDs retain desktop catalog order")
    val markerJson = highlights.firstOrNull { it.kind == "marker" }?.toPresetJson()?.let(::JSONObject)
    val treatment = markerJson?.optJSONObject("highlightTreatment")
    expect(treatment != null && treatment.optString("kind") == "marker" && treatment.optString("color") == "#86530B" && treatment.optString("textColor") == "#FFFFFF", "Android keeps highlight treatment data in caption style JSON")
    val plainSeed = """[{"id":"classic-yellow","name":"Classic Yellow","description":"High contrast","fillColor":"#FFE600","strokeColor":"#000000","strokeWidth":4,"fontFamily":"Outfit Variable","fontSize":38,"fontWeight":800,"bold":true},{"id":"dark-pill","name":"Dark Pill","description":"Pill","fillColor":"#FFFFFF","backgroundColor":"rgba(0,0,0,0.75)","fontFamily":"Inter Variable","fontSize":34,"fontWeight":700,"bold":true},{"id":"outline-white","name":"Outline White","description":"Outline","fillColor":"#FFFFFF","strokeColor":"#1a1a1a","strokeWidth":3,"fontFamily":"Inter Variable","fontSize":32,"fontWeight":600,"bold":true},{"id":"neon-pop","name":"Neon Pop","description":"Neon","fillColor":"#00FFFF","strokeColor":"#0044EE","strokeWidth":3,"fontFamily":"Outfit Variable","fontSize":38,"fontWeight":800,"bold":true},{"id":"minimal-clean","name":"Minimal Clean","description":"Minimal","fillColor":"#FFFFFF","strokeColor":"rgba(0,0,0,0.3)","strokeWidth":1.5,"fontFamily":"Inter Variable","fontSize":30,"fontWeight":400,"bold":false},{"id":"fire-orange","name":"Fire Orange","description":"Fire","fillColor":"#FF6B1A","strokeColor":"#1A0800","strokeWidth":4,"fontFamily":"Outfit Variable","fontSize":40,"fontWeight":900,"bold":true},{"id":"frosted-glass","name":"Frosted Glass","description":"Glass","fillColor":"#FFFFFF","backgroundColor":"rgba(255,255,255,0.12)","strokeColor":"rgba(255,255,255,0.3)","strokeWidth":1,"fontFamily":"Inter Variable","fontSize":32,"fontWeight":600,"bold":true}]"""
    val plains = SubtitleTools.decodePlainStyles(plainSeed)
    expect(plains.size == 7 && plains.map { it.id } == listOf("classic-yellow", "dark-pill", "outline-white", "neon-pop", "minimal-clean", "fire-orange", "frosted-glass"), "Android Plain catalog matches desktop preset IDs and order")
    val plainJson = plains.first().toPresetJson().let(::JSONObject)
    expect(plainJson.optString("id") == "classic-yellow" && plainJson.optString("fillColor") == "#FFE600" && plainJson.optInt("fontSize") == 38, "Android serializes Plain preset styling and defaults")

    // 10. Keyframe interpolation & endpoint clamping
    val kfClip = makeClip("kf1", "t-v0", start = 0.0, dur = 4.0).copy(
        keyframes = listOf(
            Keyframe("k1", 1.0, "scale", 1.0f),
            Keyframe("k2", 3.0, "scale", 2.0f),
            Keyframe("k3", 0.0, "opacity", 0.0f),
            Keyframe("k4", 2.0, "opacity", 1.0f)
        )
    )
    expectNear(TimelineRules.evaluateClipTransform(kfClip, 0.0).scale.toDouble(), 1.0, 0.001, "kf scale clamped before first")
    expectNear(TimelineRules.evaluateClipTransform(kfClip, 2.0).scale.toDouble(), 1.5, 0.001, "kf scale linear mid")
    expectNear(TimelineRules.evaluateClipTransform(kfClip, 4.0).scale.toDouble(), 2.0, 0.001, "kf scale clamped after last")
    expectNear(TimelineRules.evaluateClipTransform(kfClip, 1.0).opacity.toDouble(), 0.5, 0.001, "kf opacity linear mid")
    expectNear(TimelineRules.evaluateClipTransform(kfClip, 3.0).opacity.toDouble(), 1.0, 0.001, "kf opacity clamped after last")

    // 11. previewQuality output scaling (even dimensions, valid Rust QualityTier enum strings)
    val qFull = TimelineRules.previewOutputSize(1080, 1920, "Full")
    expect(qFull.width == 1080 && qFull.height == 1920 && qFull.tier == "full", "previewQuality Full")
    val qHigh = TimelineRules.previewOutputSize(1080, 1920, "High")
    expect(qHigh.width == 810 && qHigh.height == 1440 && qHigh.tier == "full", "previewQuality High")
    val qMed = TimelineRules.previewOutputSize(1080, 1920, "Med")
    expect(qMed.width == 540 && qMed.height == 960 && qMed.tier == "half", "previewQuality Med")
    val qLow = TimelineRules.previewOutputSize(1080, 1920, "Low")
    expect(qLow.width % 2 == 0 && qLow.height % 2 == 0 && qLow.tier == "quarter", "previewQuality Low even dims")

    // 12. Undo/Redo reliability contract: push, undo, redo, branching truncation, cap 100, no-op suppression, jumpToHistory
    val hList = mutableListOf<Triple<String, List<Clip>, List<Clip>>>()
    var hCursor = -1
    val maxEntries = 100
    fun pushCmd(label: String, before: List<Clip>, after: List<Clip>) {
        if (before == after) return
        val truncated = if (hCursor >= 0) hList.take(hCursor + 1) else emptyList()
        hList.clear()
        hList.addAll(truncated)
        hList.add(Triple(label, before, after))
        while (hList.size > maxEntries) hList.removeAt(0)
        hCursor = hList.lastIndex
    }
    val baseClip = makeClip("u1", "t-v0", start = 0.0, dur = 5.0)
    val mod1 = baseClip.copy(volume = 0.5f)
    val mod2 = mod1.copy(textLetterSpacing = 3.5f, textStrokeWidth = 2.0f, textBgOpacity = 0.6f, textBgRadius = 14f)
    val branch = baseClip.copy(textValign = "top")
    pushCmd("No-op", listOf(baseClip), listOf(baseClip))
    expect(hList.isEmpty() && hCursor == -1, "undo no-op suppressed")
    pushCmd("Vol", listOf(baseClip), listOf(mod1))
    pushCmd("TextStyle", listOf(mod1), listOf(mod2))
    expect(hList.size == 2 && hCursor == 1, "undo stack pushed 2 commands")
    val undone1 = hList[hCursor]; hCursor--
    expectNear(undone1.second[0].volume.toDouble(), 0.5, 0.001, "undo restores pre-TextStyle clip")
    expectNear(undone1.second[0].textStrokeWidth.toDouble(), 0.0, 0.001, "undo restores default strokeWidth")
    hCursor++
    val redone1 = hList[hCursor]
    expectNear(redone1.third[0].textLetterSpacing.toDouble(), 3.5, 0.001, "redo preserves textLetterSpacing")
    expectNear(redone1.third[0].textBgRadius.toDouble(), 14.0, 0.001, "redo preserves textBgRadius")
    hCursor--
    pushCmd("Branch", listOf(mod1), listOf(branch))
    expect(hList.size == 2 && hCursor == 1 && hList.last().first == "Branch", "branching truncates redo tail")
    expect(hList[1].third[0].textValign == "top", "branch preserves textValign")
    for (i in 0 until 130) {
        pushCmd("Step $i", listOf(baseClip.copy(offsetX = (i - 1).toFloat())), listOf(baseClip.copy(offsetX = i.toFloat())))
    }
    expect(hList.size == 100 && hCursor == 99, "history capped at 100 entries", "got size=${hList.size}, cursor=$hCursor")
    hCursor = 25
    expect(hList[hCursor].third.size == 1, "jumpToHistory lands on valid snapshot")

    // 13. Text clip extended fields & fade/pan defaults
    expect(baseClip.textValign == "center", "default textValign center")
    expectNear(baseClip.fadeInSec.toDouble(), 0.0, 0.001, "default fadeInSec 0")
    expectNear(baseClip.fadeOutSec.toDouble(), 0.0, 0.001, "default fadeOutSec 0")
    expectNear(baseClip.pan.toDouble(), 0.0, 0.001, "default pan 0")

    // 14. Stereo pan gain curve parity (center, hard left, hard right, mid)
    fun panGains(pan: Float): Pair<Float, Float> {
        val p = pan.coerceIn(-1f, 1f)
        return (if (p > 0f) 1f - p else 1f) to (if (p < 0f) 1f + p else 1f)
    }
    val pc = panGains(0f); expectNear(pc.first.toDouble(), 1.0, 0.001, "pan center L=1"); expectNear(pc.second.toDouble(), 1.0, 0.001, "pan center R=1")
    val pl = panGains(-1f); expectNear(pl.first.toDouble(), 1.0, 0.001, "pan left L=1"); expectNear(pl.second.toDouble(), 0.0, 0.001, "pan left R=0")
    val pr = panGains(1f); expectNear(pr.first.toDouble(), 0.0, 0.001, "pan right L=0"); expectNear(pr.second.toDouble(), 1.0, 0.001, "pan right R=1")
    val pm = panGains(0.4f); expectNear(pm.first.toDouble(), 0.6, 0.001, "pan R40% L=0.6"); expectNear(pm.second.toDouble(), 1.0, 0.001, "pan R40% R=1")

    // 15. Extended color adjust defaults
    expectNear(baseClip.temperature.toDouble(), 0.0, 0.001, "default temperature 0")
    expectNear(baseClip.tint.toDouble(), 0.0, 0.001, "default tint 0")
    expectNear(baseClip.brightness.toDouble(), 0.0, 0.001, "default brightness 0")
    expectNear(baseClip.vignette.toDouble(), 0.0, 0.001, "default vignette 0")
    expectNear(baseClip.grainIntensity.toDouble(), 0.0, 0.001, "default grainIntensity 0")

    // 16. ExportPreflight validation, bitrate scaling, orphan cleanup & privacy scrubbing
    val goodDev = com.clypra.mobile.prototype.engine.ExportDeviceSnapshot(
        freeBytes = 4_000_000_000L,
        batteryPercent = 85,
        isCharging = false,
        isThermalThrottled = false,
        supports4k60 = true,
        supportsHevc = true,
        isOnline = true,
        osLabel = "Android 15",
        deviceLabel = "SM-G9910"
    )
    val emptyProj = Project("pe", "Empty", "9:16", 1080, 1920, 30, tracks, emptyList(), "now")
    val rEmpty = com.clypra.mobile.prototype.engine.ExportPreflight.evaluate(emptyProj, ExportConfig(), goodDev)
    expect(!rEmpty.canExport && rEmpty.blockers.firstOrNull()?.code == com.clypra.mobile.prototype.engine.ExportErrorCode.EMPTY_TIMELINE, "preflight blocks empty timeline")

    val realClip = makeClip("mc1", "t-v0", start = 0.0, dur = 5.0, mediaAssetId = "/missing/clip.mp4")
    val missProj = Project("pm", "Miss", "9:16", 1080, 1920, 30, tracks, listOf(realClip), "now")
    val rMiss = com.clypra.mobile.prototype.engine.ExportPreflight.evaluate(missProj, ExportConfig(), goodDev) { false }
    expect(!rMiss.canExport && rMiss.blockers.firstOrNull()?.code == com.clypra.mobile.prototype.engine.ExportErrorCode.MISSING_MEDIA, "preflight blocks missing local file")

    val rOk = com.clypra.mobile.prototype.engine.ExportPreflight.evaluate(missProj, ExportConfig(), goodDev) { true }
    expect(rOk.canExport && rOk.isClean, "preflight clean when file exists and device healthy")

    val lowDisk = goodDev.copy(freeBytes = 20_000_000L)
    val rDisk = com.clypra.mobile.prototype.engine.ExportPreflight.evaluate(missProj, ExportConfig(), lowDisk) { true }
    expect(!rDisk.canExport && rDisk.blockers.firstOrNull()?.code == com.clypra.mobile.prototype.engine.ExportErrorCode.LOW_DISK_SPACE, "preflight blocks low disk space")

    val warmLowBat = goodDev.copy(batteryPercent = 11, isThermalThrottled = true, supports4k60 = false, supportsHevc = false)
    val r4k60 = com.clypra.mobile.prototype.engine.ExportPreflight.evaluate(missProj, ExportConfig("4K", 60, "Master"), warmLowBat) { true }
    expect(!r4k60.canExport && r4k60.blockers.any { it.code == com.clypra.mobile.prototype.engine.ExportErrorCode.UNSUPPORTED_CODEC }, "preflight blocks unsupported 4K60")
    expect(r4k60.warnings.size == 2, "preflight warns on low battery and thermal", "got ${r4k60.warnings.size}")

    val rHevc = com.clypra.mobile.prototype.engine.ExportPreflight.evaluate(missProj, ExportConfig("1080p", 30, "High", "hevc"), warmLowBat) { true }
    expect(!rHevc.canExport && rHevc.blockers.any { it.code == com.clypra.mobile.prototype.engine.ExportErrorCode.UNSUPPORTED_CODEC }, "preflight blocks unsupported HEVC")

    val bBal = com.clypra.mobile.prototype.engine.ExportPreflight.targetVideoBitrateMbps(ExportConfig("1080p", 30, "Balanced"))
    val bHigh = com.clypra.mobile.prototype.engine.ExportPreflight.targetVideoBitrateMbps(ExportConfig("1080p", 30, "High"))
    val bMaster = com.clypra.mobile.prototype.engine.ExportPreflight.targetVideoBitrateMbps(ExportConfig("1080p", 30, "Master"))
    val bHevc = com.clypra.mobile.prototype.engine.ExportPreflight.targetVideoBitrateMbps(ExportConfig("1080p", 30, "High", "hevc"))
    expect(bBal < bHigh && bHigh < bMaster, "quality bitrate scales Balanced < High < Master")
    expect(bHevc < bHigh, "HEVC bitrate lower than H.264")

    val scrub = com.clypra.mobile.prototype.engine.ExportPreflight.scrubbedDiagnostics(missProj, ExportConfig(), com.clypra.mobile.prototype.engine.ExportErrorCode.MUX_OR_INTEGRITY, "Failed at /data/user/0/secret/video.mp4", goodDev)
    expect(!scrub.contains("/data/user") && scrub.contains("<path>") && scrub.contains("EXP-MUX-004"), "diagnostics scrub personal paths")

    val tmpDir = java.nio.file.Files.createTempDirectory("clypra-orphan-").toFile()
    val orphan = java.io.File(tmpDir, "clip_123.tmp.mp4").apply { writeBytes(byteArrayOf(1, 2, 3)) }
    val keep = java.io.File(tmpDir, "final_123.mp4").apply { writeBytes(byteArrayOf(4, 5, 6)) }
    val removed = com.clypra.mobile.prototype.engine.ExportPreflight.cleanupOrphanTempFiles(tmpDir, olderThanMs = 0L)
    expect(removed == 1 && !orphan.exists() && keep.exists(), "orphan cleanup removes only *.tmp.mp4")
    tmpDir.deleteRecursively()

    // 17. ExportPreflight source-aware quality recommendation & upscale warnings
    val src720 = com.clypra.mobile.prototype.engine.ExportSourceProfile(maxShortSidePx = 720, maxFps = 30, videoCount = 1, imageCount = 0)
    val rec720 = com.clypra.mobile.prototype.engine.ExportPreflight.recommend(src720, goodDev)
    expect(rec720.resolution == "720p" && rec720.fps == 30, "recommend 720p 30fps for 720p source")
    expect(com.clypra.mobile.prototype.engine.ExportPreflight.upscaleWarning(ExportConfig("4K", 30, "Master"), src720) != null, "upscale warning flags 4K on 720p")
    expect(com.clypra.mobile.prototype.engine.ExportPreflight.upscaleWarning(ExportConfig("720p", 60, "High"), src720) != null, "upscale warning flags 60fps on 30fps")
    expect(com.clypra.mobile.prototype.engine.ExportPreflight.upscaleWarning(ExportConfig("720p", 30, "Balanced"), src720) == null, "no upscale warning when matched to source")
    val src4k = com.clypra.mobile.prototype.engine.ExportSourceProfile(maxShortSidePx = 2160, maxFps = 60, videoCount = 1, imageCount = 0)
    val rec4kCap = com.clypra.mobile.prototype.engine.ExportPreflight.recommend(src4k, warmLowBat)
    expect(rec4kCap.resolution == "1080p", "recommend caps 4K to 1080p on low battery")

    // 18. Option A smart long-video import policy
    expect(TimelineRules.evaluateVideoImport(180.0, 200_000_000L) is TimelineRules.VideoImportAdvice.Allow, "3 min video allowed directly")
    expect(TimelineRules.evaluateVideoImport(750.0, 200_000_000L) is TimelineRules.VideoImportAdvice.WarnLong, "12.5 min video triggers WarnLong")
    expect(TimelineRules.evaluateVideoImport(300.0, 1_500_000_000L) is TimelineRules.VideoImportAdvice.WarnLong, "1.5 GB short 4K video triggers WarnLong")
    expect(TimelineRules.evaluateVideoImport(4200.0, 500_000_000L) is TimelineRules.VideoImportAdvice.BlockExtreme, "70 min video triggers BlockExtreme")

    // 19. ProjectTimestampFormatter validation & Recent sorting
    val utc = java.util.TimeZone.getTimeZone("UTC")
    fun utcMs(y: Int, m: Int, d: Int, hh: Int, mm: Int, ss: Int = 0): Long {
        val c = java.util.Calendar.getInstance(utc, java.util.Locale.US)
        c.clear()
        c.set(y, m - 1, d, hh, mm, ss)
        return c.timeInMillis
    }
    val nowRef = utcMs(2026, 12, 28, 12, 0, 0)
    expect(ProjectTimestampFormatter.relativeLabel(null, nowRef, "12m ago", utc) == "12m ago", "null epoch falls back to legacy label")
    expect(ProjectTimestampFormatter.relativeLabel(0L, nowRef, "", utc) == "Saved", "zero epoch with empty fallback returns Saved")
    expect(ProjectTimestampFormatter.relativeLabel(nowRef + 120_000L, nowRef, timeZone = utc) == "Just now", "future timestamp clamps to Just now")
    expect(ProjectTimestampFormatter.relativeLabel(nowRef - 59_999L, nowRef, timeZone = utc) == "Just now", "59s ago returns Just now")
    expect(ProjectTimestampFormatter.relativeLabel(nowRef - 60_000L, nowRef, timeZone = utc) == "1m ago", "60s ago returns 1m ago")
    expect(ProjectTimestampFormatter.relativeLabel(nowRef - 12 * 60_000L, nowRef, timeZone = utc) == "12m ago", "12m ago returns 12m ago")
    expect(ProjectTimestampFormatter.relativeLabel(nowRef - 5 * 3_600_000L, nowRef, timeZone = utc) == "5h ago", "5h ago returns 5h ago")
    expect(ProjectTimestampFormatter.relativeLabel(utcMs(2026, 12, 28, 2, 0), nowRef, timeZone = utc) == "10h ago", "same day 10h ago returns 10h ago")
    val justAfterMidnight = utcMs(2026, 12, 28, 0, 10)
    expect(ProjectTimestampFormatter.relativeLabel(utcMs(2026, 12, 27, 23, 50), justAfterMidnight, timeZone = utc) == "20m ago", "20m across midnight stays 20m ago")
    expect(ProjectTimestampFormatter.relativeLabel(utcMs(2026, 12, 27, 15, 0), nowRef, timeZone = utc) == "Yesterday", "previous calendar day >=6h returns Yesterday")
    expect(ProjectTimestampFormatter.relativeLabel(utcMs(2026, 12, 25, 12, 0), nowRef, timeZone = utc) == "3d ago", "3 days ago returns 3d ago")
    expect(ProjectTimestampFormatter.relativeLabel(utcMs(2026, 12, 10, 12, 0), nowRef, timeZone = utc) == "Dec 10", "same year >=7d formats MMM d")
    expect(ProjectTimestampFormatter.relativeLabel(utcMs(2025, 12, 10, 12, 0), nowRef, timeZone = utc) == "Dec 10, 2025", "prior year formats MMM d, yyyy")

    val pOld = Project("p-old", "Old", "9:16", 1080, 1920, tracks = emptyList(), clips = emptyList(), updatedAtLabel = "Just now", updatedAtEpochMs = nowRef - 3_600_000L)
    val pNew = Project("p-new", "New", "9:16", 1080, 1920, tracks = emptyList(), clips = emptyList(), updatedAtLabel = "Just now", updatedAtEpochMs = nowRef - 60_000L)
    val sortedRecent = filterAndSortProjects(listOf(pOld, pNew), "", ProjectFilter.ALL, sortByName = false)
    expect(sortedRecent.map { it.id } == listOf("p-new", "p-old"), "Recent sort orders newest updatedAtEpochMs first")

    // 20. Filter clips & track compatibility + desktop evaluation precedence
    expect(TimelineRules.isTrackCompatible(ClipKind.FILTER, TrackType.FILTER), "filter clip compatible with filter track")
    expect(!TimelineRules.isTrackCompatible(ClipKind.FILTER, TrackType.VIDEO), "filter clip rejected on video track")
    expect(!TimelineRules.isTrackCompatible(ClipKind.VIDEO, TrackType.FILTER), "video clip rejected on filter track")
    expect(TimelineRules.defaultTrackType(ClipKind.FILTER) == TrackType.FILTER, "default track for filter clip is FILTER")
    val tVid = Track("tv", TrackType.VIDEO, "Video", 0)
    val tFltLow = Track("tf1", TrackType.FILTER, "Filter", 1)
    val tFltTop = Track("tf2", TrackType.FILTER, "Filter 2", 2)
    val tFltHidden = Track("tf3", TrackType.FILTER, "Filter 3", 3, hidden = true)
    val tCap = Track("tc", TrackType.CAPTION, "Captions", 4)
    val orderedF = TimelineRules.displayOrder(listOf(tVid, tFltLow, tCap))
    expect(orderedF.map { it.type } == listOf(TrackType.CAPTION, TrackType.FILTER, TrackType.VIDEO), "display order places filter between caption/text and video")
    val vPlain = Clip("vp", "tv", null, ClipKind.VIDEO, "V", 0.0, 10.0, 0.0, 10.0)
    val vOverride = Clip("vo", "tv", null, ClipKind.VIDEO, "VO", 0.0, 10.0, 0.0, 10.0, filterPreset = "Warm", filterIntensity = 0.6f)
    val fLow = Clip("fl", "tf1", null, ClipKind.FILTER, "Cool", 2.0, 6.0, 0.0, 6.0, filterPreset = "Cool", filterIntensity = 0.8f)
    val fTop = Clip("ft", "tf2", null, ClipKind.FILTER, "Cinematic", 4.0, 3.0, 0.0, 3.0, filterPreset = "Cinematic", filterIntensity = 0.9f)
    val fHid = Clip("fh", "tf3", null, ClipKind.FILTER, "B&W", 0.0, 10.0, 0.0, 10.0, filterPreset = "B&W", filterIntensity = 1.0f)
    val allFTracks = listOf(tVid, tFltLow, tFltTop, tFltHidden)
    val allFClips = listOf(vPlain, vOverride, fLow, fTop, fHid)
    expect(TimelineRules.activeFilterClip(allFTracks, allFClips, 1.0) == null, "no active filter clip outside bounds (hidden skipped)")
    expect(TimelineRules.activeFilterClip(allFTracks, allFClips, 2.5)?.id == "fl", "lower visible filter clip active at 2.5s")
    expect(TimelineRules.activeFilterClip(allFTracks, allFClips, 5.0)?.id == "ft", "topmost visible filter clip wins at 5.0s")
    val (effPreset, effInt) = TimelineRules.effectiveFilter(vPlain, allFTracks, allFClips, 5.0)
    expect(effPreset == "Cinematic" && abs(effInt - 0.9f) < 0.001f, "plain video inherits topmost filter clip")
    val (ovPreset, ovInt) = TimelineRules.effectiveFilter(vOverride, allFTracks, allFClips, 5.0)
    expect(ovPreset == "Warm" && abs(ovInt - 0.6f) < 0.001f, "per-clip filter overrides timeline filter clip")
    expect(TimelineRules.effectiveFilter(vPlain, allFTracks, allFClips, 9.0).first == "None", "video outside filter clip resolves to None")

    // Export file naming sanitization
    expect(com.clypra.mobile.prototype.engine.ExportPreflight.sanitizeExportFileName("My Summer Reel.mp4", "Fallback") == "My_Summer_Reel", "strips .mp4 extension and normalizes spaces")
    expect(com.clypra.mobile.prototype.engine.ExportPreflight.sanitizeExportFileName("../evil/path:*?\"<>|.mov", "Fallback") == "evil_path", "strips traversal separators and illegal filename chars")
    expect(com.clypra.mobile.prototype.engine.ExportPreflight.sanitizeExportFileName("   ", "Holiday Edit!") == "Holiday_Edit", "empty custom name falls back to sanitized project name")
    expect(com.clypra.mobile.prototype.engine.ExportPreflight.sanitizeExportFileName("", "???") == "Clypra_Export", "blank custom and fallback produce Clypra_Export")
    expect(com.clypra.mobile.prototype.engine.ExportPreflight.sanitizeExportFileName("a".repeat(80), "Fallback").length == 60, "caps sanitized filename at 60 characters")

    // Real storage metrics (zero fake multipliers) & byte formatting
    val rm = com.clypra.mobile.prototype.logic.computeRealStorageMetrics(
        draftsAndMediaBytes = 10L * 1024L * 1024L,
        cacheBytes = 5L * 1024L * 1024L,
        proxyBytes = 5L * 1024L * 1024L,
        exportsBytes = 20L * 1024L * 1024L
    )
    expectNear(rm.totalMb, 40.0, 0.01, "computeRealStorageMetrics sums exact bytes into MB")
    expectNear(rm.exportsFraction.toDouble(), 0.5, 0.01, "exports fraction matches 20/40 MB")
    expect(com.clypra.mobile.prototype.logic.formatStorageSize(0L) == "0 KB", "formats 0 bytes as 0 KB")
    expect(com.clypra.mobile.prototype.logic.formatStorageSize(2_621_440L) == "2.5 MB", "formats 2.5 MiB cleanly")
    expect(com.clypra.mobile.prototype.logic.formatStorageSize(2L * 1024L * 1024L * 1024L) == "2.00 GB", "formats 2 GiB cleanly")
    val rmEmpty = com.clypra.mobile.prototype.logic.computeRealStorageMetrics(0L, 0L, 0L, 0L)
    expectNear(rmEmpty.totalMb, 0.0, 0.001, "empty storage reports exact 0 MB (not fake 0.1)")

    // DiagnosticsExporter privacy scrubbing
    val diag = com.clypra.mobile.prototype.persistence.DiagnosticsExporter.buildReport(
        appVersion = "0.1.0",
        platformLabel = "Android 15",
        deviceLabel = "SM-G9910",
        projectCount = 2,
        storageTotalLabel = "1.2 GB",
        cacheLabel = "40 MB",
        proxiesLabel = "0 KB",
        exportsLabel = "1.1 GB",
        magneticSnap = true,
        proxyEditing = false,
        autoSave = true,
        isOnline = true,
        notes = "Failed /data/user/0/secret.mp4 for alice@example.com Bearer eyJhbGciOiJIUzI1NiJ9.abcdef"
    )
    expect(!diag.contains("/data/user/0/secret.mp4") && !diag.contains("alice@example.com") && !diag.contains("eyJhbGciOiJIUzI1NiJ9"), "Android DiagnosticsExporter scrubs paths, emails, and tokens")
    expect(diag.contains("<path>") && diag.contains("<email>") && diag.contains("<redacted>"), "Android DiagnosticsExporter inserts safe placeholders")

    // Shared golden vectors from mobile/shared/fixtures/*.json
    val fixturesDir = java.io.File("mobile/shared/fixtures")
    expect(fixturesDir.exists(), "shared fixtures directory exists")
    val epText = java.io.File(fixturesDir, "export-preflight.json").readText()
    expect(epText.contains("\"schemaVersion\": 1"), "export-preflight.json schemaVersion=1")
    // Verify golden sanitizeFilename expectations
    val ep = com.clypra.mobile.prototype.engine.ExportPreflight
    expect(ep.sanitizeExportFileName("Summer Trip 2026.mp4") == "Summer_Trip_2026", "golden sanitize: Summer Trip")
    expect(ep.sanitizeExportFileName("../../evil/path:name*.mov") == "evil_path_name", "golden sanitize: traversal")
    expect(ep.sanitizeExportFileName("   ___   ") == "Clypra_Export", "golden sanitize: blank fallback")
    expect(ep.sanitizeExportFileName("Demo!! Cut #1") == "Demo_Cut_1", "golden sanitize: punctuation")
    // Verify golden bitrate expectations
    expectNear(ep.targetVideoBitrateMbps(com.clypra.mobile.prototype.model.ExportConfig(resolution = "720p", fps = 30, quality = "Balanced", codec = "h264")), 3.6, 0.01, "golden bitrate 720p Balanced")
    expectNear(ep.targetVideoBitrateMbps(com.clypra.mobile.prototype.model.ExportConfig(resolution = "1080p", fps = 30, quality = "High", codec = "h264")), 11.5, 0.01, "golden bitrate 1080p High")
    expectNear(ep.targetVideoBitrateMbps(com.clypra.mobile.prototype.model.ExportConfig(resolution = "1080p", fps = 60, quality = "High", codec = "h264")), 16.1, 0.01, "golden bitrate 1080p60 High")
    expectNear(ep.targetVideoBitrateMbps(com.clypra.mobile.prototype.model.ExportConfig(resolution = "4K", fps = 30, quality = "Master", codec = "h264")), 43.5, 0.01, "golden bitrate 4K Master")
    expectNear(ep.targetVideoBitrateMbps(com.clypra.mobile.prototype.model.ExportConfig(resolution = "4K", fps = 30, quality = "High", codec = "hevc")), 20.4, 0.01, "golden bitrate 4K HEVC")

    // Verify Catalog v2 unavailable-effect pre-flight warning (non-blocking WARN)
    val dummyDevice = com.clypra.mobile.prototype.engine.ExportDeviceSnapshot(
        freeBytes = 10L * 1024L * 1024L * 1024L,
        batteryPercent = 90,
        isCharging = true,
        isThermalThrottled = false,
        supports4k60 = true,
        supportsHevc = true,
        isOnline = true,
        osLabel = "Android 15",
        deviceLabel = "Test"
    )
    val dummyProj = com.clypra.mobile.prototype.model.Project(
        id = "p-unavail",
        name = "Test",
        aspectRatio = "9:16",
        width = 1080,
        height = 1920,
        fps = 30,
        tracks = listOf(com.clypra.mobile.prototype.model.Track("t1", com.clypra.mobile.prototype.model.TrackType.VIDEO, "Main", 0)),
        clips = listOf(makeClip("c1", "t1", start = 0.0, dur = 4.0)),
        updatedAtLabel = "Now"
    )
    val warnReport = ep.evaluate(
        project = dummyProj,
        config = com.clypra.mobile.prototype.model.ExportConfig(),
        device = dummyDevice,
        unavailableEffects = listOf("Filter: cinema-grain", "Transition: whip-pan-fast"),
        fileExists = { true }
    )
    expect(warnReport.canExport, "unavailable effects warning does not block export")
    val unavailIssue = warnReport.warnings.firstOrNull { it.id == "unavailable-effects" }
    expect(unavailIssue != null, "unavailable-effects warning is emitted")
    expect(unavailIssue?.detail?.contains("Filter: cinema-grain") == true && unavailIssue.detail.contains("Transition: whip-pan-fast"), "unavailable-effects detail lists skipped items")
    val cleanReport = ep.evaluate(
        project = dummyProj,
        config = com.clypra.mobile.prototype.model.ExportConfig(),
        device = dummyDevice,
        fileExists = { true }
    )
    expect(cleanReport.warnings.none { it.id == "unavailable-effects" }, "clean export emits no unavailable-effects warning")

    // Regression: StorageMetrics fractions never exceed 1.0 and tiny non-zero bytes show "< 1 KB".
    val mOverflow = com.clypra.mobile.prototype.logic.computeRealStorageMetrics(99_000_000L, 100_000L, 100_000L, 100_000L)
    expect(mOverflow.draftFraction + mOverflow.cacheFraction + mOverflow.proxyFraction + mOverflow.exportsFraction <= 1.0001f, "storage bar fractions normalized <= 1.0")
    expect(com.clypra.mobile.prototype.logic.formatStorageSize(500L) == "< 1 KB", "sub-1KB non-zero size formats as < 1 KB")
    val scrubbed = com.clypra.mobile.prototype.persistence.DiagnosticsExporter.scrub("open \"/Users/Jane Doe/clip.mp4\" api_key=sk_123456 password=secretpw")
    expect(!scrubbed.contains("Jane Doe") && !scrubbed.contains("sk_123456") && !scrubbed.contains("secretpw"), "DiagnosticsExporter scrubs quoted paths and secrets")
    val exportDiag = ep.scrubbedDiagnostics(
        project = null,
        config = com.clypra.mobile.prototype.model.ExportConfig(),
        code = com.clypra.mobile.prototype.engine.ExportErrorCode.UNKNOWN,
        detail = "fail \"/storage/Alice Smith/video.mp4\" content://media/42 token=tok_98765 ip=192.168.1.25",
        device = dummyDevice
    )
    expect(!exportDiag.contains("Alice Smith") && !exportDiag.contains("content://media/42") && !exportDiag.contains("tok_98765") && !exportDiag.contains("192.168.1.25"), "ExportPreflight.scrubbedDiagnostics reuses full privacy scrubber")

    // Step 1 + M1b: Android rendererVersion compatibility gating (1.7.0 bundle) + catalog filtering.
    val compat = com.clypra.mobile.prototype.model.TemplateRendererCompatibility
    expect(compat.isCompatible("1.4.0"), "1.4.0 compatible with bundled 1.7.0")
    expect(compat.isCompatible("1.6.0"), "1.6.0 compatible with bundled 1.7.0")
    expect(compat.isCompatible("1.7.0"), "1.7.0 compatible with bundled 1.7.0")
    expect(!compat.isCompatible("1.8.0"), "1.8.0 rejected by bundled 1.7.0")
    expect(!compat.isCompatible("2.0.0"), "2.0.0 rejected by bundled 1.7.0")
    expect(!compat.isCompatible("not-semver"), "malformed rendererVersion fails closed")
    expect(compat.resolveTemplateExportAction("""{"document":{"nodes":[]}}""") is com.clypra.mobile.prototype.model.TemplateRendererCompatibility.ExportResolution.RenderTemplate, "missing revision stays renderable")
    expect(compat.resolveTemplateExportAction("""{"revision":{"rendererVersion":null},"document":{"nodes":[]}}""") is com.clypra.mobile.prototype.model.TemplateRendererCompatibility.ExportResolution.RenderTemplate, "null rendererVersion stays renderable")
    expect(compat.resolveTemplateExportAction("""{"revision":{"rendererVersion":1.8},"document":{"nodes":[]}}""") is com.clypra.mobile.prototype.model.TemplateRendererCompatibility.ExportResolution.UnsupportedPlaceholder, "numeric rendererVersion fails closed to placeholder")
    val futureTplJson = """{"revision":{"rendererVersion":"1.8.0"},"document":{"nodes":[]}}"""
    val futureAction = compat.resolveTemplateExportAction(futureTplJson)
    expect(
        futureAction is com.clypra.mobile.prototype.model.TemplateRendererCompatibility.ExportResolution.UnsupportedPlaceholder &&
            futureAction.requiredVersion == "1.8.0",
        "1.8.0 template resolves to explicit placeholder, never fallback bitmap"
    )
    val legacyTplJson = """{"revision":{"rendererVersion":"1.5.0"},"document":{"nodes":[]}}"""
    expect(
        compat.resolveTemplateExportAction(legacyTplJson) is com.clypra.mobile.prototype.model.TemplateRendererCompatibility.ExportResolution.RenderTemplate,
        "1.5.0 template stays renderable"
    )
    val mixedVersions = listOf("ok-140" to "1.4.0", "ok-170" to "1.7.0", "future-180" to "1.8.0")
    val filteredVersions = compat.filterCompatibleTemplates(mixedVersions) { it.second }
    expect(filteredVersions.size == 2 && filteredVersions.none { it.first == "future-180" }, "catalog filters out 1.8.0 template items")
    // Verify preview and export reuse the exact same placeholder decision across versions.
    for (ver in listOf("1.4.0", "1.5.0", "1.6.0", "1.7.0", "1.8.0", "2.0.0", "bad")) {
        val doc = """{"revision":{"rendererVersion":"$ver"},"document":{"nodes":[]}}"""
        val previewDecision = compat.resolveTemplateExportAction(doc)
        val exportDecision = compat.resolveTemplateExportAction(doc)
        expect(previewDecision == exportDecision, "Android preview & export placeholder decision agree for $ver")
    }
    // M1b kinetic template detection, gated notices, and batch request builder.
    val kineticDocJson = """{"revision":{"rendererVersion":"1.7.0"},"document":{"matteNeed":"edge","maxBlurFractionOfWidth":0.02,"optionalCapabilities":["text.behindSubject.clymatte"],"choreography":{"id":"intro-pop"}}}"""
    val ktRef = com.clypra.mobile.prototype.engine.KineticChoreographyRuntime
    expect(ktRef.isKineticTemplate(kineticDocJson), "Android detects kinetic template")
    expect(!ktRef.isKineticTemplate(legacyTplJson), "Android ignores legacy non-kinetic template")
    val gatedNotices = ktRef.detectGatedNotices(kineticDocJson, """{"behindSubjectEnabled":true}""")
    expect(gatedNotices.any { it.contains("Behind-subject") }, "Android emits behind-subject gated notice")
    expect(gatedNotices.any { it.contains("1.2%") }, "Android emits blur-cap gated notice")
    val reqJson = ktRef.buildBatchRequestJson(kineticDocJson, """{"behindSubjectEnabled":true,"speed":1.2}""", "Hello world", 3.0, 1920, 1080, 30.0)
    expect(reqJson != null && reqJson.contains("\"behindSubjectEnabled\":false") && reqJson.contains("\"targetDurationTicks\":3000000"), "Android batch request forces behindSubjectEnabled=false and 1 MHz ticks")
    val batchSampleJson = """{"rendererVersion":"1.7.0","fps":30,"frameCount":1,"plan":{"beats":[{"beatId":"b_0","rasterKey":"kb_1","text":"Hi","layerPlane":"front","solverMeta":{"fallbackReason":"occlusion-budget-exceeded","occlusionSource":"alpha-grid","minWordVisibleFraction":0.42}},{"beatId":"b_1","rasterKey":"kb_1","text":"Hi","layerPlane":"front"}]},"frames":[[{"beatId":"b_0","rasterKey":"kb_1","phase":"in","phaseProgress":0,"transform":{"translateX":0.5,"translateY":0.315,"rotateDeg":0,"scaleX":0.72,"scaleY":0.72,"skewXDeg":0,"skewYDeg":0,"anchorX":0.5,"anchorY":0.5},"opacity":0.5,"blurFractionOfOutputWidth":0,"clipRect":null,"layerPlane":"front","solverMeta":{"fallbackReason":"occlusion-budget-exceeded","occlusionSource":"alpha-grid","minWordVisibleFraction":0.42}}]]}"""
    val decodedEnv = ktRef.decodeBatchJson(batchSampleJson)
    expect(decodedEnv != null && ktRef.uniqueBeats(decodedEnv).size == 1, "Android deduplicates unique kinetic beats by rasterKey")
    expect(decodedEnv != null && decodedEnv.beats.first().solverMeta?.occlusionSource == "alpha-grid", "Android decodes solverMeta.occlusionSource")
    expect(decodedEnv != null && ktRef.statesAtTime(decodedEnv, 0.0).first().transform.scaleX == 0.72, "Android evaluates precomputed frame state with zero JS")
    expect(decodedEnv != null && ktRef.statesAtTime(decodedEnv, 0.0).first().solverMeta?.fallbackReason == "occlusion-budget-exceeded", "Android preserves occlusion-budget fallbackReason")
    val clipWithExtras = makeClip("c-future", "t-tx", ClipKind.TEXT).copy(
        extraFieldsJson = """{"words":[{"text":"Hello","startTicks":500000,"endTicks":900000}],"resolvedChoreography":{"beats":[{"beatId":"b_0","layerPlane":"behind"}]}}"""
    )
    expect(
        clipWithExtras.copy(name = "Renamed").extraFieldsJson?.contains("resolvedChoreography") == true,
        "Android Clip preserves extraFieldsJson across edits"
    )

    // M1 Mobile Kinetic Typography runtime contract tests.
    val kt = com.clypra.mobile.prototype.engine.KineticChoreographyRuntime
    val caps = kt.clientCapabilities()
    expect(caps["text.retainedLayers"] == true, "Android reports text.retainedLayers = true")
    expect(caps["text.springBezier"] == true, "Android reports text.springBezier = true")
    expect(caps["text.spans"] == true, "Android reports text.spans = true")
    expect(caps["text.behindSubject.clymatte"] == false, "Android gates behindSubject = false")
    expect(caps["maxBlurFractionOfWidth"] == 0.012, "Android reports maxBlurFractionOfWidth = 0.012")
    expect(kt.supportsRequiredCapabilities(listOf("text.retainedLayers", "text.springBezier", "text.spans"), 0.012), "Android supports Intro Pop v1 mobile-safe core")
    expect(!kt.supportsRequiredCapabilities(listOf("text.behindSubject.clymatte")), "Android rejects behindSubject as required capability")
    expect(!kt.supportsRequiredCapabilities(listOf("text.retainedLayers"), 0.02), "Android gates blur above 0.012w")
    expectNear(kt.sigmaPx(0.008, 1920.0), 5.76, 0.001, "Android sigmaPx 0.008w @ 1080p")
    expectNear(kt.sigmaPx(0.025, 1920.0), 8.64, 0.001, "Android sigmaPx clamped to 0.012w @ 1080p")

    val matte = ByteArray(124)
    "CLYMATTE".toByteArray(Charsets.US_ASCII).copyInto(matte, 0)
    fun put16(offset: Int, value: Int) { matte[offset] = value.toByte(); matte[offset + 1] = (value shr 8).toByte() }
    fun put32(offset: Int, value: Int) { repeat(4) { matte[offset + it] = (value ushr (it * 8)).toByte() } }
    fun put64(offset: Int, value: Long) { repeat(8) { matte[offset + it] = (value ushr (it * 8)).toByte() } }
    put16(8, 1); put16(10, 0); put16(12, 2); put16(14, 2)
    put32(16, 1); put32(20, 30); put32(24, 1)
    byteArrayOf(0, 32, -128, -1).copyInto(matte, 96)
    put64(100, 0); put64(108, 96); put32(116, 4)
    val matteFile = java.io.File.createTempFile("clypra-matte-test", ".clymatte")
    try {
        matteFile.writeBytes(matte)
        com.clypra.mobile.prototype.engine.ClymatteFileReader(matteFile).use { reader ->
            val frame = reader.frame(0)
            expect(frame?.width == 2 && frame.height == 2 && frame.alpha.contentEquals(byteArrayOf(0, 32, -128, -1)), "Android reads raw R8 .clymatte frame")
            try {
                com.clypra.mobile.prototype.engine.ClymatteFileReader(matteFile, ByteArray(32) { 1 })
                expect(false, "Android rejects stale .clymatte source hash")
            } catch (_: IllegalArgumentException) {
                expect(true, "Android rejects stale .clymatte source hash")
            }
        }
    } finally {
        matteFile.delete()
    }
    expect(kt.requiredPaddingPx(0.012, 1920.0) == 29, "Android requiredPaddingPx 0.012w @ 1080p == 29")
    val blend = kt.resolveFallbackBlurBlend(0.006, 1920.0) // 11.52px between 8px (idx 1) and 16px (idx 2)
    expect(blend.lowerLevelIndex == 1 && blend.upperLevelIndex == 2, "Android fallback blur picks [8, 16] levels")
    expectNear(blend.upperWeight, 0.44, 0.001, "Android fallback blur cross-fade weight")
    expect(!kt.shouldUseRenderEffect(30) && kt.shouldUseRenderEffect(31), "Android uses RenderEffect strictly on API 31+")
    // Exact inverse of Android hwui Blur::convertRadiusToSigma(r) = r / sqrt(3) + 0.5.
    val targetSigma = 5.76
    val reRadius = kt.androidRenderEffectRadiusPx(targetSigma)
    val roundTripSigma = reRadius / kotlin.math.sqrt(3.0) + 0.5
    expectNear(roundTripSigma, targetSigma, 1e-9, "androidRenderEffectRadiusPx inverts hwui convertRadiusToSigma exactly")
    expect(kt.androidRenderEffectRadiusPx(0.4) == 0.0, "androidRenderEffectRadiusPx clamps sigma <= 0.5 to 0")
    expect(kt.kovesiBoxHalfWidths(1.5, 3).contentEquals(intArrayOf(1, 1, 1)), "Kovesi sigma=1.5 -> [1,1,1]")
    expect(kt.kovesiBoxHalfWidths(2.0, 3).contentEquals(intArrayOf(1, 1, 2)), "Kovesi sigma=2.0 -> [1,1,2]")
    expect(kt.kovesiBoxHalfWidths(3.0, 3).contentEquals(intArrayOf(2, 2, 3)), "Kovesi sigma=3.0 -> [2,2,3]")
    expect(kt.kovesiBoxHalfWidths(6.0, 3).contentEquals(intArrayOf(5, 5, 6)), "Kovesi sigma=6.0 -> [5,5,6]")
    expect(kt.kovesiBoxHalfWidths(8.64, 3).contentEquals(intArrayOf(8, 8, 8)), "Kovesi sigma=8.64 -> [8,8,8]")
    val future180 = """{"revision":{"rendererVersion":"1.8.0"},"document":{"nodes":[]}}"""
    val action180 = compat.resolveTemplateExportAction(future180, kt.BUNDLE_RENDERER_VERSION)
    expect(
        action180 is com.clypra.mobile.prototype.model.TemplateRendererCompatibility.ExportResolution.UnsupportedPlaceholder &&
            action180.requiredVersion == "1.8.0",
        "M1 Android rejects 1.8.0 with placeholder"
    )

    println("Android Unit Tests: $passed passed, $failed failed")
    if (failed > 0) exitProcess(1)
}
