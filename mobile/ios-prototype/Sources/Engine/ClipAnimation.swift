import Foundation

struct ClipAnimKeyframe: Equatable, Codable {
    let progress: Double
    let value: Double
    let easing: String?
}

struct ClipAnimTrack: Equatable, Codable {
    let property: String // "opacity", "scale", "translateX", "translateY", "rotation"
    let keyframes: [ClipAnimKeyframe]
}

struct ClipMotionPreset: Identifiable, Equatable, Codable {
    let id: String
    let name: String
    let phase: String // "in" | "out" | "loop"
    let defaultDuration: Double
    let tracks: [ClipAnimTrack]
    var isFromApi: Bool = false
}

struct ClipMotionSample: Equatable {
    var opacityMul: Double = 1.0
    var translateX: Double = 0.0
    var translateY: Double = 0.0
    var scaleMul: Double = 1.0
    var rotationDeltaDeg: Double = 0.0

    static let identity = ClipMotionSample()
}

/// Shared keyframe-track animation engine matching Desktop's `/text-animations/{phase}`
/// and `/media-animations?category={phase}` schemas. Includes deterministic built-in presets
/// so animations work 100% offline and seamlessly merge live API presets when online.
@MainActor
final class ClipAnimationCatalog: ObservableObject {
    static let shared = ClipAnimationCatalog()

    @Published private(set) var textIn: [ClipMotionPreset] = ClipAnimationCatalog.builtinTextIn
    @Published private(set) var textOut: [ClipMotionPreset] = ClipAnimationCatalog.builtinTextOut
    @Published private(set) var textLoop: [ClipMotionPreset] = ClipAnimationCatalog.builtinTextLoop

    @Published private(set) var mediaIn: [ClipMotionPreset] = ClipAnimationCatalog.builtinMediaIn
    @Published private(set) var mediaOut: [ClipMotionPreset] = ClipAnimationCatalog.builtinMediaOut
    @Published private(set) var mediaLoop: [ClipMotionPreset] = ClipAnimationCatalog.builtinMediaLoop

    @Published private(set) var isSyncing: Bool = false
    @Published private(set) var hasSyncedApi: Bool = false

    private static let baseUrl = "https://clypra-worker-api.abdulkabirmusa.com/api/v1"
    private var allPresetsById: [String: ClipMotionPreset] = [:]

    private init() {
        loadFromDisk()
        rebuildIndex()
    }

    private struct PersistedAnimations: Codable {
        let textIn: [ClipMotionPreset]
        let textOut: [ClipMotionPreset]
        let textLoop: [ClipMotionPreset]
        let mediaIn: [ClipMotionPreset]
        let mediaOut: [ClipMotionPreset]
        let mediaLoop: [ClipMotionPreset]
    }

    private static var cacheFileURL: URL? {
        guard let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return nil }
        let dir = docs.appendingPathComponent("catalog_cache", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("clip_animations.json")
    }

    private func saveToDisk() {
        guard let url = Self.cacheFileURL else { return }
        let payload = PersistedAnimations(
            textIn: textIn.filter(\.isFromApi),
            textOut: textOut.filter(\.isFromApi),
            textLoop: textLoop.filter(\.isFromApi),
            mediaIn: mediaIn.filter(\.isFromApi),
            mediaOut: mediaOut.filter(\.isFromApi),
            mediaLoop: mediaLoop.filter(\.isFromApi)
        )
        if let data = try? JSONEncoder().encode(payload) {
            try? data.write(to: url, options: .atomic)
        }
    }

    private func loadFromDisk() {
        guard let url = Self.cacheFileURL,
              let data = try? Data(contentsOf: url),
              let saved = try? JSONDecoder().decode(PersistedAnimations.self, from: data) else { return }
        if !saved.textIn.isEmpty { textIn = Self.merge(remote: saved.textIn, builtin: Self.builtinTextIn) }
        if !saved.textOut.isEmpty { textOut = Self.merge(remote: saved.textOut, builtin: Self.builtinTextOut) }
        if !saved.textLoop.isEmpty { textLoop = Self.merge(remote: saved.textLoop, builtin: Self.builtinTextLoop) }
        if !saved.mediaIn.isEmpty { mediaIn = Self.merge(remote: saved.mediaIn, builtin: Self.builtinMediaIn) }
        if !saved.mediaOut.isEmpty { mediaOut = Self.merge(remote: saved.mediaOut, builtin: Self.builtinMediaOut) }
        if !saved.mediaLoop.isEmpty { mediaLoop = Self.merge(remote: saved.mediaLoop, builtin: Self.builtinMediaLoop) }
    }

    private func rebuildIndex() {
        var map: [String: ClipMotionPreset] = [:]
        for p in textIn + textOut + textLoop + mediaIn + mediaOut + mediaLoop {
            map[p.id] = p
        }
        allPresetsById = map
    }

    func presets(isMedia: Bool, phase: String) -> [ClipMotionPreset] {
        switch (isMedia, phase) {
        case (true, "in"): return mediaIn
        case (true, "out"): return mediaOut
        case (true, "loop"): return mediaLoop
        case (false, "in"): return textIn
        case (false, "out"): return textOut
        default: return textLoop
        }
    }

    func preset(id: String?) -> ClipMotionPreset? {
        guard let id, !id.isEmpty, id != "none" else { return nil }
        return allPresetsById[id]
    }

    func refreshAllIfNeeded(isOnline: Bool, force: Bool = false) async {
        guard isOnline else { return }
        if hasSyncedApi && !force { return }
        isSyncing = true
        defer { isSyncing = false }

        async let tIn = Self.fetchTextPhase("in")
        async let tOut = Self.fetchTextPhase("out")
        async let tLoop = Self.fetchTextPhase("loop")
        async let mIn = Self.fetchMediaCategory("in", phase: "in")
        async let mOut = Self.fetchMediaCategory("out", phase: "out")
        async let mCombo = Self.fetchMediaCategory("combo", phase: "loop")

        let (rIn, rOut, rLoop, rmIn, rmOut, rmCombo) = await (tIn, tOut, tLoop, mIn, mOut, mCombo)
        if !rIn.isEmpty { textIn = Self.merge(remote: rIn, builtin: Self.builtinTextIn) }
        if !rOut.isEmpty { textOut = Self.merge(remote: rOut, builtin: Self.builtinTextOut) }
        if !rLoop.isEmpty { textLoop = Self.merge(remote: rLoop, builtin: Self.builtinTextLoop) }
        if !rmIn.isEmpty { mediaIn = Self.merge(remote: rmIn, builtin: Self.builtinMediaIn) }
        if !rmOut.isEmpty { mediaOut = Self.merge(remote: rmOut, builtin: Self.builtinMediaOut) }
        if !rmCombo.isEmpty { mediaLoop = Self.merge(remote: rmCombo, builtin: Self.builtinMediaLoop) }
        hasSyncedApi = true
        rebuildIndex()
        if !rIn.isEmpty || !rOut.isEmpty || !rLoop.isEmpty || !rmIn.isEmpty || !rmOut.isEmpty || !rmCombo.isEmpty {
            saveToDisk()
        }
    }

    private static func merge(remote: [ClipMotionPreset], builtin: [ClipMotionPreset]) -> [ClipMotionPreset] {
        var seen = Set<String>()
        var out: [ClipMotionPreset] = []
        for p in remote + builtin {
            if seen.insert(p.id).inserted { out.append(p) }
        }
        return out
    }

    private static func fetchTextPhase(_ phase: String) async -> [ClipMotionPreset] {
        guard let url = URL(string: "\(baseUrl)/text-animations/\(phase)") else { return [] }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8.0)
        req.setValue("ClypraMobile/0.1 (iOS)", forHTTPHeaderField: "User-Agent")
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              let arr = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
            return []
        }
        return arr.compactMap { obj in
            guard let id = obj["id"] as? String else { return nil }
            let name = (obj["name"] as? String) ?? id
            let defDur = (obj["defaultDuration"] as? Double) ?? (phase == "loop" ? 1.8 : 0.6)
            let rawTracks = (obj["tracks"] as? [[String: Any]]) ?? []
            let tracks: [ClipAnimTrack] = rawTracks.compactMap { t in
                guard let prop = t["property"] as? String,
                      let kfs = t["keyframes"] as? [[String: Any]] else { return nil }
                let parsed = kfs.compactMap { kf -> ClipAnimKeyframe? in
                    guard let pr = (kf["progress"] as? NSNumber)?.doubleValue,
                          let val = (kf["value"] as? NSNumber)?.doubleValue else { return nil }
                    return ClipAnimKeyframe(progress: pr, value: val, easing: kf["easing"] as? String)
                }
                return parsed.isEmpty ? nil : ClipAnimTrack(property: prop, keyframes: parsed)
            }
            guard !tracks.isEmpty else { return nil }
            return ClipMotionPreset(id: id, name: name, phase: phase, defaultDuration: defDur, tracks: tracks, isFromApi: true)
        }
    }

    private static func fetchMediaCategory(_ category: String, phase: String) async -> [ClipMotionPreset] {
        guard let url = URL(string: "\(baseUrl)/media-animations?category=\(category)&fields=summary") else { return [] }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8.0)
        req.setValue("ClypraMobile/0.1 (iOS)", forHTTPHeaderField: "User-Agent")
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let items = json["items"] as? [[String: Any]] else {
            return []
        }
        return items.compactMap { obj in
            guard let id = (obj["slug"] as? String) ?? (obj["id"] as? String) else { return nil }
            let name = (obj["name"] as? String) ?? id
            let dir = (obj["direction"] as? String) ?? "left"
            let tracks = synthesizedMediaTracks(id: id, phase: phase, direction: dir)
            return ClipMotionPreset(id: id, name: name, phase: phase, defaultDuration: phase == "loop" ? 1.8 : 0.65, tracks: tracks, isFromApi: true)
        }
    }

    private static func synthesizedMediaTracks(id: String, phase: String, direction: String) -> [ClipAnimTrack] {
        let lower = id.lowercased()
        if phase == "loop" {
            if lower.contains("pulse") {
                return [ClipAnimTrack(property: "scale", keyframes: [
                    ClipAnimKeyframe(progress: 0, value: 1.0, easing: "easeInOut"),
                    ClipAnimKeyframe(progress: 0.5, value: 1.06, easing: "easeInOut"),
                    ClipAnimKeyframe(progress: 1, value: 1.0, easing: nil)
                ])]
            }
            return [ClipAnimTrack(property: "translateY", keyframes: [
                ClipAnimKeyframe(progress: 0, value: 0, easing: "easeInOut"),
                ClipAnimKeyframe(progress: 0.5, value: -10, easing: "easeInOut"),
                ClipAnimKeyframe(progress: 1, value: 0, easing: nil)
            ])]
        }
        let isOut = phase == "out"
        let (dx, dy): (Double, Double) = {
            switch direction {
            case "left": return (-120, 0)
            case "right": return (120, 0)
            case "top": return (0, -90)
            default: return (0, 90)
            }
        }()
        if isOut {
            return [
                ClipAnimTrack(property: "opacity", keyframes: [ClipAnimKeyframe(progress: 0, value: 1, easing: nil), ClipAnimKeyframe(progress: 1, value: 0, easing: "easeInCubic")]),
                ClipAnimTrack(property: "translateX", keyframes: [ClipAnimKeyframe(progress: 0, value: 0, easing: nil), ClipAnimKeyframe(progress: 1, value: dx * 0.6, easing: "easeInCubic")]),
                ClipAnimTrack(property: "translateY", keyframes: [ClipAnimKeyframe(progress: 0, value: 0, easing: nil), ClipAnimKeyframe(progress: 1, value: dy * 0.6, easing: "easeInCubic")])
            ]
        }
        return [
            ClipAnimTrack(property: "opacity", keyframes: [ClipAnimKeyframe(progress: 0, value: 0, easing: nil), ClipAnimKeyframe(progress: 0.55, value: 1, easing: "easeOutCubic"), ClipAnimKeyframe(progress: 1, value: 1, easing: nil)]),
            ClipAnimTrack(property: "translateX", keyframes: [ClipAnimKeyframe(progress: 0, value: dx, easing: "easeOutCubic"), ClipAnimKeyframe(progress: 1, value: 0, easing: nil)]),
            ClipAnimTrack(property: "translateY", keyframes: [ClipAnimKeyframe(progress: 0, value: dy, easing: "easeOutCubic"), ClipAnimKeyframe(progress: 1, value: 0, easing: nil)])
        ]
    }

    func evaluate(clip: Clip, playheadSec: Double) -> ClipMotionSample {
        Self.evaluatePresets(
            inPreset: preset(id: clip.animInId),
            outPreset: preset(id: clip.animOutId),
            loopPreset: preset(id: clip.animLoopId),
            animInDuration: clip.animInDuration,
            animOutDuration: clip.animOutDuration,
            animLoopSpeed: clip.animLoopSpeed,
            startTimeSec: clip.startTimeSec,
            durationSec: clip.durationSec,
            playheadSec: playheadSec
        )
    }

    nonisolated static func evaluatePresets(
        inPreset: ClipMotionPreset?,
        outPreset: ClipMotionPreset?,
        loopPreset: ClipMotionPreset?,
        animInDuration: Float?,
        animOutDuration: Float?,
        animLoopSpeed: Float?,
        startTimeSec: Double,
        durationSec: Double,
        playheadSec: Double
    ) -> ClipMotionSample {
        let localSec = playheadSec - startTimeSec
        let dur = max(0.05, durationSec)
        if localSec < 0 || localSec > dur { return .identity }

        var sample = ClipMotionSample.identity
        if let pIn = inPreset {
            let inDur = max(0.1, min(dur, Double(animInDuration ?? Float(pIn.defaultDuration))))
            if localSec < inDur {
                let prog = max(0, min(1, localSec / inDur))
                applyPreset(pIn, progress: prog, into: &sample)
            }
        }
        if let pOut = outPreset {
            let outDur = max(0.1, min(dur, Double(animOutDuration ?? Float(pOut.defaultDuration))))
            let remaining = dur - localSec
            if remaining < outDur {
                let prog = max(0, min(1, 1.0 - (remaining / outDur)))
                applyPreset(pOut, progress: prog, into: &sample)
            }
        }
        if let pLoop = loopPreset {
            let speed = max(0.25, min(3.0, Double(animLoopSpeed ?? 1.0)))
            let period = max(0.3, pLoop.defaultDuration / speed)
            let prog = (localSec.truncatingRemainder(dividingBy: period)) / period
            applyPreset(pLoop, progress: max(0, min(1, prog)), into: &sample)
        }
        return sample
    }

    nonisolated private static func applyPreset(_ preset: ClipMotionPreset, progress: Double, into sample: inout ClipMotionSample) {
        for track in preset.tracks {
            let v = interpolateStatic(keyframes: track.keyframes, progress: progress)
            switch track.property {
            case "opacity": sample.opacityMul *= max(0, min(1.5, v))
            case "scale": sample.scaleMul *= max(0.05, v)
            case "translateX": sample.translateX += v
            case "translateY": sample.translateY += v
            case "rotation": sample.rotationDeltaDeg += v
            default: break
            }
        }
    }

    nonisolated private static func interpolateStatic(keyframes: [ClipAnimKeyframe], progress: Double) -> Double {
        guard let first = keyframes.first else { return 0 }
        if progress <= first.progress { return first.value }
        guard let last = keyframes.last else { return first.value }
        if progress >= last.progress { return last.value }
        for i in 0..<(keyframes.count - 1) {
            let a = keyframes[i], b = keyframes[i + 1]
            if progress >= a.progress && progress <= b.progress {
                let span = max(0.0001, b.progress - a.progress)
                let t = (progress - a.progress) / span
                let eased = applyEasingStatic(t, name: b.easing ?? a.easing)
                return a.value + (b.value - a.value) * eased
            }
        }
        return last.value
    }

    nonisolated private static func applyEasingStatic(_ t: Double, name: String?) -> Double {
        let x = max(0, min(1, t))
        switch name {
        case "easeOutQuad": return 1 - (1 - x) * (1 - x)
        case "easeInQuad": return x * x
        case "easeOutCubic": return 1 - pow(1 - x, 3)
        case "easeInCubic": return x * x * x
        case "easeInOut": return x < 0.5 ? 2 * x * x : 1 - pow(-2 * x + 2, 2) / 2
        case "easeOutBack":
            let c1 = 1.70158
            let c3 = c1 + 1
            return 1 + c3 * pow(x - 1, 3) + c1 * pow(x - 1, 2)
        default: return x
        }
    }

    static let builtinTextIn: [ClipMotionPreset] = [
        ClipMotionPreset(id: "fade-in", name: "Fade In", phase: "in", defaultDuration: 0.5, tracks: [
            ClipAnimTrack(property: "opacity", keyframes: [.init(progress: 0, value: 0, easing: nil), .init(progress: 1, value: 1, easing: "easeOutCubic")])
        ]),
        ClipMotionPreset(id: "slide-up", name: "Slide Up", phase: "in", defaultDuration: 0.55, tracks: [
            ClipAnimTrack(property: "opacity", keyframes: [.init(progress: 0, value: 0, easing: nil), .init(progress: 0.55, value: 1, easing: "easeOutCubic"), .init(progress: 1, value: 1, easing: nil)]),
            ClipAnimTrack(property: "translateY", keyframes: [.init(progress: 0, value: 44, easing: nil), .init(progress: 1, value: 0, easing: "easeOutCubic")])
        ]),
        ClipMotionPreset(id: "zoom-pop", name: "Zoom Pop", phase: "in", defaultDuration: 0.5, tracks: [
            ClipAnimTrack(property: "opacity", keyframes: [.init(progress: 0, value: 0, easing: nil), .init(progress: 0.4, value: 1, easing: "easeOutQuad"), .init(progress: 1, value: 1, easing: nil)]),
            ClipAnimTrack(property: "scale", keyframes: [.init(progress: 0, value: 0.65, easing: nil), .init(progress: 1, value: 1.0, easing: "easeOutBack")])
        ]),
        ClipMotionPreset(id: "slide-left", name: "Slide Left", phase: "in", defaultDuration: 0.55, tracks: [
            ClipAnimTrack(property: "opacity", keyframes: [.init(progress: 0, value: 0, easing: nil), .init(progress: 0.6, value: 1, easing: "easeOutCubic"), .init(progress: 1, value: 1, easing: nil)]),
            ClipAnimTrack(property: "translateX", keyframes: [.init(progress: 0, value: 64, easing: nil), .init(progress: 1, value: 0, easing: "easeOutCubic")])
        ])
    ]

    static let builtinTextOut: [ClipMotionPreset] = [
        ClipMotionPreset(id: "fade-out", name: "Fade Out", phase: "out", defaultDuration: 0.5, tracks: [
            ClipAnimTrack(property: "opacity", keyframes: [.init(progress: 0, value: 1, easing: nil), .init(progress: 1, value: 0, easing: "easeInCubic")])
        ]),
        ClipMotionPreset(id: "slide-down", name: "Slide Down", phase: "out", defaultDuration: 0.5, tracks: [
            ClipAnimTrack(property: "opacity", keyframes: [.init(progress: 0, value: 1, easing: nil), .init(progress: 1, value: 0, easing: "easeInCubic")]),
            ClipAnimTrack(property: "translateY", keyframes: [.init(progress: 0, value: 0, easing: nil), .init(progress: 1, value: 44, easing: "easeInCubic")])
        ]),
        ClipMotionPreset(id: "zoom-out", name: "Zoom Out", phase: "out", defaultDuration: 0.45, tracks: [
            ClipAnimTrack(property: "opacity", keyframes: [.init(progress: 0, value: 1, easing: nil), .init(progress: 1, value: 0, easing: "easeInQuad")]),
            ClipAnimTrack(property: "scale", keyframes: [.init(progress: 0, value: 1.0, easing: nil), .init(progress: 1, value: 0.72, easing: "easeInCubic")])
        ])
    ]

    static let builtinTextLoop: [ClipMotionPreset] = [
        ClipMotionPreset(id: "pulse", name: "Pulse", phase: "loop", defaultDuration: 1.4, tracks: [
            ClipAnimTrack(property: "scale", keyframes: [.init(progress: 0, value: 1.0, easing: "easeInOut"), .init(progress: 0.5, value: 1.07, easing: "easeInOut"), .init(progress: 1, value: 1.0, easing: nil)])
        ]),
        ClipMotionPreset(id: "float", name: "Float", phase: "loop", defaultDuration: 1.8, tracks: [
            ClipAnimTrack(property: "translateY", keyframes: [.init(progress: 0, value: 0, easing: "easeInOut"), .init(progress: 0.5, value: -8, easing: "easeInOut"), .init(progress: 1, value: 0, easing: nil)])
        ]),
        ClipMotionPreset(id: "sway", name: "Sway", phase: "loop", defaultDuration: 1.8, tracks: [
            ClipAnimTrack(property: "rotation", keyframes: [.init(progress: 0, value: 0, easing: "easeInOut"), .init(progress: 0.25, value: -3.5, easing: "easeInOut"), .init(progress: 0.75, value: 3.5, easing: "easeInOut"), .init(progress: 1, value: 0, easing: nil)])
        ])
    ]

    static let builtinMediaIn: [ClipMotionPreset] = [
        ClipMotionPreset(id: "m-fade-in", name: "Fade In", phase: "in", defaultDuration: 0.6, tracks: builtinTextIn[0].tracks),
        ClipMotionPreset(id: "m-zoom-in", name: "Zoom In", phase: "in", defaultDuration: 0.65, tracks: builtinTextIn[2].tracks),
        ClipMotionPreset(id: "m-slide-up", name: "Rise", phase: "in", defaultDuration: 0.6, tracks: builtinTextIn[1].tracks)
    ]

    static let builtinMediaOut: [ClipMotionPreset] = [
        ClipMotionPreset(id: "m-fade-out", name: "Fade Out", phase: "out", defaultDuration: 0.6, tracks: builtinTextOut[0].tracks),
        ClipMotionPreset(id: "m-zoom-out", name: "Zoom Out", phase: "out", defaultDuration: 0.6, tracks: builtinTextOut[2].tracks)
    ]

    static let builtinMediaLoop: [ClipMotionPreset] = [
        ClipMotionPreset(id: "m-pulse", name: "Breath", phase: "loop", defaultDuration: 2.0, tracks: [
            ClipAnimTrack(property: "scale", keyframes: [.init(progress: 0, value: 1.0, easing: "easeInOut"), .init(progress: 0.5, value: 1.045, easing: "easeInOut"), .init(progress: 1, value: 1.0, easing: nil)])
        ]),
        ClipMotionPreset(id: "m-float", name: "Float", phase: "loop", defaultDuration: 2.2, tracks: builtinTextLoop[1].tracks)
    ]
}
