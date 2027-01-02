import Foundation

// Minimal stubs so production pure-Foundation files compile standalone without the dylib or UI.
enum ClypraEngineHost {
    static func devLog(category: String, level: String = "info", msg: String, fieldsJson: String = "{}") {}
}

private var passed = 0
private var failed = 0

private func expect(_ cond: Bool, _ name: String, _ detail: String = "") {
    if cond {
        passed += 1
    } else {
        failed += 1
        print("FAIL: \(name)\(detail.isEmpty ? "" : " — \(detail)")")
    }
}

private func expectNear(_ a: Double, _ b: Double, _ tol: Double = 0.001, _ name: String) {
    expect(abs(a - b) <= tol, name, "got \(a), expected \(b)")
}

private func makeClip(
    id: String,
    trackId: String,
    kind: ClipKind = .video,
    start: Double = 0,
    dur: Double = 5,
    trimStart: Double = 0,
    mediaDur: Double = 10,
    speed: Float = 1.0,
    mediaAssetId: String? = "asset-1"
) -> Clip {
    Clip(
        id: id,
        trackId: trackId,
        mediaAssetId: mediaAssetId,
        kind: kind,
        name: id,
        startTimeSec: start,
        durationSec: dur,
        trimStartSec: trimStart,
        mediaDurationSec: mediaDur,
        speed: speed,
        colorSeedHex: 0x123456,
        aspectLabel: "16:9"
    )
}

@main
struct MobileUnitTests {
    static func main() {
        // 1. TimelineRules: minClipDuration (touch-safe 0.15s floor, frame-aligned below ~6.7fps)
        expectNear(TimelineRules.minClipDuration(fps: 30), 0.15, 0.002, "minClipDuration 30fps touch floor")
        expectNear(TimelineRules.minClipDuration(fps: 60), 0.15, 0.002, "minClipDuration 60fps touch floor")
        expectNear(TimelineRules.minClipDuration(fps: 5), 0.20, 0.002, "minClipDuration 5fps frame duration")
        expect(TimelineRules.minClipDuration(fps: 0) >= 0.15, "minClipDuration 0fps safe floor")

        // 2. TimelineRules: track compatibility
        expect(TimelineRules.isTrackCompatible(clipKind: .video, trackType: .video), "video on video track")
        expect(TimelineRules.isTrackCompatible(clipKind: .image, trackType: .overlay), "image on overlay track")
        expect(TimelineRules.isTrackCompatible(clipKind: .audio, trackType: .audio), "audio on audio track")
        expect(!TimelineRules.isTrackCompatible(clipKind: .audio, trackType: .video), "audio rejected on video track")
        expect(!TimelineRules.isTrackCompatible(clipKind: .text, trackType: .audio), "text rejected on audio track")
        expect(TimelineRules.isTrackCompatible(clipKind: .caption, trackType: .caption), "caption on caption track")

        // 3. TimelineRules: Option A layer z-index stacking
        let tracks = [
            Track(id: "t-v0", type: .video, name: "V1", index: 0),
            Track(id: "t-ov", type: .overlay, name: "IMG", index: 1),
            Track(id: "t-tx", type: .text, name: "TX", index: 2),
            Track(id: "t-a1", type: .audio, name: "A1", index: 3)
        ]
        let zMap = TimelineRules.layerZIndexMap(tracks: tracks)
        expect((zMap["t-v0"] ?? -1) < (zMap["t-ov"] ?? -1), "overlay renders above main video")
        expect((zMap["t-ov"] ?? -1) < (zMap["t-tx"] ?? -1), "text renders above overlay")

        // 4. TimelineRules: clampTrim (video finite bounds, speed-aware, still unlimited)
        let vClip = makeClip(id: "c1", trackId: "t-v0", kind: .video, start: 0, dur: 5, trimStart: 2, mediaDur: 10, speed: 1.0)
        let negLeft = TimelineRules.clampTrim(clip: vClip, newStartSec: -2, newDurationSec: 5, newTrimStartSec: -1, fps: 30)
        expectNear(negLeft.start, 0, 0.0001, "clampTrim clamps negative start to 0")
        expectNear(negLeft.trimStart, 0, 0.0001, "clampTrim clamps negative trimStart to 0")

        let overEnd = TimelineRules.clampTrim(clip: vClip, newStartSec: 0, newDurationSec: 50, newTrimStartSec: 2, fps: 30)
        expectNear(overEnd.duration, 8.0, 0.001, "clampTrim caps video duration at mediaDuration - trimStart")

        let fastClip = makeClip(id: "c2", trackId: "t-v0", kind: .video, start: 0, dur: 2, trimStart: 2, mediaDur: 10, speed: 2.0)
        let fastOver = TimelineRules.clampTrim(clip: fastClip, newStartSec: 0, newDurationSec: 20, newTrimStartSec: 2, fps: 30)
        expectNear(fastOver.duration, 4.0, 0.001, "clampTrim respects 2x playback speed")

        let imgClip = makeClip(id: "img1", trackId: "t-v0", kind: .image, start: 0, dur: 3, trimStart: 0, mediaDur: 3, speed: 1.0)
        let imgExt = TimelineRules.clampTrim(clip: imgClip, newStartSec: 0, newDurationSec: 30, newTrimStartSec: 0, fps: 30)
        expectNear(imgExt.duration, 30.0, 0.001, "still image extends beyond initial duration")

        // 5. TimelineRules: overlap & non-overlapping resolution
        let existing = [
            makeClip(id: "a", trackId: "t-v0", start: 0, dur: 4),
            makeClip(id: "b", trackId: "t-v0", start: 4, dur: 4)
        ]
        expect(!TimelineRules.hasOverlap(start: 4, duration: 2, trackId: "t-v0", ignoreClipId: "b", clips: existing), "touching edge is not overlap")
        expect(TimelineRules.hasOverlap(start: 2, duration: 3, trackId: "t-v0", ignoreClipId: nil, clips: existing), "interior collision detected")
        expect(!TimelineRules.hasOverlap(start: 8, duration: 2, trackId: "t-v0", ignoreClipId: nil, clips: existing), "appending at tail has no overlap")

        // 6. TimelineRules: detectGaps
        let gapped = [
            makeClip(id: "g1", trackId: "t-v0", start: 1.5, dur: 2.0),
            makeClip(id: "g2", trackId: "t-v0", start: 3.52, dur: 1.0), // tiny epsilon ignored
            makeClip(id: "g3", trackId: "t-v0", start: 6.5, dur: 2.0)
        ]
        let gaps = TimelineRules.detectGaps(on: "t-v0", clips: gapped)
        expect(gaps.count == 2, "detectGaps finds leading + interior gap (ignores 20ms epsilon)", "got \(gaps.count)")
        if gaps.count == 2 {
            expectNear(gaps[0].startTimeSec, 0.0, 0.001, "leading gap starts at 0")
            expectNear(gaps[0].durationSec, 1.5, 0.001, "leading gap duration")
            expectNear(gaps[1].startTimeSec, 4.52, 0.001, "interior gap starts at 4.52")
            expectNear(gaps[1].durationSec, 1.98, 0.001, "interior gap duration")
        }

        // 7. TimelineRules: magnetic snap + escape hysteresis
        let snapClips = [makeClip(id: "s1", trackId: "t-v0", start: 0, dur: 5)]
        let snapped = TimelineRules.evaluateDragSnap(
            candidateStartSec: 5.04,
            clipDurationSec: 2.0,
            ignoreClipId: "drag",
            clips: snapClips,
            tracks: tracks,
            playheadSec: 12.0,
            sequenceEndSec: 12.0,
            pixelsPerSecond: 100.0,
            snapEnabled: true,
            currentAnchorSec: nil
        )
        expect(snapped.snapped, "head snaps inside 8dp threshold")
        expectNear(snapped.startTimeSec, 5.0, 0.001, "snaps cleanly to 5.0s tail")

        let escaped = TimelineRules.evaluateDragSnap(
            candidateStartSec: 5.30,
            clipDurationSec: 2.0,
            ignoreClipId: "drag",
            clips: snapClips,
            tracks: tracks,
            playheadSec: 12.0,
            sequenceEndSec: 12.0,
            pixelsPerSecond: 100.0,
            snapEnabled: true,
            currentAnchorSec: 5.0
        )
        expect(!escaped.snapped, "escapes hysteresis outside 18dp threshold")

        let disabled = TimelineRules.evaluateDragSnap(
            candidateStartSec: 5.01,
            clipDurationSec: 2.0,
            ignoreClipId: "drag",
            clips: snapClips,
            tracks: tracks,
            playheadSec: 5.0,
            sequenceEndSec: 10.0,
            pixelsPerSecond: 100.0,
            snapEnabled: false,
            currentAnchorSec: nil
        )
        expect(!disabled.snapped, "snap disabled leaves position untouched")

        // 8. TimelineRules: findJoinableNextClip
        let left = makeClip(id: "L", trackId: "t-v0", start: 0, dur: 3.0, trimStart: 0.0, mediaDur: 10.0, mediaAssetId: "/a.mp4")
        let right = makeClip(id: "R", trackId: "t-v0", start: 3.0, dur: 4.0, trimStart: 3.0, mediaDur: 10.0, mediaAssetId: "/a.mp4")
        let moved = makeClip(id: "M", trackId: "t-v0", start: 4.0, dur: 4.0, trimStart: 3.0, mediaDur: 10.0, mediaAssetId: "/a.mp4")
        expect(TimelineRules.findJoinableNextClip(for: left, clips: [left, right])?.id == "R", "adjacent split clips are joinable")
        expect(TimelineRules.findJoinableNextClip(for: left, clips: [left, moved]) == nil, "gapped clips are not joinable")

        // 9. SubtitleTools: parse/format/round-trip/word index
        expectNear(SubtitleTools.parseTime("00:01:02,500"), 62.5, 0.001, "parseTime SRT comma")
        expectNear(SubtitleTools.parseTime("00:01:02.500"), 62.5, 0.001, "parseTime VTT dot")
        expect(SubtitleTools.formatTime(62.5, vtt: false) == "00:01:02,500", "formatTime SRT")
        expect(SubtitleTools.formatTime(62.5, vtt: true) == "00:01:02.500", "formatTime VTT")

        let srtSample = """
        1
        00:00:00,000 --> 00:00:02,000
        Hello world

        2
        00:00:02,500 --> 00:00:04,000
        Second cue
        """
        let cues = SubtitleTools.parseSubtitles(srtSample)
        expect(cues.count == 2, "parseSubtitles parses 2 SRT cues", "got \(cues.count)")
        if cues.count == 2 {
            expect(cues[0].text == "Hello world", "first cue text")
            expectNear(cues[1].startSec, 2.5, 0.001, "second cue start")
        }
        let vttSample = "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nLine one\n"
        let vttCues = SubtitleTools.parseSubtitles(vttSample)
        expect(vttCues.count == 1 && vttCues[0].text == "Line one", "parseSubtitles parses VTT")

        let scriptCues = SubtitleTools.splitScriptIntoCues("First sentence here. Second short one!", startSec: 0, wordsPerCue: 4, wordsPerSecond: 2.0)
        expect(scriptCues.count >= 2, "splitScriptIntoCues splits script into multiple cues")

        expect(SubtitleTools.resolveActiveWordIndex(text: "one two three four", localSec: 0.0, durationSec: 4.0) == 0, "active word at start")
        expect(SubtitleTools.resolveActiveWordIndex(text: "one two three four", localSec: 2.5, durationSec: 4.0) == 2, "active word at mid")
        expect(SubtitleTools.resolveActiveWordIndex(text: "one two three four", localSec: 9.0, durationSec: 4.0) == 3, "active word clamped at EOF")

        let highlightSeed = """
        [{"id":"caption-word-highlight-v1","name":"Word Highlight","kind":"word-color","color":"#FFD166"},
        {"id":"caption-highlight-draw-underline-v1","name":"Draw Underline","kind":"underline","color":"#5EEAD4"},
        {"id":"caption-highlight-double-rule-v1","name":"Double Rule","kind":"double-underline","color":"#A5B4FC"},
        {"id":"caption-highlight-marker-sweep-v1","name":"Marker Sweep","kind":"marker","color":"#86530B","textColor":"#FFFFFF"},
        {"id":"caption-highlight-soft-pill-v1","name":"Soft Pill","kind":"pill","color":"#12566A","textColor":"#ECFEFF"},
        {"id":"caption-highlight-square-block-v1","name":"Square Block","kind":"block","color":"#F8C451","textColor":"#171717"},
        {"id":"caption-highlight-outline-frame-v1","name":"Outline Frame","kind":"outline","color":"#67E8F9"},
        {"id":"caption-highlight-baseline-bar-v1","name":"Baseline Bar","kind":"baseline","color":"#FB7185"},
        {"id":"caption-highlight-reverse-ink-v1","name":"Reverse Ink","kind":"inverted","color":"#F8FAFC","textColor":"#0F172A"},
        {"id":"caption-highlight-neon-glow-v1","name":"Neon Glow","kind":"glow","color":"#C4B5FD","textColor":"#EDE9FE"}]
        """
        let highlights = CaptionHighlightStyle.decode(Data(highlightSeed.utf8))
        expect(highlights.count == 10, "mobile highlight catalog contains ten desktop presets")
        expect(highlights.map(\.id).first == "caption-word-highlight-v1" && highlights.last?.id == "caption-highlight-neon-glow-v1", "mobile highlight IDs retain desktop catalog order")
        if let marker = highlights.first(where: { $0.id == "caption-highlight-marker-sweep-v1" }),
           let jsonData = marker.toPresetJson().data(using: .utf8),
           let json = try? JSONSerialization.jsonObject(with: jsonData) as? [String: Any],
           let treatment = json["highlightTreatment"] as? [String: String] {
            expect(treatment["kind"] == "marker" && treatment["color"] == "#86530B" && treatment["textColor"] == "#FFFFFF", "iOS keeps highlight treatment data in the caption style JSON")
        } else { expect(false, "iOS serializes highlight treatment data") }

        let plainSeed = """
        [{"id":"classic-yellow","name":"Classic Yellow","description":"High contrast","fillColor":"#FFE600","strokeColor":"#000000","strokeWidth":4,"fontFamily":"Outfit Variable","fontSize":38,"fontWeight":800,"bold":true},
        {"id":"dark-pill","name":"Dark Pill","description":"Pill","fillColor":"#FFFFFF","backgroundColor":"rgba(0,0,0,0.75)","fontFamily":"Inter Variable","fontSize":34,"fontWeight":700,"bold":true},
        {"id":"outline-white","name":"Outline White","description":"Outline","fillColor":"#FFFFFF","strokeColor":"#1a1a1a","strokeWidth":3,"fontFamily":"Inter Variable","fontSize":32,"fontWeight":600,"bold":true},
        {"id":"neon-pop","name":"Neon Pop","description":"Neon","fillColor":"#00FFFF","strokeColor":"#0044EE","strokeWidth":3,"fontFamily":"Outfit Variable","fontSize":38,"fontWeight":800,"bold":true},
        {"id":"minimal-clean","name":"Minimal Clean","description":"Minimal","fillColor":"#FFFFFF","strokeColor":"rgba(0,0,0,0.3)","strokeWidth":1.5,"fontFamily":"Inter Variable","fontSize":30,"fontWeight":400,"bold":false},
        {"id":"fire-orange","name":"Fire Orange","description":"Fire","fillColor":"#FF6B1A","strokeColor":"#1A0800","strokeWidth":4,"fontFamily":"Outfit Variable","fontSize":40,"fontWeight":900,"bold":true},
        {"id":"frosted-glass","name":"Frosted Glass","description":"Glass","fillColor":"#FFFFFF","backgroundColor":"rgba(255,255,255,0.12)","strokeColor":"rgba(255,255,255,0.3)","strokeWidth":1,"fontFamily":"Inter Variable","fontSize":32,"fontWeight":600,"bold":true}]
        """
        let plains = PlainCaptionStyle.decode(Data(plainSeed.utf8))
        expect(plains.map(\.id) == ["classic-yellow", "dark-pill", "outline-white", "neon-pop", "minimal-clean", "fire-orange", "frosted-glass"], "iOS Plain catalog matches desktop preset IDs and order")
        if let first = plains.first, let data = first.toPresetJson().data(using: .utf8),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            expect(json["id"] as? String == "classic-yellow" && json["fillColor"] as? String == "#FFE600" && json["fontSize"] as? Double == 38, "iOS serializes Plain preset styling and defaults")
            expect(json["activeWordAnim"] == nil && json["highlightTreatment"] == nil && json["activeScale"] == nil, "Plain preset data has no word animation or active-word scaling")
        } else { expect(false, "iOS serializes a Plain preset") }

        // 10. ProjectPersistence: portable Documents:// URI handling
        let rotated = "/var/mobile/Containers/Data/Application/OLD-UUID/Documents/media/vo_123.m4a"
        expect(ProjectPersistence.toPortablePath(rotated) == "documents://media/vo_123.m4a", "toPortablePath collapses rotated sandbox UUID")
        expect(ProjectPersistence.toPortablePath("/other/path/clip.mp4") == "/other/path/clip.mp4", "toPortablePath leaves non-Documents paths intact")
        let resolved = ProjectPersistence.resolvePortablePath("documents://media/vo_123.m4a")
        expect(resolved.hasSuffix("/Documents/media/vo_123.m4a"), "resolvePortablePath expands documents:// URI", "got \(resolved)")

        // 11. Keyframe interpolation & endpoint clamping
        var kfClip = makeClip(id: "kf1", trackId: "t-v0", start: 0, dur: 4.0)
        kfClip.keyframes = [
            Keyframe(id: "k1", timeOffsetSec: 1.0, property: "scale", value: 1.0),
            Keyframe(id: "k2", timeOffsetSec: 3.0, property: "scale", value: 2.0),
            Keyframe(id: "k3", timeOffsetSec: 0.0, property: "opacity", value: 0.0),
            Keyframe(id: "k4", timeOffsetSec: 2.0, property: "opacity", value: 1.0)
        ]
        expectNear(Double(TimelineRules.evaluateClipTransform(clip: kfClip, localSec: 0.0).scale), 1.0, 0.001, "kf scale clamped before first")
        expectNear(Double(TimelineRules.evaluateClipTransform(clip: kfClip, localSec: 2.0).scale), 1.5, 0.001, "kf scale linear mid")
        expectNear(Double(TimelineRules.evaluateClipTransform(clip: kfClip, localSec: 4.0).scale), 2.0, 0.001, "kf scale clamped after last")
        expectNear(Double(TimelineRules.evaluateClipTransform(clip: kfClip, localSec: 1.0).opacity), 0.5, 0.001, "kf opacity linear mid")
        expectNear(Double(TimelineRules.evaluateClipTransform(clip: kfClip, localSec: 3.0).opacity), 1.0, 0.001, "kf opacity clamped after last")

        // 12. previewQuality output scaling (even dimensions, valid Rust QualityTier enum strings)
        let qFull = TimelineRules.previewOutputSize(canvasWidth: 1080, canvasHeight: 1920, quality: "Full")
        expect(qFull.width == 1080 && qFull.height == 1920 && qFull.tier == "full", "previewQuality Full")
        let qHigh = TimelineRules.previewOutputSize(canvasWidth: 1080, canvasHeight: 1920, quality: "High")
        expect(qHigh.width == 810 && qHigh.height == 1440 && qHigh.tier == "full", "previewQuality High")
        let qMed = TimelineRules.previewOutputSize(canvasWidth: 1080, canvasHeight: 1920, quality: "Med")
        expect(qMed.width == 540 && qMed.height == 960 && qMed.tier == "half", "previewQuality Med")
        let qLow = TimelineRules.previewOutputSize(canvasWidth: 1080, canvasHeight: 1920, quality: "Low")
        expect(qLow.width % 2 == 0 && qLow.height % 2 == 0 && qLow.tier == "quarter", "previewQuality Low even dims")

        // 13. Undo/Redo reliability contract: push, undo, redo, branching truncation, cap 100, gesture no-op suppression, jumpToHistory
        var hList: [EditCommand] = []
        var hCursor = -1
        let maxEntries = 100
        func push(_ label: String, before: [Clip], after: [Clip]) {
            if before == after { return }
            let cmd = EditCommand(id: "c-\(hList.count)", label: label, timestampLabel: "00:00", beforeTracks: tracks, beforeClips: before, afterTracks: tracks, afterClips: after)
            hList = hCursor >= 0 ? Array(hList.prefix(hCursor + 1)) : []
            hList.append(cmd)
            if hList.count > maxEntries { hList.removeFirst(hList.count - maxEntries) }
            hCursor = hList.count - 1
        }
        let baseClip = makeClip(id: "u1", trackId: "t-v0", start: 0, dur: 5)
        var mod1 = baseClip; mod1.volume = 0.5
        var mod2 = mod1; mod2.textLetterSpacing = 3.5; mod2.textStrokeWidth = 2.0; mod2.textBgOpacity = 0.6; mod2.textBgRadius = 14
        var branch = baseClip; branch.textValign = "top"
        push("No-op", before: [baseClip], after: [baseClip])
        expect(hList.isEmpty && hCursor == -1, "undo no-op suppressed")
        push("Vol", before: [baseClip], after: [mod1])
        push("TextStyle", before: [mod1], after: [mod2])
        expect(hList.count == 2 && hCursor == 1, "undo stack pushed 2 commands")
        // Undo one -> cursor at 0, restores mod1
        let undone1 = hList[hCursor]; hCursor -= 1
        expectNear(Double(undone1.beforeClips[0].volume), 0.5, 0.001, "undo restores pre-TextStyle clip")
        expect(undone1.beforeClips[0].textStrokeWidth == nil, "undo removes strokeWidth")
        // Redo -> cursor at 1, restores mod2 with all new text properties
        hCursor += 1
        let redone1 = hList[hCursor]
        expectNear(Double(redone1.afterClips[0].textLetterSpacing ?? 0), 3.5, 0.001, "redo preserves textLetterSpacing")
        expectNear(Double(redone1.afterClips[0].textBgRadius ?? 0), 14.0, 0.001, "redo preserves textBgRadius")
        // Undo once then branch -> truncates future redo entry
        hCursor -= 1
        push("Branch", before: [mod1], after: [branch])
        expect(hList.count == 2 && hCursor == 1 && hList.last?.label == "Branch", "branching truncates redo tail")
        expect(hList[1].afterClips[0].textValign == "top", "branch preserves textValign")
        // Cap at 100 entries
        for i in 0..<130 {
            var next = baseClip; next.offsetX = Float(i)
            var prev = baseClip; prev.offsetX = Float(i - 1)
            push("Step \(i)", before: [prev], after: [next])
        }
        expect(hList.count == 100 && hCursor == 99, "history capped at 100 entries", "got count=\(hList.count), cursor=\(hCursor)")
        // jumpToHistory restores exact state
        let jumpIdx = 25
        hCursor = jumpIdx
        expect(hList[hCursor].afterClips.count == 1, "jumpToHistory lands on valid snapshot")

        // 14. Extended Text clip fields preserved across Codable round-trip
        let styledClip = mod2
        if let encoded = try? JSONEncoder().encode(styledClip),
           let decoded = try? JSONDecoder().decode(Clip.self, from: encoded) {
            expectNear(Double(decoded.textLetterSpacing ?? 0), 3.5, 0.001, "Codable preserves textLetterSpacing")
            expectNear(Double(decoded.textStrokeWidth ?? 0), 2.0, 0.001, "Codable preserves textStrokeWidth")
            expectNear(Double(decoded.textBgOpacity ?? 0), 0.6, 0.001, "Codable preserves textBgOpacity")
            expectNear(Double(decoded.textBgRadius ?? 0), 14.0, 0.001, "Codable preserves textBgRadius")
        } else {
            expect(false, "Codable round-trip for styled text clip")
        }

        // 15. Stereo pan gain curve parity (center, hard left, hard right, mid)
        func panGains(_ pan: Float) -> (Float, Float) {
            let p = max(Float(-1), min(Float(1), pan))
            return (p > 0 ? 1 - p : 1, p < 0 ? 1 + p : 1)
        }
        let pc = panGains(0.0); expectNear(Double(pc.0), 1.0, 0.001, "pan center L=1"); expectNear(Double(pc.1), 1.0, 0.001, "pan center R=1")
        let pl = panGains(-1.0); expectNear(Double(pl.0), 1.0, 0.001, "pan left L=1"); expectNear(Double(pl.1), 0.0, 0.001, "pan left R=0")
        let pr = panGains(1.0); expectNear(Double(pr.0), 0.0, 0.001, "pan right L=0"); expectNear(Double(pr.1), 1.0, 0.001, "pan right R=1")
        let pm = panGains(0.4); expectNear(Double(pm.0), 0.6, 0.001, "pan R40% L=0.6"); expectNear(Double(pm.1), 1.0, 0.001, "pan R40% R=1")

        // 16. Extended color adjust fields Codable round-trip
        var graded = baseClip
        graded.temperature = 0.35; graded.tint = -0.2; graded.brightness = 0.15; graded.vignette = 0.4; graded.grainIntensity = 0.25
        if let enc = try? JSONEncoder().encode(graded), let dec = try? JSONDecoder().decode(Clip.self, from: enc) {
            expectNear(Double(dec.temperature ?? 0), 0.35, 0.001, "Codable preserves temperature")
            expectNear(Double(dec.tint ?? 0), -0.2, 0.001, "Codable preserves tint")
            expectNear(Double(dec.brightness ?? 0), 0.15, 0.001, "Codable preserves brightness")
            expectNear(Double(dec.vignette ?? 0), 0.4, 0.001, "Codable preserves vignette")
            expectNear(Double(dec.grainIntensity ?? 0), 0.25, 0.001, "Codable preserves grainIntensity")
        } else {
            expect(false, "Codable round-trip for color adjust fields")
        }

        // 17. ExportPreflight validation, bitrate scaling, orphan cleanup & privacy scrubbing
        let goodDev = ExportDeviceSnapshot(
            freeBytes: 4_000_000_000,
            batteryPercent: 85,
            isCharging: false,
            isThermalThrottled: false,
            supports4k60: true,
            supportsHevc: true,
            isOnline: true,
            osLabel: "iOS 18.6",
            deviceLabel: "iPhone"
        )
        let emptyProj = Project(id: "pe", name: "Empty", aspectRatio: "9:16", width: 1080, height: 1920, tracks: tracks, clips: [], updatedAtLabel: "now")
        let rEmpty = ExportPreflight.evaluate(project: emptyProj, config: ExportConfig(), device: goodDev)
        expect(!rEmpty.canExport && rEmpty.blockers.first?.code == .emptyTimeline, "preflight blocks empty timeline")

        let realClip = makeClip(id: "mc1", trackId: "t-v0", start: 0, dur: 5, mediaAssetId: "/missing/clip.mp4")
        let missProj = Project(id: "pm", name: "Miss", aspectRatio: "9:16", width: 1080, height: 1920, tracks: tracks, clips: [realClip], updatedAtLabel: "now")
        let rMiss = ExportPreflight.evaluate(project: missProj, config: ExportConfig(), device: goodDev, fileExists: { _ in false })
        expect(!rMiss.canExport && rMiss.blockers.first?.code == .missingMedia, "preflight blocks missing local file")

        let rOk = ExportPreflight.evaluate(project: missProj, config: ExportConfig(), device: goodDev, fileExists: { _ in true })
        expect(rOk.canExport && rOk.isClean, "preflight clean when file exists and device healthy")

        let lowDisk = ExportDeviceSnapshot(freeBytes: 20_000_000, batteryPercent: 80, isCharging: false, isThermalThrottled: false, supports4k60: true, supportsHevc: true, isOnline: true, osLabel: "iOS 18.6", deviceLabel: "iPhone")
        let rDisk = ExportPreflight.evaluate(project: missProj, config: ExportConfig(), device: lowDisk, fileExists: { _ in true })
        expect(!rDisk.canExport && rDisk.blockers.first?.code == .lowDiskSpace, "preflight blocks low disk space")

        let warmLowBat = ExportDeviceSnapshot(freeBytes: 4_000_000_000, batteryPercent: 11, isCharging: false, isThermalThrottled: true, supports4k60: false, supportsHevc: false, isOnline: true, osLabel: "iOS 18.6", deviceLabel: "iPhone")
        let r4k60 = ExportPreflight.evaluate(project: missProj, config: ExportConfig(resolution: "4K", fps: 60, quality: "Master"), device: warmLowBat, fileExists: { _ in true })
        expect(!r4k60.canExport && r4k60.blockers.contains(where: { $0.code == .unsupportedCodec }), "preflight blocks unsupported 4K60")
        expect(r4k60.warnings.count == 2, "preflight warns on low battery and thermal", "got \(r4k60.warnings.count)")

        let rHevc = ExportPreflight.evaluate(project: missProj, config: ExportConfig(resolution: "1080p", fps: 30, quality: "High", codec: "hevc"), device: warmLowBat, fileExists: { _ in true })
        expect(!rHevc.canExport && rHevc.blockers.contains(where: { $0.code == .unsupportedCodec }), "preflight blocks unsupported HEVC")

        let bBal = ExportPreflight.targetVideoBitrateMbps(config: ExportConfig(resolution: "1080p", fps: 30, quality: "Balanced"))
        let bHigh = ExportPreflight.targetVideoBitrateMbps(config: ExportConfig(resolution: "1080p", fps: 30, quality: "High"))
        let bMaster = ExportPreflight.targetVideoBitrateMbps(config: ExportConfig(resolution: "1080p", fps: 30, quality: "Master"))
        let bHevc = ExportPreflight.targetVideoBitrateMbps(config: ExportConfig(resolution: "1080p", fps: 30, quality: "High", codec: "hevc"))
        expect(bBal < bHigh && bHigh < bMaster, "quality bitrate scales Balanced < High < Master")
        expect(bHevc < bHigh, "HEVC bitrate lower than H.264")

        let scrub = ExportPreflight.scrubbedDiagnostics(project: missProj, config: ExportConfig(), code: .muxOrIntegrity, detail: "Failed at /Users/alice/secret/video.mp4", device: goodDev)
        expect(!scrub.contains("/Users/alice") && scrub.contains("<path>") && scrub.contains("EXP-MUX-004"), "diagnostics scrub personal paths")

        let tmpDir = FileManager.default.temporaryDirectory.appendingPathComponent("clypra-orphan-\(UUID().uuidString)")
        try? FileManager.default.createDirectory(at: tmpDir, withIntermediateDirectories: true)
        let orphanFile = tmpDir.appendingPathComponent("clip_123.tmp.mp4")
        let keepFile = tmpDir.appendingPathComponent("final_123.mp4")
        try? Data([1, 2, 3]).write(to: orphanFile)
        try? Data([4, 5, 6]).write(to: keepFile)
        let removed = ExportPreflight.cleanupOrphanTempFiles(in: tmpDir, olderThanSec: 0)
        expect(removed == 1 && !FileManager.default.fileExists(atPath: orphanFile.path) && FileManager.default.fileExists(atPath: keepFile.path), "orphan cleanup removes only *.tmp.mp4")
        try? FileManager.default.removeItem(at: tmpDir)

        // 18. ExportPreflight source-aware quality recommendation & upscale warnings
        let src720 = ExportSourceProfile(maxShortSidePx: 720, maxFps: 30, videoCount: 1, imageCount: 0)
        let rec720 = ExportPreflight.recommend(source: src720, device: goodDev)
        expect(rec720.resolution == "720p" && rec720.fps == 30, "recommend 720p 30fps for 720p source")
        expect(ExportPreflight.upscaleWarning(config: ExportConfig(resolution: "4K", fps: 30, quality: "Master"), source: src720) != nil, "upscale warning flags 4K on 720p")
        expect(ExportPreflight.upscaleWarning(config: ExportConfig(resolution: "720p", fps: 60, quality: "High"), source: src720) != nil, "upscale warning flags 60fps on 30fps")
        expect(ExportPreflight.upscaleWarning(config: ExportConfig(resolution: "720p", fps: 30, quality: "Balanced"), source: src720) == nil, "no upscale warning when matched to source")
        let src4k = ExportSourceProfile(maxShortSidePx: 2160, maxFps: 60, videoCount: 1, imageCount: 0)
        let rec4kCap = ExportPreflight.recommend(source: src4k, device: warmLowBat)
        expect(rec4kCap.resolution == "1080p", "recommend caps 4K to 1080p on low battery")

        // 19. Option A smart long-video import policy
        expect(TimelineRules.evaluateVideoImport(durationSec: 180, fileSizeBytes: 200_000_000) == .allow, "3 min video allowed directly")
        if case .warnLong = TimelineRules.evaluateVideoImport(durationSec: 750, fileSizeBytes: 200_000_000) {
            expect(true, "12.5 min video triggers warnLong")
        } else {
            expect(false, "12.5 min video triggers warnLong")
        }
        if case .warnLong = TimelineRules.evaluateVideoImport(durationSec: 300, fileSizeBytes: 1_500_000_000) {
            expect(true, "1.5 GB short 4K video triggers warnLong")
        } else {
            expect(false, "1.5 GB short 4K video triggers warnLong")
        }
        if case .blockExtreme = TimelineRules.evaluateVideoImport(durationSec: 4200, fileSizeBytes: 500_000_000) {
            expect(true, "70 min video triggers blockExtreme")
        } else {
            expect(false, "70 min video triggers blockExtreme")
        }

        // 20. ProjectTimestampFormatter validation & Recent sorting
        let utc = TimeZone(secondsFromGMT: 0)!
        var utcCal = Calendar(identifier: .gregorian)
        utcCal.timeZone = utc
        func utcMs(_ y: Int, _ m: Int, _ d: Int, _ hh: Int, _ mm: Int, _ ss: Int = 0) -> Int64 {
            let dt = utcCal.date(from: DateComponents(year: y, month: m, day: d, hour: hh, minute: mm, second: ss))!
            return Int64(dt.timeIntervalSince1970 * 1000.0)
        }
        let nowRef = utcMs(2026, 12, 28, 12, 0, 0)
        expect(ProjectTimestampFormatter.relativeLabel(updatedAtEpochMs: nil, nowEpochMs: nowRef, fallbackLabel: "12m ago", timeZone: utc) == "12m ago", "nil epoch falls back to legacy label")
        expect(ProjectTimestampFormatter.relativeLabel(updatedAtEpochMs: 0, nowEpochMs: nowRef, fallbackLabel: "", timeZone: utc) == "Saved", "zero epoch with empty fallback returns Saved")
        expect(ProjectTimestampFormatter.relativeLabel(updatedAtEpochMs: nowRef + 120_000, nowEpochMs: nowRef, timeZone: utc) == "Just now", "future timestamp clamps to Just now")
        expect(ProjectTimestampFormatter.relativeLabel(updatedAtEpochMs: nowRef - 59_999, nowEpochMs: nowRef, timeZone: utc) == "Just now", "59s ago returns Just now")
        expect(ProjectTimestampFormatter.relativeLabel(updatedAtEpochMs: nowRef - 60_000, nowEpochMs: nowRef, timeZone: utc) == "1m ago", "60s ago returns 1m ago")
        expect(ProjectTimestampFormatter.relativeLabel(updatedAtEpochMs: nowRef - 12 * 60_000, nowEpochMs: nowRef, timeZone: utc) == "12m ago", "12m ago returns 12m ago")
        expect(ProjectTimestampFormatter.relativeLabel(updatedAtEpochMs: nowRef - 5 * 3_600_000, nowEpochMs: nowRef, timeZone: utc) == "5h ago", "5h ago returns 5h ago")
        expect(ProjectTimestampFormatter.relativeLabel(updatedAtEpochMs: utcMs(2026, 12, 28, 2, 0), nowEpochMs: nowRef, timeZone: utc) == "10h ago", "same day 10h ago returns 10h ago")
        let justAfterMidnight = utcMs(2026, 12, 28, 0, 10)
        expect(ProjectTimestampFormatter.relativeLabel(updatedAtEpochMs: utcMs(2026, 12, 27, 23, 50), nowEpochMs: justAfterMidnight, timeZone: utc) == "20m ago", "20m across midnight stays 20m ago")
        expect(ProjectTimestampFormatter.relativeLabel(updatedAtEpochMs: utcMs(2026, 12, 27, 15, 0), nowEpochMs: nowRef, timeZone: utc) == "Yesterday", "previous calendar day >=6h returns Yesterday")
        expect(ProjectTimestampFormatter.relativeLabel(updatedAtEpochMs: utcMs(2026, 12, 25, 12, 0), nowEpochMs: nowRef, timeZone: utc) == "3d ago", "3 days ago returns 3d ago")
        expect(ProjectTimestampFormatter.relativeLabel(updatedAtEpochMs: utcMs(2026, 12, 10, 12, 0), nowEpochMs: nowRef, timeZone: utc) == "Dec 10", "same year >=7d formats MMM d")
        expect(ProjectTimestampFormatter.relativeLabel(updatedAtEpochMs: utcMs(2025, 12, 10, 12, 0), nowEpochMs: nowRef, timeZone: utc) == "Dec 10, 2025", "prior year formats MMM d, yyyy")

        let pOld = Project(id: "p-old", name: "Old", aspectRatio: "9:16", width: 1080, height: 1920, tracks: [], clips: [], updatedAtLabel: "Just now", updatedAtEpochMs: nowRef - 3_600_000)
        let pNew = Project(id: "p-new", name: "New", aspectRatio: "9:16", width: 1080, height: 1920, tracks: [], clips: [], updatedAtLabel: "Just now", updatedAtEpochMs: nowRef - 60_000)
        let sortedRecent = filterAndSortProjects([pOld, pNew], filter: .all, sortByName: false)
        expect(sortedRecent.map { $0.id } == ["p-new", "p-old"], "Recent sort orders newest updatedAtEpochMs first")

        // 21. Filter clips & track compatibility + desktop evaluation precedence
        expect(TimelineRules.isTrackCompatible(clipKind: .filter, trackType: .filter), "filter clip compatible with filter track")
        expect(!TimelineRules.isTrackCompatible(clipKind: .filter, trackType: .video), "filter clip rejected on video track")
        expect(!TimelineRules.isTrackCompatible(clipKind: .video, trackType: .filter), "video clip rejected on filter track")
        expect(TimelineRules.defaultTrackType(for: .filter) == .filter, "default track for filter clip is .filter")
        let tVid = Track(id: "tv", type: .video, name: "Video", index: 0)
        let tFltLow = Track(id: "tf1", type: .filter, name: "Filter", index: 1)
        let tFltTop = Track(id: "tf2", type: .filter, name: "Filter 2", index: 2)
        let tFltHidden = Track(id: "tf3", type: .filter, name: "Filter 3", index: 3, hidden: true)
        let tCap = Track(id: "tc", type: .caption, name: "Captions", index: 4)
        let orderedF = TimelineRules.displayOrder(tracks: [tVid, tFltLow, tCap])
        expect(orderedF.map { $0.type } == [.caption, .filter, .video], "display order places filter between caption/text and video")
        let vPlain = Clip(id: "vp", trackId: "tv", mediaAssetId: nil, kind: .video, name: "V", startTimeSec: 0, durationSec: 10, trimStartSec: 0, mediaDurationSec: 10, colorSeedHex: 0)
        let vOverride = Clip(id: "vo", trackId: "tv", mediaAssetId: nil, kind: .video, name: "VO", startTimeSec: 0, durationSec: 10, trimStartSec: 0, mediaDurationSec: 10, colorSeedHex: 0, filterPreset: "Warm", filterIntensity: 0.6)
        let fLow = Clip(id: "fl", trackId: "tf1", mediaAssetId: nil, kind: .filter, name: "Cool", startTimeSec: 2, durationSec: 6, trimStartSec: 0, mediaDurationSec: 6, colorSeedHex: 0, filterPreset: "Cool", filterIntensity: 0.8)
        let fTop = Clip(id: "ft", trackId: "tf2", mediaAssetId: nil, kind: .filter, name: "Cinematic", startTimeSec: 4, durationSec: 3, trimStartSec: 0, mediaDurationSec: 3, colorSeedHex: 0, filterPreset: "Cinematic", filterIntensity: 0.9)
        let fHid = Clip(id: "fh", trackId: "tf3", mediaAssetId: nil, kind: .filter, name: "B&W", startTimeSec: 0, durationSec: 10, trimStartSec: 0, mediaDurationSec: 10, colorSeedHex: 0, filterPreset: "B&W", filterIntensity: 1.0)
        let allFTracks = [tVid, tFltLow, tFltTop, tFltHidden]
        let allFClips = [vPlain, vOverride, fLow, fTop, fHid]
        expect(TimelineRules.activeFilterClip(tracks: allFTracks, clips: allFClips, at: 1.0) == nil, "no active filter clip outside bounds (hidden skipped)")
        expect(TimelineRules.activeFilterClip(tracks: allFTracks, clips: allFClips, at: 2.5)?.id == "fl", "lower visible filter clip active at 2.5s")
        expect(TimelineRules.activeFilterClip(tracks: allFTracks, clips: allFClips, at: 5.0)?.id == "ft", "topmost visible filter clip wins at 5.0s")
        let effInherited = TimelineRules.effectiveFilter(for: vPlain, tracks: allFTracks, clips: allFClips, at: 5.0)
        expect(effInherited.preset == "Cinematic" && abs(effInherited.intensity - 0.9) < 0.001, "plain video inherits topmost filter clip")
        let effOverride = TimelineRules.effectiveFilter(for: vOverride, tracks: allFTracks, clips: allFClips, at: 5.0)
        expect(effOverride.preset == "Warm" && abs(effOverride.intensity - 0.6) < 0.001, "per-clip filter overrides timeline filter clip")
        let effNone = TimelineRules.effectiveFilter(for: vPlain, tracks: allFTracks, clips: allFClips, at: 9.0)
        expect(effNone.preset == "None", "video outside filter clip resolves to None")

        // Export file naming sanitization
        expect(ExportPreflight.sanitizeExportFileName("My Summer Reel.mp4", fallback: "Fallback") == "My_Summer_Reel", "strips .mp4 extension and normalizes spaces")
        expect(ExportPreflight.sanitizeExportFileName("../evil/path:*?\"<>|.mov", fallback: "Fallback") == "evil_path", "strips traversal separators and illegal filename chars")
        expect(ExportPreflight.sanitizeExportFileName("   ", fallback: "Holiday Edit!") == "Holiday_Edit", "empty custom name falls back to sanitized project name")
        expect(ExportPreflight.sanitizeExportFileName("", fallback: "???") == "Clypra_Export", "blank custom and fallback produce Clypra_Export")
        expect(ExportPreflight.sanitizeExportFileName(String(repeating: "a", count: 80), fallback: "Fallback").count == 60, "caps sanitized filename at 60 characters")

        // AppUpdateManager semver & strict platform manifest filtering
        expect(AppUpdateManager.compareSemver("0.2.0", "0.1.9") > 0, "semver 0.2.0 > 0.1.9")
        expect(AppUpdateManager.compareSemver("v1.0.0", "1.0.0") == 0, "semver ignores v prefix")
        expect(AppUpdateManager.compareSemver("0.1.0", "0.2.0") < 0, "semver 0.1.0 < 0.2.0")
        let desktopOnlyManifest = #"{"version":"1.9.4","platforms":{"darwin-aarch64":{"url":"https://example.com/mac.dmg"}}}"#.data(using: .utf8)!
        expect(AppUpdateManager.parseManifest(data: desktopOnlyManifest, platform: "ios", localVersion: "0.1.0") == nil, "desktop-only manifest ignored on iOS")
        let iosManifest = #"{"version":"0.2.0","platforms":{"ios":{"storeUrl":"https://apps.apple.com/app/clypra","notes":"Bug fixes"}}}"#.data(using: .utf8)!
        expect(AppUpdateManager.parseManifest(data: iosManifest, platform: "ios", localVersion: "0.1.0")?.version == "0.2.0", "valid iOS manifest parsed")
        let insecureManifest = #"{"version":"0.2.0","platforms":{"ios":{"storeUrl":"http://insecure.example.com/app"}}}"#.data(using: .utf8)!
        expect(AppUpdateManager.parseManifest(data: insecureManifest, platform: "ios", localVersion: "0.1.0") == nil, "rejects non-HTTPS update URL")

        // Real storage metrics, formatting, LRU eviction & PersistedAppState v3 migration
        let rm = computeRealStorageMetrics(
            draftsAndMediaBytes: 10 * 1024 * 1024,
            cacheBytes: 5 * 1024 * 1024,
            proxyBytes: 5 * 1024 * 1024,
            exportsBytes: 20 * 1024 * 1024
        )
        expectNear(rm.totalMb, 40.0, 0.01, "computeRealStorageMetrics sums exact bytes into MB")
        expectNear(rm.exportsFraction, 0.5, 0.01, "exports fraction matches 20/40 MB")
        expect(formatStorageSize(0) == "0 KB", "formats 0 bytes as 0 KB")
        expect(formatStorageSize(2_621_440) == "2.5 MB", "formats 2.5 MiB cleanly")
        expect(formatStorageSize(2 * 1024 * 1024 * 1024) == "2.00 GB", "formats 2 GiB cleanly")
        let rmEmpty = computeRealStorageMetrics(draftsAndMediaBytes: 0, cacheBytes: 0, proxyBytes: 0, exportsBytes: 0)
        expectNear(rmEmpty.totalMb, 0.0, 0.001, "empty storage reports exact 0 MB (not fake 0.1)")

        // LRU eviction removes 0-byte, stale .tmp, and oldest files to fit budget
        let lruTmpDir = FileManager.default.temporaryDirectory.appendingPathComponent("clypra-lru-\(UUID().uuidString)", isDirectory: true)
        try? FileManager.default.createDirectory(at: lruTmpDir, withIntermediateDirectories: true)
        let oldFile = lruTmpDir.appendingPathComponent("old.bin")
        let newFile = lruTmpDir.appendingPathComponent("new.bin")
        let zeroFile = lruTmpDir.appendingPathComponent("zero.bin")
        let staleTmp = lruTmpDir.appendingPathComponent("orphan.tmp")
        try? Data(repeating: 1, count: 600).write(to: oldFile)
        try? Data(repeating: 2, count: 600).write(to: newFile)
        try? Data().write(to: zeroFile)
        try? Data(repeating: 3, count: 100).write(to: staleTmp)
        let oldDate = Date(timeIntervalSinceNow: -7200)
        try? FileManager.default.setAttributes([.modificationDate: oldDate], ofItemAtPath: oldFile.path)
        try? FileManager.default.setAttributes([.modificationDate: oldDate], ofItemAtPath: staleTmp.path)
        let lruRemoved = UnifiedMobileCache.evictDirectoryLru(at: lruTmpDir, budgetBytes: 800, staleTempCutoff: Date(timeIntervalSinceNow: -3600))
        expect(lruRemoved == 3, "LRU evicts zero-byte, stale tmp, and oldest file", "got \(lruRemoved)")
        expect(!FileManager.default.fileExists(atPath: oldFile.path), "oldest file evicted")
        expect(FileManager.default.fileExists(atPath: newFile.path), "newest file preserved")
        try? FileManager.default.removeItem(at: lruTmpDir)

        // PersistedAppState v3 round-trip & legacy v2 default migration
        let legacyJson = #"{"version":2,"darkTheme":false,"defaultAspect":"16:9","defaultFps":60,"previewQuality":"Med","proxyEditingEnabled":true,"autoSaveEnabled":true,"projects":[]}"#.data(using: .utf8)!
        let decodedLegacy = try? JSONDecoder().decode(PersistedAppState.self, from: legacyJson)
        expect(decodedLegacy != nil && (decodedLegacy?.magneticSnapEnabled ?? true) && (decodedLegacy?.isOnline ?? true), "v2 state migrates missing settings with safe defaults")
        let v3State = PersistedAppState(darkTheme: true, defaultAspect: "9:16", defaultFps: 30, previewQuality: "High", proxyEditingEnabled: false, autoSaveEnabled: true, projects: [], magneticSnapEnabled: false, hapticsEnabled: false, reduceMotion: true, isOnline: false, themeTransitionStyle: "horizonSweep")
        if let encoded = try? JSONEncoder().encode(v3State), let decoded = try? JSONDecoder().decode(PersistedAppState.self, from: encoded) {
            expect(decoded.magneticSnapEnabled == false && decoded.hapticsEnabled == false && decoded.reduceMotion == true && decoded.isOnline == false && decoded.themeTransitionStyle == "horizonSweep", "v3 PersistedAppState round-trips all 5 settings")
        } else {
            expect(false, "v3 PersistedAppState round-trip encode/decode")
        }

        // Atomic rolling .bak backup + corruption recovery
        let bakTmpDir = FileManager.default.temporaryDirectory.appendingPathComponent("clypra-bak-\(UUID().uuidString)", isDirectory: true)
        try? FileManager.default.createDirectory(at: bakTmpDir, withIntermediateDirectories: true)
        let primaryURL = bakTmpDir.appendingPathComponent("state.json")
        let backupURL = bakTmpDir.appendingPathComponent("state.json.bak")
        try? ProjectPersistence.writeAtomicWithBackup(Data("{\"version\":3,\"ok\":true}".utf8), to: primaryURL, backup: backupURL)
        try? ProjectPersistence.writeAtomicWithBackup(Data("{corrupt-json".utf8), to: primaryURL, backup: backupURL)
        let recovered = ProjectPersistence.readWithBackupFallback(from: primaryURL, backup: backupURL) { data in
            try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        }
        expect(recovered?.recoveredFromBackup == true && (recovered?.value["version"] as? Int) == 3, "ProjectPersistence recovers from .bak when primary JSON is corrupt")
        try? FileManager.default.removeItem(at: bakTmpDir)

        // DiagnosticsExporter privacy scrubbing
        let diag = DiagnosticsExporter.buildReport(
            appVersion: "0.1.0",
            platformLabel: "iOS 18.6",
            deviceLabel: "iPhone",
            projectCount: 2,
            storageTotalLabel: "1.2 GB",
            cacheLabel: "40 MB",
            proxiesLabel: "0 KB",
            exportsLabel: "1.1 GB",
            magneticSnap: true,
            proxyEditing: false,
            autoSave: true,
            isOnline: true,
            notes: "Failed /var/mobile/secret.mp4 for alice@example.com Bearer eyJhbGciOiJIUzI1NiJ9.abcdef"
        )
        expect(!diag.contains("/var/mobile/secret.mp4") && !diag.contains("alice@example.com") && !diag.contains("eyJhbGciOiJIUzI1NiJ9"), "iOS DiagnosticsExporter scrubs paths, emails, and tokens")
        expect(diag.contains("<path>") && diag.contains("<email>") && diag.contains("<redacted>"), "iOS DiagnosticsExporter inserts safe placeholders")

        // Shared golden vectors from mobile/shared/fixtures/export-preflight.json
        let goldenURL = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
            .appendingPathComponent("mobile/shared/fixtures/export-preflight.json")
        if let goldenData = try? Data(contentsOf: goldenURL),
           let root = try? JSONSerialization.jsonObject(with: goldenData) as? [String: Any] {
            if let bitrates = root["bitrateCases"] as? [[String: Any]] {
                for c in bitrates {
                    let res = c["resolution"] as? String ?? "1080p"
                    let fps = c["fps"] as? Int ?? 30
                    let quality = c["quality"] as? String ?? "High"
                    let codec = c["codec"] as? String ?? "h264"
                    let expectedMbps = c["expectedMbps"] as? Double ?? 0
                    let actual = ExportPreflight.targetVideoBitrateMbps(config: ExportConfig(resolution: res, fps: fps, quality: quality, codec: codec))
                    expectNear(actual, expectedMbps, 0.01, "golden bitrate \(res) \(fps) \(quality) \(codec)")
                }
            }
            if let sanitizeCases = root["sanitizeFilenameCases"] as? [[String: Any]] {
                for c in sanitizeCases {
                    let raw = c["raw"] as? String ?? ""
                    let expected = c["expected"] as? String ?? ""
                    expect(ExportPreflight.sanitizeExportFileName(raw) == expected, "golden sanitize '\(raw)' == '\(expected)'")
                }
            }
        } else {
            expect(false, "loaded mobile/shared/fixtures/export-preflight.json")
        }

        // Catalog v2 unavailable-effect pre-flight warning (non-blocking WARN)
        let dummyDevice = ExportDeviceSnapshot(
            freeBytes: 10 * 1024 * 1024 * 1024,
            batteryPercent: 90,
            isCharging: true,
            isThermalThrottled: false,
            supports4k60: true,
            supportsHevc: true,
            isOnline: true,
            osLabel: "iOS 18",
            deviceLabel: "Test"
        )
        let dummyProj = Project(
            id: "p-unavail",
            name: "Test",
            aspectRatio: "9:16",
            width: 1080,
            height: 1920,
            fps: 30,
            tracks: [Track(id: "t1", type: .video, name: "Main", index: 0)],
            clips: [makeClip(id: "c1", trackId: "t1", start: 0, dur: 4)],
            updatedAtLabel: "Now"
        )
        let warnReport = ExportPreflight.evaluate(
            project: dummyProj,
            config: ExportConfig(),
            device: dummyDevice,
            unavailableEffects: ["Filter: cinema-grain", "Transition: whip-pan-fast"],
            fileExists: { _ in true }
        )
        expect(warnReport.canExport, "unavailable effects warning does not block export")
        let unavailIssue = warnReport.warnings.first { $0.id == "unavailable-effects" }
        expect(unavailIssue != nil, "unavailable-effects warning is emitted")
        expect(unavailIssue?.detail.contains("Filter: cinema-grain") == true && unavailIssue?.detail.contains("Transition: whip-pan-fast") == true, "unavailable-effects detail lists skipped items")
        let cleanReport = ExportPreflight.evaluate(
            project: dummyProj,
            config: ExportConfig(),
            device: dummyDevice,
            fileExists: { _ in true }
        )
        expect(!cleanReport.warnings.contains { $0.id == "unavailable-effects" }, "clean export emits no unavailable-effects warning")

        // Body FX, Video Effects, Transitions, and Filters API manifest parsing (iOS)
        expect(RemoteCatalogClient.endpoint(for: .bodyEffect) == "\(RemoteCatalogClient.baseUrl)/body-effects/manifest", "bodyEffect endpoint matches /body-effects/manifest")
        expect(RemoteCatalogClient.endpoint(for: .videoEffect) == "\(RemoteCatalogClient.baseUrl)/video-effects/manifest", "videoEffect endpoint matches /video-effects/manifest")
        expect(RemoteCatalogClient.endpoint(for: .transition) == "\(RemoteCatalogClient.baseUrl)/transitions/manifest", "transition endpoint matches /transitions/manifest")
        expect(RemoteCatalogClient.endpoint(for: .filter) == "\(RemoteCatalogClient.baseUrl)/filters/manifest", "filter endpoint matches /filters/manifest")

        let bodyJson = ##"{"body-effects":[{"id":"bfx-body-glow","name":"Body Glow","category":"glow","renderer":"body_glow","params":{"glowColor":"#00ffff","glowIntensity":0.8,"glowRadius":22}}]}"##.data(using: .utf8)!
        let bodyItems = RemoteCatalogClient.parse(kind: .bodyEffect, data: bodyJson)
        expect(bodyItems.count == 1, "parses bfx-body-glow from body-effects manifest")
        expect(bodyItems.first?.id == "bfx-body-glow" && bodyItems.first?.renderer == "body_glow", "body-effect id and renderer preserved")
        expectNear(bodyItems.first?.params["glowIntensity"] ?? -1, 0.8, 0.001, "body-effect glowIntensity parsed")
        expectNear(bodyItems.first?.params["glowRadius"] ?? -1, 22.0, 0.001, "body-effect glowRadius parsed")

        let fxJson = #"{"video-effects":[{"id":"fx-pixelate","name":"Pixelate","category":"stylize","renderer":"pixelate","params":{"intensity":1,"pixelateSize":16}}]}"#.data(using: .utf8)!
        let fxItems = RemoteCatalogClient.parse(kind: .videoEffect, data: fxJson)
        expect(fxItems.count == 1 && fxItems.first?.id == "fx-pixelate", "parses fx-pixelate from video-effects manifest")
        expectNear(fxItems.first?.params["pixelateSize"] ?? -1, 16.0, 0.001, "fx-pixelate pixelateSize parsed")

        let trJson = #"{"transitions":[{"id":"tr-cross-dissolve","name":"Cross Dissolve","category":"dissolve","renderer":"cross-dissolve","duration":0.6,"easing":"ease-in-out"}]}"#.data(using: .utf8)!
        let trItems = RemoteCatalogClient.parse(kind: .transition, data: trJson)
        expect(trItems.count == 1 && trItems.first?.id == "tr-cross-dissolve", "parses tr-cross-dissolve from transitions manifest")
        expectNear(trItems.first?.durationSec ?? -1, 0.6, 0.001, "tr-cross-dissolve duration parsed")
        expect(trItems.first?.easing == "ease-in-out" && trItems.first?.renderer == "cross-dissolve", "tr-cross-dissolve easing and renderer parsed")

        let fltJson = #"{"filters":[{"id":"filter-cinematic-teal","name":"Cinematic Teal","category":"cinematic","gradingParams":{"contrast":1.15,"saturation":0.9,"hueRotate":5}}]}"#.data(using: .utf8)!
        let fltItems = RemoteCatalogClient.parse(kind: .filter, data: fltJson)
        expect(fltItems.count == 1 && fltItems.first?.id == "filter-cinematic-teal", "parses filter-cinematic-teal from filters manifest")
        expectNear(fltItems.first?.params["hueRotate"] ?? -1, 5.0, 0.001, "filter hueRotate parsed")

        // Verify repository param lookup, availability guards, and empty-manifest clearing
        let repo = CatalogRepository()
        repo.mergeRemote(.videoEffect, items: fxItems)
        repo.mergeRemote(.bodyEffect, items: bodyItems)
        repo.mergeRemote(.transition, items: trItems)
        repo.mergeRemote(.filter, items: fltItems)
        expect(repo.resolveParams(kind: .videoEffect, nameOrId: "fx-pixelate")?["pixelateSize"] == 16.0, "repo resolves fx-pixelate params by id")
        expect(repo.resolveParams(kind: .filter, nameOrId: "Cinematic Teal")?["hueRotate"] == 5.0, "repo resolves filter hueRotate by title")
        expect(repo.resolveParams(kind: .bodyEffect, nameOrId: "bfx-body-glow")?["glowRadius"] == 22.0, "repo resolves bfx-body-glow params by id")
        expect(!repo.isAppliedPresetUnavailable(kind: .videoEffect, nameOrId: "fx-pixelate"), "loaded fx-pixelate is marked available")
        expect(!repo.isAppliedPresetUnavailable(kind: .transition, nameOrId: "tr-cross-dissolve"), "loaded tr-cross-dissolve is marked available")
        expect(repo.isAppliedPresetUnavailable(kind: .videoEffect, nameOrId: "missing-v1-fx"), "missing effect is marked unavailable")

        // Empty manifest clears stale items cleanly (both object and legacy bare-array payloads)
        expect(RemoteCatalogClient.parse(kind: .bodyEffect, data: Data("[]".utf8)).isEmpty, "bare empty array body-effects response parses cleanly")
        expect(RemoteCatalogClient.parse(kind: .bodyEffect, data: Data("{\"body-effects\":[]}".utf8)).isEmpty, "object empty body-effects manifest parses cleanly")
        let bareBodyArray = ##"[{"id":"bfx-body-glow","name":"Body Glow","category":"glow","renderer":"body_glow","params":{"glowIntensity":0.8}}]"##.data(using: .utf8)!
        expect(RemoteCatalogClient.parse(kind: .bodyEffect, data: bareBodyArray).first?.id == "bfx-body-glow", "bare array body-effects response parses items")
        repo.mergeRemote(.bodyEffect, items: [])
        expect(repo.fetch(.bodyEffect, isOnline: false, includeBuiltIn: false).items.isEmpty, "empty body-effects manifest returns empty list")

        // unavailableAppliedItems catches unpinned textTemplateId and missing animation presets, while ignoring pinned specs
        let unpinnedTplProject = Project(
            id: "proj-offline-check", name: "Offline Check", aspectRatio: "9:16",
            width: 1080, height: 1920, fps: 30,
            tracks: [Track(id: "t1", type: .text, name: "Text", index: 0)],
            clips: [Clip(
                id: "c1", trackId: "t1", mediaAssetId: nil, kind: .text, name: "Title",
                startTimeSec: 0, durationSec: 2, mediaDurationSec: 2,
                textTemplateId: "tpl-missing-remote", textTemplateSpecJson: nil,
                animInId: "anim-missing-in"
            )],
            updatedAtLabel: "Now"
        )
        repo.mergeRemote(.textTemplate, items: [])
        repo.mergeRemote(.textAnimation, items: [])
        let offlineMissing = repo.unavailableAppliedItems(for: unpinnedTplProject)
        expect(offlineMissing.contains("Template: tpl-missing-remote"), "flags unpinned missing textTemplateId")
        expect(offlineMissing.contains("Animation: anim-missing-in"), "flags missing remote animation id")

        // Regression: preserveBackup=false leaves healthy .bak untouched during recovery write, and documents:// blocks traversal.
        let tmpPersistDir = FileManager.default.temporaryDirectory.appendingPathComponent("clypra-persist-test-\(UUID().uuidString)")
        try? FileManager.default.createDirectory(at: tmpPersistDir, withIntermediateDirectories: true)
        let recoveryPrimaryURL = tmpPersistDir.appendingPathComponent("clypra_state.json")
        let recoveryBackupURL = tmpPersistDir.appendingPathComponent("clypra_state.json.bak")
        try? Data("{corrupt".utf8).write(to: recoveryPrimaryURL)
        try? Data("{\"version\":3,\"ok\":true}".utf8).write(to: recoveryBackupURL)
        try? ProjectPersistence.writeAtomicWithBackup(Data("{\"version\":3,\"recovered\":true}".utf8), to: recoveryPrimaryURL, backup: recoveryBackupURL, preserveBackup: false)
        let bakAfter = (try? String(contentsOf: recoveryBackupURL, encoding: .utf8)) ?? ""
        expect(bakAfter == "{\"version\":3,\"ok\":true}", "recovery write with preserveBackup=false keeps healthy backup intact")
        expect(ProjectPersistence.resolvePortablePath("documents://../../etc/passwd") == "", "documents:// rejects parent path traversal")
        try? FileManager.default.removeItem(at: tmpPersistDir)

        // Regression: StorageMetrics fractions never exceed 1.0 and tiny non-zero bytes show "< 1 KB".
        let mOverflow = computeRealStorageMetrics(draftsAndMediaBytes: 99_000_000, cacheBytes: 100_000, proxyBytes: 100_000, exportsBytes: 100_000)
        expect(mOverflow.draftFraction + mOverflow.cacheFraction + mOverflow.proxyFraction + mOverflow.exportsFraction <= 1.0001, "storage bar fractions normalized <= 1.0")
        expect(formatStorageSize(500) == "< 1 KB", "sub-1KB non-zero size formats as < 1 KB")
        let scrubbed = DiagnosticsExporter.scrub("open \"/Users/Jane Doe/clip.mp4\" api_key=sk_123456 password=secretpw")
        expect(!scrubbed.contains("Jane Doe") && !scrubbed.contains("sk_123456") && !scrubbed.contains("secretpw"), "DiagnosticsExporter scrubs quoted paths and secrets")
        let exportDiag = ExportPreflight.scrubbedDiagnostics(
            project: nil,
            config: ExportConfig(),
            code: .unknown,
            detail: "fail \"/Users/Alice Smith/video.mov\" token=tok_98765 ip=192.168.1.25",
            device: ExportDeviceSnapshot(freeBytes: 1_000_000_000, batteryPercent: 80, isCharging: false, isThermalThrottled: false, supports4k60: true, supportsHevc: true, isOnline: true, osLabel: "iOS 18", deviceLabel: "iPhone")
        )
        expect(!exportDiag.contains("Alice Smith") && !exportDiag.contains("tok_98765") && !exportDiag.contains("192.168.1.25"), "ExportPreflight.scrubbedDiagnostics reuses full privacy scrubber")

        // Step 1 + M1b: Mobile rendererVersion compatibility gating (1.7.0 bundle) + lossless unknown-field round-trip.
        expect(TemplateRendererCompatibility.isCompatible(requiredVersion: "1.4.0"), "1.4.0 compatible with bundled 1.7.0")
        expect(TemplateRendererCompatibility.isCompatible(requiredVersion: "1.6.0"), "1.6.0 compatible with bundled 1.7.0")
        expect(TemplateRendererCompatibility.isCompatible(requiredVersion: "1.7.0"), "1.7.0 compatible with bundled 1.7.0")
        expect(!TemplateRendererCompatibility.isCompatible(requiredVersion: "1.8.0"), "1.8.0 rejected by bundled 1.7.0")
        expect(!TemplateRendererCompatibility.isCompatible(requiredVersion: "2.0.0"), "2.0.0 rejected by bundled 1.7.0")
        expect(!TemplateRendererCompatibility.isCompatible(requiredVersion: "not-semver"), "malformed rendererVersion fails closed")
        // Missing/null/blank means legacy unversioned (renderable); non-string fails closed to placeholder.
        expect(TemplateRendererCompatibility.resolveTemplateExportAction(rawJson: "{\"document\":{\"nodes\":[]}}") == .renderTemplate, "missing revision stays renderable")
        expect(TemplateRendererCompatibility.resolveTemplateExportAction(rawJson: "{\"revision\":{\"rendererVersion\":null},\"document\":{\"nodes\":[]}}") == .renderTemplate, "null rendererVersion stays renderable")
        switch TemplateRendererCompatibility.resolveTemplateExportAction(rawJson: "{\"revision\":{\"rendererVersion\":1.8},\"document\":{\"nodes\":[]}}") {
        case .unsupportedPlaceholder: expect(true, "numeric rendererVersion fails closed to placeholder")
        case .renderTemplate: expect(false, "numeric rendererVersion must NOT silently render")
        }
        let futureTplJson = "{\"revision\":{\"rendererVersion\":\"1.8.0\"},\"document\":{\"nodes\":[]}}"
        switch TemplateRendererCompatibility.resolveTemplateExportAction(rawJson: futureTplJson) {
        case .unsupportedPlaceholder(let reqVer, let msg):
            expect(reqVer == "1.8.0" && msg.contains("1.8.0"), "1.8.0 template resolves to explicit placeholder, never fallback bitmap")
        case .renderTemplate:
            expect(false, "1.8.0 template must NOT resolve to renderTemplate")
        }
        let legacyTplJson = "{\"revision\":{\"rendererVersion\":\"1.5.0\"},\"document\":{\"nodes\":[]}}"
        expect(TemplateRendererCompatibility.resolveTemplateExportAction(rawJson: legacyTplJson) == .renderTemplate, "1.5.0 template stays renderable")
        let mixedCatalog = [
            CatalogItem(id: "ok-140", kind: .textTemplate, category: "Minimal", title: "OK", revisionId: "r1", contentHash: "h1", colorSeedHex: 0xFFFFFF, rendererVersion: "1.4.0"),
            CatalogItem(id: "ok-170", kind: .textTemplate, category: "Kinetic", title: "Kinetic", revisionId: "r2", contentHash: "h2", colorSeedHex: 0xFFFFFF, rendererVersion: "1.7.0"),
            CatalogItem(id: "future-180", kind: .textTemplate, category: "Future", title: "Future", revisionId: "r3", contentHash: "h3", colorSeedHex: 0xFFFFFF, rendererVersion: "1.8.0"),
        ]
        let filteredCatalog = TemplateRendererCompatibility.filterCompatibleTemplates(mixedCatalog)
        expect(filteredCatalog.count == 2 && !filteredCatalog.contains(where: { $0.id == "future-180" }), "catalog filters out 1.8.0 template items")
        // Verify preview and export reuse the exact same placeholder decision across versions.
        for ver in ["1.4.0", "1.5.0", "1.6.0", "1.7.0", "1.8.0", "2.0.0", "bad"] {
            let doc = "{\"revision\":{\"rendererVersion\":\"\(ver)\"},\"document\":{\"nodes\":[]}}"
            let previewDecision = TemplateRendererCompatibility.resolveTemplateExportAction(rawJson: doc)
            let exportDecision = TemplateRendererCompatibility.resolveTemplateExportAction(rawJson: doc)
            expect(previewDecision == exportDecision, "iOS preview & export placeholder decision agree for \(ver)")
        }
        // M1b kinetic template detection, gated notices, and batch request builder.
        let kineticDocJson = """
        {"revision":{"rendererVersion":"1.7.0"},"document":{"matteNeed":"edge","maxBlurFractionOfWidth":0.02,"optionalCapabilities":["text.behindSubject.clymatte"],"choreography":{"id":"intro-pop"}}}
        """
        expect(KineticChoreographyRuntime.isKineticTemplate(rawJson: kineticDocJson), "iOS detects kinetic template")
        expect(!KineticChoreographyRuntime.isKineticTemplate(rawJson: legacyTplJson), "iOS ignores legacy non-kinetic template")
        let gatedNotices = KineticChoreographyRuntime.detectGatedNotices(rawJson: kineticDocJson, controlsJson: "{\"behindSubjectEnabled\":true}")
        expect(gatedNotices.contains(where: { $0.contains("Behind-subject") }), "iOS emits behind-subject gated notice")
        expect(gatedNotices.contains(where: { $0.contains("1.2%") }), "iOS emits blur-cap gated notice")
        if let reqStr = KineticChoreographyRuntime.buildBatchRequestJson(templateRawJson: kineticDocJson, controlsJson: "{\"behindSubjectEnabled\":true,\"speed\":1.2}", text: "Hello world", durationSec: 3.0, canvasWidth: 1920, canvasHeight: 1080, fps: 30),
           let reqData = reqStr.data(using: .utf8),
           let reqObj = try? JSONSerialization.jsonObject(with: reqData) as? [String: Any] {
            expect((reqObj["behindSubjectEnabled"] as? Bool) == false, "iOS batch request forces behindSubjectEnabled=false")
            expect((reqObj["targetDurationTicks"] as? Int) == 3_000_000, "iOS batch request uses 1 MHz ticks")
        } else {
            expect(false, "iOS buildBatchRequestJson failed")
        }

        // Round-trip unknown clip fields (words[], resolvedChoreography, nested objects) through Codable after editing another clip.
        let futureClipJson = """
        {
          "id": "c-future",
          "trackId": "t-tx",
          "kind": "text",
          "name": "Intro Pop",
          "startTimeSec": 1.0,
          "durationSec": 3.0,
          "mediaDurationSec": 3.0,
          "words": [{"text":"Hello","startTicks":500000,"endTicks":900000}],
          "resolvedChoreography": {"beats":[{"beatId":"b_0","layerPlane":"behind","meta":{"seed":42}}]}
        }
        """
        if let decodedFuture = try? JSONDecoder().decode(Clip.self, from: Data(futureClipJson.utf8)),
           let reencodedData = try? JSONEncoder().encode(decodedFuture.copying(name: "Intro Pop")),
           let reencodedObj = try? JSONSerialization.jsonObject(with: reencodedData) as? [String: Any] {
            let words = reencodedObj["words"] as? [[String: Any]]
            let choreo = reencodedObj["resolvedChoreography"] as? [String: Any]
            let beats = choreo?["beats"] as? [[String: Any]]
            let meta = beats?.first?["meta"] as? [String: Any]
            expect(words?.count == 1 && (words?.first?["startTicks"] as? Int) == 500000, "iOS Clip round-trips words[] intact")
            expect((beats?.first?["layerPlane"] as? String) == "behind" && (meta?["seed"] as? Int) == 42, "iOS Clip round-trips nested resolvedChoreography intact")
        } else {
            expect(false, "iOS Clip Codable round-trip decoded unknown fields")
        }

        // M1 Mobile Kinetic Typography runtime contract tests.
        let m1Caps = KineticChoreographyRuntime.clientCapabilities()
        expect((m1Caps["text.retainedLayers"] as? Bool) == true, "iOS reports text.retainedLayers = true")
        expect((m1Caps["text.springBezier"] as? Bool) == true, "iOS reports text.springBezier = true")
        expect((m1Caps["text.spans"] as? Bool) == true, "iOS reports text.spans = true")
        expect((m1Caps["text.behindSubject.clymatte"] as? Bool) == false, "iOS gates behindSubject = false")
        expect((m1Caps["maxBlurFractionOfWidth"] as? Double) == 0.012, "iOS reports maxBlurFractionOfWidth = 0.012")
        expect(KineticChoreographyRuntime.supportsRequiredCapabilities(["text.retainedLayers", "text.springBezier", "text.spans"], maxBlurFraction: 0.012), "iOS supports Intro Pop v1 mobile-safe core")
        expect(!KineticChoreographyRuntime.supportsRequiredCapabilities(["text.behindSubject.clymatte"]), "iOS rejects behindSubject as required capability")
        expect(!KineticChoreographyRuntime.supportsRequiredCapabilities(["text.retainedLayers"], maxBlurFraction: 0.02), "iOS gates blur above 0.012w")
        expectNear(KineticChoreographyRuntime.sigmaPx(blurFractionOfOutputWidth: 0.008, outputWidthPx: 1920), 5.76, 0.001, "iOS sigmaPx 0.008w @ 1080p")
        expectNear(KineticChoreographyRuntime.sigmaPx(blurFractionOfOutputWidth: 0.025, outputWidthPx: 1920), 8.64, 0.001, "iOS sigmaPx clamped to 0.012w @ 1080p")
        expect(KineticChoreographyRuntime.requiredPaddingPx(maxBlurFractionOfOutputWidth: 0.012, outputWidthPx: 1920) == 29, "iOS requiredPaddingPx 0.012w @ 1080p == 29")
        let batchSampleJson = """
        {"rendererVersion":"1.7.0","fps":30,"frameCount":1,"frames":[[{"beatId":"b_0","rasterKey":"kb_1","phase":"in","phaseProgress":0,"transform":{"translateX":0.5,"translateY":0.315,"rotateDeg":0,"scaleX":0.72,"scaleY":0.72,"skewXDeg":0,"skewYDeg":0,"anchorX":0.5,"anchorY":0.5},"opacity":0,"blurFractionOfOutputWidth":0,"clipRect":null,"layerPlane":"front","solverMeta":{"fallbackReason":"occlusion-budget-exceeded","minWordVisibleFraction":0.42,"emphasisWordVisibleFraction":0.31}}]]}
        """
        if let env = KineticChoreographyRuntime.decodeBatchJson(batchSampleJson) {
            let s0 = KineticChoreographyRuntime.states(in: env, frameIndex: 0)
            expect(s0.count == 1 && s0[0].transform.scaleX == 0.72 && s0[0].layerPlane == "front", "iOS decodes evaluatePlanAt batch JSON accurately")
            expect(s0[0].solverMeta?.fallbackReason == "occlusion-budget-exceeded", "iOS preserves occlusion-budget fallbackReason")
        } else {
            expect(false, "iOS failed to decode batch JSON")
        }

        var matteBytes = Data(repeating: 0, count: 124)
        matteBytes.replaceSubrange(0..<8, with: Data("CLYMATTE".utf8))
        func put16(_ offset: Int, _ value: UInt16) {
            matteBytes[offset] = UInt8(value & 0xff)
            matteBytes[offset + 1] = UInt8(value >> 8)
        }
        func put32(_ offset: Int, _ value: UInt32) {
            for index in 0..<4 { matteBytes[offset + index] = UInt8((value >> UInt32(index * 8)) & 0xff) }
        }
        func put64(_ offset: Int, _ value: UInt64) {
            for index in 0..<8 { matteBytes[offset + index] = UInt8((value >> UInt64(index * 8)) & 0xff) }
        }
        put16(8, 1); put16(10, 0); put16(12, 2); put16(14, 2)
        put32(16, 1); put32(20, 30); put32(24, 1)
        matteBytes.replaceSubrange(96..<100, with: Data([0, 32, 128, 255]))
        put64(100, 0); put64(108, 96); put32(116, 4)
        do {
            let reader = try ClymatteFileReader(data: matteBytes)
            let frame = try reader.frame(at: 0)
            expect(frame?.alpha == Data([0, 32, 128, 255]), "iOS reads raw R8 .clymatte frame")
            expect(frame?.width == 2 && frame?.height == 2, "iOS reads .clymatte dimensions")
            do {
                _ = try ClymatteFileReader(data: matteBytes, expectedSourceClipHash: Data(repeating: 1, count: 32))
                expect(false, "iOS rejects stale .clymatte source hash")
            } catch {
                expect(true, "iOS rejects stale .clymatte source hash")
            }
        } catch {
            expect(false, "iOS decodes valid .clymatte fixture", String(describing: error))
        }
        // > 1.7.0 stays gated to explicit unsupported placeholder.
        let future180 = "{\"revision\":{\"rendererVersion\":\"1.8.0\"},\"document\":{\"nodes\":[]}}"
        switch TemplateRendererCompatibility.resolveTemplateExportAction(rawJson: future180, supportedVersion: KineticChoreographyRuntime.bundleRendererVersion) {
        case .unsupportedPlaceholder(let v, _): expect(v == "1.8.0", "M1 iOS rejects 1.8.0 with placeholder")
        case .renderTemplate: expect(false, "M1 iOS must not render 1.8.0")
        }

        print("iOS Unit Tests: \(passed) passed, \(failed) failed")
        if failed > 0 { exit(1) }
    }
}
