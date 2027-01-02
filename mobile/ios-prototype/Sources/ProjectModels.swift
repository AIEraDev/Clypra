import Foundation

/// Preserves arbitrary JSON values (objects, arrays, numbers, bools, strings, null)
/// for lossless round-tripping of unknown desktop/future `Clip` properties.
struct AnyCodableValue: Codable {
    let raw: Any

    init(_ raw: Any) {
        self.raw = raw
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() {
            raw = NSNull()
        } else if let b = try? c.decode(Bool.self) {
            raw = b
        } else if let i = try? c.decode(Int64.self) {
            raw = i
        } else if let d = try? c.decode(Double.self) {
            raw = d
        } else if let s = try? c.decode(String.self) {
            raw = s
        } else if let arr = try? c.decode([AnyCodableValue].self) {
            raw = arr.map(\.raw)
        } else if let dict = try? c.decode([String: AnyCodableValue].self) {
            raw = dict.mapValues(\.raw)
        } else {
            throw DecodingError.dataCorruptedError(in: c, debugDescription: "Unsupported JSON value")
        }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch raw {
        case is NSNull:
            try c.encodeNil()
        case let b as Bool:
            try c.encode(b)
        case let i as Int64:
            try c.encode(i)
        case let i as Int:
            try c.encode(i)
        case let d as Double:
            try c.encode(d)
        case let n as NSNumber:
            if CFGetTypeID(n) == CFBooleanGetTypeID() {
                try c.encode(n.boolValue)
            } else {
                try c.encode(n.doubleValue)
            }
        case let s as String:
            try c.encode(s)
        case let arr as [Any]:
            try c.encode(arr.map(AnyCodableValue.init))
        case let dict as [String: Any]:
            try c.encode(dict.mapValues(AnyCodableValue.init))
        default:
            try c.encodeNil()
        }
    }
}

enum TrackType: String, CaseIterable, Codable { case video, overlay, audio, text, caption, filter }
enum MediaKind: String, CaseIterable, Codable { case video, image, audio }
enum ClipKind: String, Codable { case video, image, audio, text, caption, filter }

struct Keyframe: Identifiable, Equatable, Codable {
    let id: String
    var timeOffsetSec: Double
    var property: String
    var value: Float
}

struct MediaAsset: Identifiable, Equatable {
    let id: String
    let name: String
    let kind: MediaKind
    let durationSec: Double
    let aspectLabel: String
    let colorSeedHex: UInt32
    var isCorrupt: Bool = false
    /// `nil` means the media stream has not been probed (legacy or generated assets).
    var hasAudio: Bool? = nil
}

/// Persistent per-project media bin entry mirroring desktop `MediaAsset` (`MediaTab.tsx`).
/// Stored separately from timeline clips so users can cut multiple ranges, inspect usage,
/// rename, or relink missing files without bloating the timeline.
struct ProjectMediaAsset: Identifiable, Equatable, Codable {
    let id: String
    var name: String
    var kind: MediaKind
    var durationSec: Double
    var aspectLabel: String = "9:16"
    var colorSeedHex: UInt32 = 0x28477F
    var isMissing: Bool = false
    /// Optional for backward compatibility with projects saved before stream probing.
    var hasAudio: Bool? = nil
}

struct Track: Identifiable, Equatable, Codable {
    let id: String
    let type: TrackType
    var name: String
    var index: Int
    var muted: Bool = false
    var locked: Bool = false
    /// Optional so legacy saved projects decode cleanly without losing data.
    var hidden: Bool? = nil

    var isHidden: Bool { hidden ?? false }
}

struct Clip: Identifiable, Equatable, Codable {
    let id: String
    var trackId: String
    var mediaAssetId: String?
    var kind: ClipKind
    var name: String
    var startTimeSec: Double
    var durationSec: Double
    var trimStartSec: Double = 0.0
    var mediaDurationSec: Double
    var speed: Float = 1.0
    var volume: Float = 1.0
    var opacity: Float = 1.0
    var scale: Float = 1.0
    var offsetX: Float = 0.0
    var offsetY: Float = 0.0
    var rotationDeg: Float = 0.0
    var flipX: Bool = false
    var flipY: Bool = false
    var blendMode: String = "Normal"
    var fitMode: String = "Fit"
    var colorSeedHex: UInt32 = 0x28477F
    var aspectLabel: String = "9:16"
    var textContent: String = ""
    var textStyle: String = "Plain"
    var textColorHex: UInt32? = nil
    var textBgEnabled: Bool? = nil
    var textFontSize: Float? = nil
    var textAlign: String? = nil
    var textEffectStyle: String? = nil
    var textSubtitle: String? = nil
    var textTemplateId: String? = nil
    var textTemplateSpecJson: String? = nil
    var textTemplateControlsJson: String? = nil
    var textEffectSpecJson: String? = nil
    var captionStyleJson: String? = nil
    var captionWordsJson: String? = nil
    var textValign: String? = nil
    var textLetterSpacing: Float? = nil
    var textStrokeWidth: Float? = nil
    var textStrokeColorHex: UInt32? = nil
    var textBgOpacity: Float? = nil
    var textBgRadius: Float? = nil
    var animInId: String? = nil
    var animInDuration: Float? = nil
    var animOutId: String? = nil
    var animOutDuration: Float? = nil
    var animLoopId: String? = nil
    var animLoopSpeed: Float? = nil
    var fadeInSec: Float? = nil
    var fadeOutSec: Float? = nil
    var pan: Float? = nil
    var filterPreset: String = "None"
    var filterIntensity: Float? = nil
    var exposure: Float = 0.0
    var contrast: Float = 1.0
    var saturation: Float = 1.0
    var temperature: Float? = nil
    var tint: Float? = nil
    var brightness: Float? = nil
    var vignette: Float? = nil
    var grainIntensity: Float? = nil
    var effectKind: String = "None"
    var bodyEffectKind: String? = nil
    var transitionAfter: String? = nil
    var transitionDurationSec: Double? = nil
    var catalogRevisionId: String? = nil
    var catalogContentHash: String? = nil
    var keyframes: [Keyframe] = []
    var isMissing: Bool = false
    /// Raw JSON object holding any unrecognized desktop/future clip fields
    /// (e.g. `words`, `resolvedChoreography`, `overrides`) so open→edit→save round-trips losslessly.
    var extraFieldsJson: String? = nil

    private struct DynamicKey: CodingKey {
        var stringValue: String
        var intValue: Int? { nil }
        init?(stringValue: String) { self.stringValue = stringValue }
        init?(intValue: Int) { return nil }
    }

    private enum CodingKeys: String, CodingKey, CaseIterable {
        case id, trackId, mediaAssetId, kind, name, startTimeSec, durationSec, trimStartSec, mediaDurationSec
        case speed, volume, opacity, scale, offsetX, offsetY, rotationDeg, flipX, flipY, blendMode, fitMode
        case colorSeedHex, aspectLabel, textContent, textStyle, textColorHex, textBgEnabled, textFontSize
        case textAlign, textEffectStyle, textSubtitle, textTemplateId, textTemplateSpecJson, textTemplateControlsJson
        case textEffectSpecJson, captionStyleJson, captionWordsJson, textValign, textLetterSpacing, textStrokeWidth, textStrokeColorHex
        case textBgOpacity, textBgRadius, animInId, animInDuration, animOutId, animOutDuration, animLoopId
        case animLoopSpeed, fadeInSec, fadeOutSec, pan, filterPreset, filterIntensity, exposure, contrast
        case saturation, temperature, tint, brightness, vignette, grainIntensity, effectKind, bodyEffectKind
        case transitionAfter, transitionDurationSec, catalogRevisionId, catalogContentHash, keyframes, isMissing
    }

    init(
        id: String, trackId: String, mediaAssetId: String? = nil, kind: ClipKind, name: String,
        startTimeSec: Double, durationSec: Double, trimStartSec: Double = 0.0, mediaDurationSec: Double,
        speed: Float = 1.0, volume: Float = 1.0, opacity: Float = 1.0, scale: Float = 1.0,
        offsetX: Float = 0.0, offsetY: Float = 0.0, rotationDeg: Float = 0.0, flipX: Bool = false, flipY: Bool = false,
        blendMode: String = "Normal", fitMode: String = "Fit", colorSeedHex: UInt32 = 0x28477F, aspectLabel: String = "9:16",
        textContent: String = "", textStyle: String = "Plain", textColorHex: UInt32? = nil, textBgEnabled: Bool? = nil,
        textFontSize: Float? = nil, textAlign: String? = nil, textEffectStyle: String? = nil, textSubtitle: String? = nil,
        textTemplateId: String? = nil, textTemplateSpecJson: String? = nil, textTemplateControlsJson: String? = nil,
        textEffectSpecJson: String? = nil, captionStyleJson: String? = nil, captionWordsJson: String? = nil, textValign: String? = nil,
        textLetterSpacing: Float? = nil, textStrokeWidth: Float? = nil, textStrokeColorHex: UInt32? = nil,
        textBgOpacity: Float? = nil, textBgRadius: Float? = nil, animInId: String? = nil, animInDuration: Float? = nil,
        animOutId: String? = nil, animOutDuration: Float? = nil, animLoopId: String? = nil, animLoopSpeed: Float? = nil,
        fadeInSec: Float? = nil, fadeOutSec: Float? = nil, pan: Float? = nil, filterPreset: String = "None",
        filterIntensity: Float? = nil, exposure: Float = 0.0, contrast: Float = 1.0, saturation: Float = 1.0,
        temperature: Float? = nil, tint: Float? = nil, brightness: Float? = nil, vignette: Float? = nil,
        grainIntensity: Float? = nil, effectKind: String = "None", bodyEffectKind: String? = nil,
        transitionAfter: String? = nil, transitionDurationSec: Double? = nil, catalogRevisionId: String? = nil, catalogContentHash: String? = nil,
        keyframes: [Keyframe] = [], isMissing: Bool = false, extraFieldsJson: String? = nil
    ) {
        self.id = id; self.trackId = trackId; self.mediaAssetId = mediaAssetId; self.kind = kind; self.name = name
        self.startTimeSec = startTimeSec; self.durationSec = durationSec; self.trimStartSec = trimStartSec; self.mediaDurationSec = mediaDurationSec
        self.speed = speed; self.volume = volume; self.opacity = opacity; self.scale = scale
        self.offsetX = offsetX; self.offsetY = offsetY; self.rotationDeg = rotationDeg; self.flipX = flipX; self.flipY = flipY
        self.blendMode = blendMode; self.fitMode = fitMode; self.colorSeedHex = colorSeedHex; self.aspectLabel = aspectLabel
        self.textContent = textContent; self.textStyle = textStyle; self.textColorHex = textColorHex; self.textBgEnabled = textBgEnabled
        self.textFontSize = textFontSize; self.textAlign = textAlign; self.textEffectStyle = textEffectStyle; self.textSubtitle = textSubtitle
        self.textTemplateId = textTemplateId; self.textTemplateSpecJson = textTemplateSpecJson; self.textTemplateControlsJson = textTemplateControlsJson
        self.textEffectSpecJson = textEffectSpecJson; self.captionStyleJson = captionStyleJson; self.captionWordsJson = captionWordsJson; self.textValign = textValign
        self.textLetterSpacing = textLetterSpacing; self.textStrokeWidth = textStrokeWidth; self.textStrokeColorHex = textStrokeColorHex
        self.textBgOpacity = textBgOpacity; self.textBgRadius = textBgRadius; self.animInId = animInId; self.animInDuration = animInDuration
        self.animOutId = animOutId; self.animOutDuration = animOutDuration; self.animLoopId = animLoopId; self.animLoopSpeed = animLoopSpeed
        self.fadeInSec = fadeInSec; self.fadeOutSec = fadeOutSec; self.pan = pan; self.filterPreset = filterPreset
        self.filterIntensity = filterIntensity; self.exposure = exposure; self.contrast = contrast; self.saturation = saturation
        self.temperature = temperature; self.tint = tint; self.brightness = brightness; self.vignette = vignette
        self.grainIntensity = grainIntensity; self.effectKind = effectKind; self.bodyEffectKind = bodyEffectKind
        self.transitionAfter = transitionAfter; self.transitionDurationSec = transitionDurationSec; self.catalogRevisionId = catalogRevisionId; self.catalogContentHash = catalogContentHash
        self.keyframes = keyframes; self.isMissing = isMissing; self.extraFieldsJson = extraFieldsJson
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        trackId = try c.decode(String.self, forKey: .trackId)
        mediaAssetId = try c.decodeIfPresent(String.self, forKey: .mediaAssetId)
        kind = try c.decode(ClipKind.self, forKey: .kind)
        name = try c.decode(String.self, forKey: .name)
        startTimeSec = try c.decode(Double.self, forKey: .startTimeSec)
        durationSec = try c.decode(Double.self, forKey: .durationSec)
        trimStartSec = try c.decodeIfPresent(Double.self, forKey: .trimStartSec) ?? 0.0
        mediaDurationSec = try c.decode(Double.self, forKey: .mediaDurationSec)
        speed = try c.decodeIfPresent(Float.self, forKey: .speed) ?? 1.0
        volume = try c.decodeIfPresent(Float.self, forKey: .volume) ?? 1.0
        opacity = try c.decodeIfPresent(Float.self, forKey: .opacity) ?? 1.0
        scale = try c.decodeIfPresent(Float.self, forKey: .scale) ?? 1.0
        offsetX = try c.decodeIfPresent(Float.self, forKey: .offsetX) ?? 0.0
        offsetY = try c.decodeIfPresent(Float.self, forKey: .offsetY) ?? 0.0
        rotationDeg = try c.decodeIfPresent(Float.self, forKey: .rotationDeg) ?? 0.0
        flipX = try c.decodeIfPresent(Bool.self, forKey: .flipX) ?? false
        flipY = try c.decodeIfPresent(Bool.self, forKey: .flipY) ?? false
        blendMode = try c.decodeIfPresent(String.self, forKey: .blendMode) ?? "Normal"
        fitMode = try c.decodeIfPresent(String.self, forKey: .fitMode) ?? "Fit"
        colorSeedHex = try c.decodeIfPresent(UInt32.self, forKey: .colorSeedHex) ?? 0x28477F
        aspectLabel = try c.decodeIfPresent(String.self, forKey: .aspectLabel) ?? "9:16"
        textContent = try c.decodeIfPresent(String.self, forKey: .textContent) ?? ""
        textStyle = try c.decodeIfPresent(String.self, forKey: .textStyle) ?? "Plain"
        textColorHex = try c.decodeIfPresent(UInt32.self, forKey: .textColorHex)
        textBgEnabled = try c.decodeIfPresent(Bool.self, forKey: .textBgEnabled)
        textFontSize = try c.decodeIfPresent(Float.self, forKey: .textFontSize)
        textAlign = try c.decodeIfPresent(String.self, forKey: .textAlign)
        textEffectStyle = try c.decodeIfPresent(String.self, forKey: .textEffectStyle)
        textSubtitle = try c.decodeIfPresent(String.self, forKey: .textSubtitle)
        textTemplateId = try c.decodeIfPresent(String.self, forKey: .textTemplateId)
        textTemplateSpecJson = try c.decodeIfPresent(String.self, forKey: .textTemplateSpecJson)
        textTemplateControlsJson = try c.decodeIfPresent(String.self, forKey: .textTemplateControlsJson)
        textEffectSpecJson = try c.decodeIfPresent(String.self, forKey: .textEffectSpecJson)
        captionStyleJson = try c.decodeIfPresent(String.self, forKey: .captionStyleJson)
        captionWordsJson = try c.decodeIfPresent(String.self, forKey: .captionWordsJson)
        textValign = try c.decodeIfPresent(String.self, forKey: .textValign)
        textLetterSpacing = try c.decodeIfPresent(Float.self, forKey: .textLetterSpacing)
        textStrokeWidth = try c.decodeIfPresent(Float.self, forKey: .textStrokeWidth)
        textStrokeColorHex = try c.decodeIfPresent(UInt32.self, forKey: .textStrokeColorHex)
        textBgOpacity = try c.decodeIfPresent(Float.self, forKey: .textBgOpacity)
        textBgRadius = try c.decodeIfPresent(Float.self, forKey: .textBgRadius)
        animInId = try c.decodeIfPresent(String.self, forKey: .animInId)
        animInDuration = try c.decodeIfPresent(Float.self, forKey: .animInDuration)
        animOutId = try c.decodeIfPresent(String.self, forKey: .animOutId)
        animOutDuration = try c.decodeIfPresent(Float.self, forKey: .animOutDuration)
        animLoopId = try c.decodeIfPresent(String.self, forKey: .animLoopId)
        animLoopSpeed = try c.decodeIfPresent(Float.self, forKey: .animLoopSpeed)
        fadeInSec = try c.decodeIfPresent(Float.self, forKey: .fadeInSec)
        fadeOutSec = try c.decodeIfPresent(Float.self, forKey: .fadeOutSec)
        pan = try c.decodeIfPresent(Float.self, forKey: .pan)
        filterPreset = try c.decodeIfPresent(String.self, forKey: .filterPreset) ?? "None"
        filterIntensity = try c.decodeIfPresent(Float.self, forKey: .filterIntensity)
        exposure = try c.decodeIfPresent(Float.self, forKey: .exposure) ?? 0.0
        contrast = try c.decodeIfPresent(Float.self, forKey: .contrast) ?? 1.0
        saturation = try c.decodeIfPresent(Float.self, forKey: .saturation) ?? 1.0
        temperature = try c.decodeIfPresent(Float.self, forKey: .temperature)
        tint = try c.decodeIfPresent(Float.self, forKey: .tint)
        brightness = try c.decodeIfPresent(Float.self, forKey: .brightness)
        vignette = try c.decodeIfPresent(Float.self, forKey: .vignette)
        grainIntensity = try c.decodeIfPresent(Float.self, forKey: .grainIntensity)
        effectKind = try c.decodeIfPresent(String.self, forKey: .effectKind) ?? "None"
        bodyEffectKind = try c.decodeIfPresent(String.self, forKey: .bodyEffectKind)
        transitionAfter = try c.decodeIfPresent(String.self, forKey: .transitionAfter)
        transitionDurationSec = try c.decodeIfPresent(Double.self, forKey: .transitionDurationSec)
        catalogRevisionId = try c.decodeIfPresent(String.self, forKey: .catalogRevisionId)
        catalogContentHash = try c.decodeIfPresent(String.self, forKey: .catalogContentHash)
        keyframes = try c.decodeIfPresent([Keyframe].self, forKey: .keyframes) ?? []
        isMissing = try c.decodeIfPresent(Bool.self, forKey: .isMissing) ?? false

        let known = Set(CodingKeys.allCases.map(\.rawValue))
        let dyn = try decoder.container(keyedBy: DynamicKey.self)
        var extras: [String: Any] = [:]
        for key in dyn.allKeys where !known.contains(key.stringValue) {
            if let val = try? dyn.decode(AnyCodableValue.self, forKey: key) {
                extras[key.stringValue] = val.raw
            }
        }
        if !extras.isEmpty, let data = try? JSONSerialization.data(withJSONObject: extras, options: [.sortedKeys]) {
            extraFieldsJson = String(data: data, encoding: .utf8)
        } else {
            extraFieldsJson = nil
        }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id); try c.encode(trackId, forKey: .trackId)
        try c.encodeIfPresent(mediaAssetId, forKey: .mediaAssetId)
        try c.encode(kind, forKey: .kind); try c.encode(name, forKey: .name)
        try c.encode(startTimeSec, forKey: .startTimeSec); try c.encode(durationSec, forKey: .durationSec)
        try c.encode(trimStartSec, forKey: .trimStartSec); try c.encode(mediaDurationSec, forKey: .mediaDurationSec)
        try c.encode(speed, forKey: .speed); try c.encode(volume, forKey: .volume)
        try c.encode(opacity, forKey: .opacity); try c.encode(scale, forKey: .scale)
        try c.encode(offsetX, forKey: .offsetX); try c.encode(offsetY, forKey: .offsetY)
        try c.encode(rotationDeg, forKey: .rotationDeg); try c.encode(flipX, forKey: .flipX); try c.encode(flipY, forKey: .flipY)
        try c.encode(blendMode, forKey: .blendMode); try c.encode(fitMode, forKey: .fitMode)
        try c.encode(colorSeedHex, forKey: .colorSeedHex); try c.encode(aspectLabel, forKey: .aspectLabel)
        try c.encode(textContent, forKey: .textContent); try c.encode(textStyle, forKey: .textStyle)
        try c.encodeIfPresent(textColorHex, forKey: .textColorHex); try c.encodeIfPresent(textBgEnabled, forKey: .textBgEnabled)
        try c.encodeIfPresent(textFontSize, forKey: .textFontSize); try c.encodeIfPresent(textAlign, forKey: .textAlign)
        try c.encodeIfPresent(textEffectStyle, forKey: .textEffectStyle); try c.encodeIfPresent(textSubtitle, forKey: .textSubtitle)
        try c.encodeIfPresent(textTemplateId, forKey: .textTemplateId); try c.encodeIfPresent(textTemplateSpecJson, forKey: .textTemplateSpecJson)
        try c.encodeIfPresent(textTemplateControlsJson, forKey: .textTemplateControlsJson); try c.encodeIfPresent(textEffectSpecJson, forKey: .textEffectSpecJson)
        try c.encodeIfPresent(captionStyleJson, forKey: .captionStyleJson); try c.encodeIfPresent(captionWordsJson, forKey: .captionWordsJson); try c.encodeIfPresent(textValign, forKey: .textValign)
        try c.encodeIfPresent(textLetterSpacing, forKey: .textLetterSpacing); try c.encodeIfPresent(textStrokeWidth, forKey: .textStrokeWidth)
        try c.encodeIfPresent(textStrokeColorHex, forKey: .textStrokeColorHex); try c.encodeIfPresent(textBgOpacity, forKey: .textBgOpacity)
        try c.encodeIfPresent(textBgRadius, forKey: .textBgRadius); try c.encodeIfPresent(animInId, forKey: .animInId)
        try c.encodeIfPresent(animInDuration, forKey: .animInDuration); try c.encodeIfPresent(animOutId, forKey: .animOutId)
        try c.encodeIfPresent(animOutDuration, forKey: .animOutDuration); try c.encodeIfPresent(animLoopId, forKey: .animLoopId)
        try c.encodeIfPresent(animLoopSpeed, forKey: .animLoopSpeed); try c.encodeIfPresent(fadeInSec, forKey: .fadeInSec)
        try c.encodeIfPresent(fadeOutSec, forKey: .fadeOutSec); try c.encodeIfPresent(pan, forKey: .pan)
        try c.encode(filterPreset, forKey: .filterPreset); try c.encodeIfPresent(filterIntensity, forKey: .filterIntensity)
        try c.encode(exposure, forKey: .exposure); try c.encode(contrast, forKey: .contrast); try c.encode(saturation, forKey: .saturation)
        try c.encodeIfPresent(temperature, forKey: .temperature); try c.encodeIfPresent(tint, forKey: .tint)
        try c.encodeIfPresent(brightness, forKey: .brightness); try c.encodeIfPresent(vignette, forKey: .vignette)
        try c.encodeIfPresent(grainIntensity, forKey: .grainIntensity); try c.encode(effectKind, forKey: .effectKind)
        try c.encodeIfPresent(bodyEffectKind, forKey: .bodyEffectKind); try c.encodeIfPresent(transitionAfter, forKey: .transitionAfter); try c.encodeIfPresent(transitionDurationSec, forKey: .transitionDurationSec)
        try c.encodeIfPresent(catalogRevisionId, forKey: .catalogRevisionId); try c.encodeIfPresent(catalogContentHash, forKey: .catalogContentHash)
        try c.encode(keyframes, forKey: .keyframes); try c.encode(isMissing, forKey: .isMissing)

        if let raw = extraFieldsJson, let data = raw.data(using: .utf8),
           let dict = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            var dyn = encoder.container(keyedBy: DynamicKey.self)
            for (k, v) in dict {
                if let key = DynamicKey(stringValue: k) {
                    try dyn.encode(AnyCodableValue(v), forKey: key)
                }
            }
        }
    }

    var effectiveFilterIntensity: Float {
        max(0.0, min(1.0, filterIntensity ?? 1.0))
    }

    /// Lossless copy helper preserving ALL clip properties across split, duplicate, and follow edits.
    func copying(
        id: String? = nil,
        trackId: String? = nil,
        name: String? = nil,
        startTimeSec: Double? = nil,
        durationSec: Double? = nil,
        trimStartSec: Double? = nil,
        scale: Float? = nil,
        keyframes: [Keyframe]? = nil
    ) -> Clip {
        return Clip(
            id: id ?? self.id,
            trackId: trackId ?? self.trackId,
            mediaAssetId: self.mediaAssetId,
            kind: self.kind,
            name: name ?? self.name,
            startTimeSec: startTimeSec ?? self.startTimeSec,
            durationSec: durationSec ?? self.durationSec,
            trimStartSec: trimStartSec ?? self.trimStartSec,
            mediaDurationSec: self.mediaDurationSec,
            speed: self.speed,
            volume: self.volume,
            opacity: self.opacity,
            scale: scale ?? self.scale,
            offsetX: self.offsetX,
            offsetY: self.offsetY,
            rotationDeg: self.rotationDeg,
            flipX: self.flipX,
            flipY: self.flipY,
            blendMode: self.blendMode,
            fitMode: self.fitMode,
            colorSeedHex: self.colorSeedHex,
            aspectLabel: self.aspectLabel,
            textContent: self.textContent,
            textStyle: self.textStyle,
            textColorHex: self.textColorHex,
            textBgEnabled: self.textBgEnabled,
            textFontSize: self.textFontSize,
            textAlign: self.textAlign,
            textEffectStyle: self.textEffectStyle,
            textSubtitle: self.textSubtitle,
            textTemplateId: self.textTemplateId,
            textTemplateSpecJson: self.textTemplateSpecJson,
            textTemplateControlsJson: self.textTemplateControlsJson,
            textEffectSpecJson: self.textEffectSpecJson,
            captionStyleJson: self.captionStyleJson,
            captionWordsJson: self.captionWordsJson,
            textValign: self.textValign,
            textLetterSpacing: self.textLetterSpacing,
            textStrokeWidth: self.textStrokeWidth,
            textStrokeColorHex: self.textStrokeColorHex,
            textBgOpacity: self.textBgOpacity,
            textBgRadius: self.textBgRadius,
            animInId: self.animInId,
            animInDuration: self.animInDuration,
            animOutId: self.animOutId,
            animOutDuration: self.animOutDuration,
            animLoopId: self.animLoopId,
            animLoopSpeed: self.animLoopSpeed,
            fadeInSec: self.fadeInSec,
            fadeOutSec: self.fadeOutSec,
            pan: self.pan,
            filterPreset: self.filterPreset,
            filterIntensity: self.filterIntensity,
            exposure: self.exposure,
            contrast: self.contrast,
            saturation: self.saturation,
            temperature: self.temperature,
            tint: self.tint,
            brightness: self.brightness,
            vignette: self.vignette,
            grainIntensity: self.grainIntensity,
            effectKind: self.effectKind,
            bodyEffectKind: self.bodyEffectKind,
            transitionAfter: self.transitionAfter,
            transitionDurationSec: self.transitionDurationSec,
            catalogRevisionId: self.catalogRevisionId,
            catalogContentHash: self.catalogContentHash,
            keyframes: keyframes ?? self.keyframes,
            isMissing: self.isMissing,
            extraFieldsJson: self.extraFieldsJson
        )
    }
}

/// Formats persisted project edit timestamps into concise human-readable relative labels
/// with clock-skew, invalid-epoch, midnight-boundary, and multi-year validation.
enum ProjectTimestampFormatter {
    static let minuteMs: Int64 = 60_000
    static let hourMs: Int64 = 3_600_000
    static let sixHoursMs: Int64 = 6 * 3_600_000

    static func nowEpochMs() -> Int64 {
        Int64(Date().timeIntervalSince1970 * 1000.0)
    }

    static func relativeLabel(
        updatedAtEpochMs: Int64?,
        nowEpochMs: Int64 = nowEpochMs(),
        fallbackLabel: String = "Saved",
        timeZone: TimeZone = .current,
        locale: Locale = Locale(identifier: "en_US_POSIX")
    ) -> String {
        guard let ts = updatedAtEpochMs, ts > 0 else {
            let trimmed = fallbackLabel.trimmingCharacters(in: .whitespacesAndNewlines)
            return trimmed.isEmpty ? "Saved" : trimmed
        }
        let deltaMs = nowEpochMs - ts
        if deltaMs < 0 { return "Just now" }
        if deltaMs < minuteMs { return "Just now" }
        if deltaMs < hourMs { return "\(deltaMs / minuteMs)m ago" }
        if deltaMs < sixHoursMs { return "\(deltaMs / hourMs)h ago" }

        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = timeZone
        let updatedDate = Date(timeIntervalSince1970: Double(ts) / 1000.0)
        let nowDate = Date(timeIntervalSince1970: Double(nowEpochMs) / 1000.0)
        let startUpdated = cal.startOfDay(for: updatedDate)
        let startNow = cal.startOfDay(for: nowDate)
        let dayDiff = cal.dateComponents([.day], from: startUpdated, to: startNow).day ?? 0

        if dayDiff <= 0 {
            return "\(max(1, deltaMs / hourMs))h ago"
        }
        if dayDiff == 1 {
            return "Yesterday"
        }
        if dayDiff < 7 {
            return "\(dayDiff)d ago"
        }
        let df = DateFormatter()
        df.calendar = cal
        df.timeZone = timeZone
        df.locale = locale
        let sameYear = cal.component(.year, from: updatedDate) == cal.component(.year, from: nowDate)
        df.dateFormat = sameYear ? "MMM d" : "MMM d, yyyy"
        return df.string(from: updatedDate)
    }
}

struct Project: Identifiable, Equatable, Codable {
    let id: String
    var name: String
    var aspectRatio: String
    var width: Int
    var height: Int
    var fps: Int = 30
    var tracks: [Track]
    var clips: [Clip]
    var updatedAtLabel: String
    /// Real Unix epoch milliseconds of the last user mutation; optional for legacy JSON migration.
    var updatedAtEpochMs: Int64? = nil
    var hasCrashDraft: Bool = false
    /// Optional so legacy `clypra_state.json` payloads decode cleanly without data loss.
    var mediaAssets: [ProjectMediaAsset]? = nil

    func displayUpdatedAt(nowEpochMs: Int64 = ProjectTimestampFormatter.nowEpochMs()) -> String {
        ProjectTimestampFormatter.relativeLabel(
            updatedAtEpochMs: updatedAtEpochMs,
            nowEpochMs: nowEpochMs,
            fallbackLabel: updatedAtLabel
        )
    }

    var totalDurationSec: Double {
        clips.map { $0.startTimeSec + $0.durationSec }.max() ?? 0.0
    }

    var missingAssetCount: Int {
        clips.filter { $0.isMissing }.count
    }

    /// Unified project bin combining explicit bin entries with any legacy clips' source media.
    var resolvedBinAssets: [ProjectMediaAsset] {
        var result = mediaAssets ?? []
        var seen = Set(result.map { $0.id })
        for clip in clips {
            guard let id = clip.mediaAssetId, !id.isEmpty, !seen.contains(id) else { continue }
            guard clip.kind == .video || clip.kind == .image || clip.kind == .audio else { continue }
            seen.insert(id)
            let mKind: MediaKind = clip.kind == .audio ? .audio : (clip.kind == .image ? .image : .video)
            result.append(
                ProjectMediaAsset(
                    id: id,
                    name: clip.name,
                    kind: mKind,
                    durationSec: max(0.3, clip.mediaDurationSec),
                    aspectLabel: clip.aspectLabel,
                    colorSeedHex: clip.colorSeedHex,
                    isMissing: clip.isMissing,
                    hasAudio: clip.kind == .audio ? true : nil
                )
            )
        }
        return result
    }
}

struct EditCommand: Identifiable {
    let id: String
    let label: String
    let timestampLabel: String
    let beforeTracks: [Track]
    let beforeClips: [Clip]
    let afterTracks: [Track]
    let afterClips: [Clip]
}

struct ExportConfig: Equatable {
    var resolution: String = "1080p"
    var fps: Int = 30
    var quality: String = "High"
    var codec: String = "h264" // "h264" | "hevc"
    var customFileName: String = ""
    var estimatedSizeMb: Int {
        let base = resolution == "4K" ? 186 : (resolution == "1080p" ? 64 : 28)
        let codecFactor = codec.lowercased() == "hevc" ? 0.68 : 1.0
        return max(1, Int((Double(base * (fps == 60 ? 2 : 1)) * codecFactor).rounded()))
    }
}

struct DebugScenario {
    var exportShouldFail: Bool = false
    var permissionsGranted: Bool = true
    var limitedPhotoAccess: Bool = false
    var isOnline: Bool = true
    var lowBattery: Bool = false
    var slowLoad: Bool = false
    var showFrameHud: Bool = false
    var reduceMotion: Bool = false
    var hapticsEnabled: Bool = true
    var magneticSnapEnabled: Bool = true
}

enum DummyFixtures {
    static let mediaLibrary: [MediaAsset] = [
        MediaAsset(id: "m1", name: "Morning_Espresso_9x16.mp4", kind: .video, durationSec: 8.0, aspectLabel: "9:16", colorSeedHex: 0x335B8E),
        MediaAsset(id: "m2", name: "City_Walk_Drone_16x9.mp4", kind: .video, durationSec: 12.0, aspectLabel: "16:9", colorSeedHex: 0x2E6E65),
        MediaAsset(id: "m3", name: "Portrait_Studio_Photo.jpg", kind: .image, durationSec: 3.0, aspectLabel: "9:16", colorSeedHex: 0x7A4B7E),
        MediaAsset(id: "m4", name: "Product_Unboxing_9x16.mp4", kind: .video, durationSec: 10.0, aspectLabel: "9:16", colorSeedHex: 0x3C6E91),
        MediaAsset(id: "m5", name: "Studio_Broll_Overlay.mp4", kind: .video, durationSec: 6.0, aspectLabel: "16:9", colorSeedHex: 0x56428A),
        MediaAsset(id: "m6", name: "Logo_Badge_Transparent.png", kind: .image, durationSec: 4.0, aspectLabel: "1:1", colorSeedHex: 0x2B6F84),
        MediaAsset(id: "m7", name: "LoFi_Warm_Beat.mp3", kind: .audio, durationSec: 45.0, aspectLabel: "Audio", colorSeedHex: 0x1F6A59),
        MediaAsset(id: "m8", name: "Upbeat_Synth_Intro.wav", kind: .audio, durationSec: 28.0, aspectLabel: "Audio", colorSeedHex: 0x235C4F),
        MediaAsset(id: "m9", name: "Whoosh_Transition_SFX.mp3", kind: .audio, durationSec: 2.0, aspectLabel: "Audio", colorSeedHex: 0x194D42),
        MediaAsset(id: "m10", name: "Corrupted_Camera_Clip.mov", kind: .video, durationSec: 0.0, aspectLabel: "9:16", colorSeedHex: 0x7A2E2E, isCorrupt: true)
    ]

    static func emptyProject() -> Project {
        Project(
            id: "proj-empty", name: "Untitled Draft", aspectRatio: "9:16", width: 1080, height: 1920,
            tracks: [Track(id: "t-v0", type: .video, name: "Main Video", index: 0)],
            clips: [], updatedAtLabel: "Just now"
        )
    }

    static func shortProject() -> Project {
        Project(
            id: "proj-short", name: "Weekend Coffee Vlog", aspectRatio: "9:16", width: 1080, height: 1920,
            tracks: [
                Track(id: "t-v0", type: .video, name: "Main Video", index: 0),
                Track(id: "t-txt", type: .text, name: "Text", index: 1),
                Track(id: "t-aud", type: .audio, name: "Audio", index: 2)
            ],
            clips: [
                Clip(id: "c1", trackId: "t-v0", mediaAssetId: "m1", kind: .video, name: "Morning_Espresso_9x16.mp4", startTimeSec: 0, durationSec: 6.5, mediaDurationSec: 8.0, colorSeedHex: 0x335B8E, aspectLabel: "9:16"),
                Clip(id: "c2", trackId: "t-v0", mediaAssetId: "m3", kind: .image, name: "Portrait_Studio_Photo.jpg", startTimeSec: 6.5, durationSec: 3.5, mediaDurationSec: 3.5, colorSeedHex: 0x7A4B7E, aspectLabel: "9:16"),
                Clip(id: "c3", trackId: "t-txt", mediaAssetId: nil, kind: .text, name: "Sunday Ritual", startTimeSec: 1.0, durationSec: 4.0, mediaDurationSec: 4.0, colorSeedHex: 0x5C3D1E, textContent: "Sunday Ritual", textStyle: "Bold Title"),
                Clip(id: "c4", trackId: "t-aud", mediaAssetId: "m7", kind: .audio, name: "LoFi_Warm_Beat.mp3", startTimeSec: 0.0, durationSec: 10.0, mediaDurationSec: 45.0, volume: 0.7, colorSeedHex: 0x194D42)
            ],
            updatedAtLabel: "12m ago", hasCrashDraft: false
        )
    }

    static func longMultitrackProject() -> Project {
        Project(
            id: "proj-long", name: "Product Launch Cut (Multi-Track)", aspectRatio: "16:9", width: 1920, height: 1080,
            tracks: [
                Track(id: "t-v0", type: .video, name: "Main Video", index: 0),
                Track(id: "t-ov1", type: .overlay, name: "Overlay 1", index: 1),
                Track(id: "t-txt", type: .text, name: "Titles", index: 2),
                Track(id: "t-cap", type: .caption, name: "Captions", index: 3),
                Track(id: "t-aud", type: .audio, name: "Music & VO", index: 4)
            ],
            clips: [
                Clip(id: "l1", trackId: "t-v0", mediaAssetId: "m2", kind: .video, name: "City_Walk_Drone_16x9.mp4", startTimeSec: 0, durationSec: 12, mediaDurationSec: 12, colorSeedHex: 0x2E6E65, aspectLabel: "16:9", filterPreset: "Cinematic"),
                Clip(id: "l2", trackId: "t-v0", mediaAssetId: "m4", kind: .video, name: "Product_Unboxing_9x16.mp4", startTimeSec: 12, durationSec: 10, mediaDurationSec: 10, colorSeedHex: 0x3C6E91, aspectLabel: "9:16"),
                Clip(id: "l5", trackId: "t-ov1", mediaAssetId: "m5", kind: .video, name: "Studio_Broll_Overlay.mp4", startTimeSec: 3, durationSec: 6, mediaDurationSec: 6, scale: 0.55, colorSeedHex: 0x56428A, aspectLabel: "16:9", keyframes: [Keyframe(id: "kf1", timeOffsetSec: 0, property: "scale", value: 0.45)]),
                Clip(id: "l7", trackId: "t-txt", mediaAssetId: nil, kind: .text, name: "Meet Clypra Mobile", startTimeSec: 0.5, durationSec: 4.5, mediaDurationSec: 4.5, colorSeedHex: 0x5C3D1E, textContent: "Meet Clypra Mobile", textStyle: "Bold Title"),
                Clip(id: "l9", trackId: "t-cap", mediaAssetId: nil, kind: .caption, name: "Welcome to the launch.", startTimeSec: 1.0, durationSec: 3.5, mediaDurationSec: 3.5, colorSeedHex: 0x4B2E4D, textContent: "Welcome to the launch."),
                Clip(id: "l12", trackId: "t-aud", mediaAssetId: "m8", kind: .audio, name: "Upbeat_Synth_Intro.wav", startTimeSec: 0, durationSec: 22, mediaDurationSec: 28, volume: 0.8, colorSeedHex: 0x194D42),
                Clip(id: "l14", trackId: "t-v0", mediaAssetId: "m10", kind: .video, name: "Missing_External_Card.mov", startTimeSec: 22, durationSec: 4, mediaDurationSec: 4, colorSeedHex: 0x7A2E2E, isMissing: true)
            ],
            updatedAtLabel: "Yesterday"
        )
    }

    static func initialProjects() -> [Project] { [shortProject(), longMultitrackProject(), emptyProject()] }
}
