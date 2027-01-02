import Foundation
import UIKit
import WebKit
import CryptoKit

/// Headless offscreen `@clypra-studio/engine` rasterizer (iOS WKWebView).
/// Executes desktop's exact `renderTextEffectToCanvas()` — including Google Fonts
/// (e.g. Bangers), radial gradients, double sticker strokes, bevels, extrusions,
/// neon multi-glow, shadows, bristles, drips, and skew — into trimmed transparent PNGs
/// cached in both RAM and disk.
@MainActor
private final class WeakScriptMessageProxy: NSObject, WKScriptMessageHandler {
    private weak var target: WKScriptMessageHandler?
    init(target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}

@MainActor
final class StudioTextEffectRenderer: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    static let shared = StudioTextEffectRenderer()

    private let ramCache = NSCache<NSString, UIImage>()
    private let tplRamCache = NSCache<NSString, UIImage>()
    private let capRamCache = NSCache<NSString, UIImage>()
    private var inFlight: [String: [(UIImage?) -> Void]] = [:]
    private var pendingQueue: [PendingRender] = []
    private var pendingMeta: [Int: (String, URL?, Int)] = [:] // 0=effect, 1=template, 2=caption
    private var reqSeq: Int = 1
    private var webView: WKWebView? = nil
    private var isReady: Bool = false
    private var isOffline: Bool = false

    // Separate dedicated WKWebView hosting frozen `studio-text-engine-1.7.0.js` (`kinetic-host.html`).
    // Legacy `< 1.7.0` templates continue running exclusively in `engine-host.html` (1.6.0).
    private var kineticWebView: WKWebView? = nil
    private var isKineticReady: Bool = false
    private var kineticQueue: [(Int, String)] = []
    private var kineticBatchCache: [String: KineticChoreographyRuntime.BatchPlanEnvelope] = [:]
    private var kineticBatchCallbacks: [Int: (String, [(KineticChoreographyRuntime.BatchPlanEnvelope?) -> Void])] = [:]
    private var kineticTemplateCallbacks: [Int: (String?) -> Void] = [:]
    private var kineticBatchInFlight: [String: [(KineticChoreographyRuntime.BatchPlanEnvelope?) -> Void]] = [:]
    private let kineticBeatCache = NSCache<NSString, UIImage>()
    private var kineticBeatCallbacks: [Int: (String, [(UIImage?) -> Void])] = [:]
    private var kineticBeatInFlight: [String: [(UIImage?) -> Void]] = [:]
    private(set) var kineticBatchSolveCount: Int = 0
    private(set) var kineticBeatRasterCount: Int = 0

    func setOffline(_ offline: Bool) {
        isOffline = offline
        guard let wv = webView else { return }
        wv.evaluateJavaScript("window.__clypraOffline = \(offline ? "true" : "false");", completionHandler: nil)
    }

    private enum PendingKind {
        case effect(rawJson: String, text: String, width: Int, height: Int)
        case templateFrame(rawJson: String, controlsJson: String, timeSec: Double, clipDurationSec: Double, maxW: Int, maxH: Int)
        case captionFrame(text: String, styleJson: String, activeWordIdx: Int, durationMs: Double, maxW: Int, maxH: Int)
    }

    private struct PendingRender {
        let reqId: Int
        let cacheKey: String
        let kind: PendingKind
    }

    private override init() {
        super.init()
        ramCache.countLimit = 64
        tplRamCache.countLimit = 120
        capRamCache.countLimit = 200
        capRamCache.totalCostLimit = 32 * 1024 * 1024 // 32 MB byte budget for cropped caption frames
        kineticBeatCache.countLimit = 96
    }

    private func kineticRequestKey(_ requestJson: String) -> String {
        let digest = SHA256.hash(data: Data("kin-batch-170||\(requestJson)".utf8))
        return digest.prefix(16).map { String(format: "%02x", $0) }.joined()
    }

    private func kineticBeatCacheKey(rasterKey: String, outputWidthPx: Int, outputHeightPx: Int) -> String {
        "kbeat-170||\(rasterKey)||\(outputWidthPx)x\(outputHeightPx)"
    }

    func cachedKineticBatch(requestJson: String) -> KineticChoreographyRuntime.BatchPlanEnvelope? {
        kineticBatchCache[kineticRequestKey(requestJson)]
    }

    func exportIntroPopTemplate(completion: @escaping (String?) -> Void) {
        let reqId = reqSeq
        reqSeq += 1
        kineticTemplateCallbacks[reqId] = completion
        ensureKineticWebView()
        let script = "window.exportClypraIntroPopTemplate && window.exportClypraIntroPopTemplate(\(reqId));"
        if isKineticReady {
            kineticWebView?.evaluateJavaScript(script, completionHandler: nil)
        } else {
            kineticQueue.append((reqId, script))
        }
    }

    func cachedKineticBeat(rasterKey: String, outputWidthPx: Int, outputHeightPx: Int) -> UIImage? {
        kineticBeatCache.object(forKey: kineticBeatCacheKey(rasterKey: rasterKey, outputWidthPx: outputWidthPx, outputHeightPx: outputHeightPx) as NSString)
    }

    func solveKineticBatch(
        requestJson: String,
        completion: @escaping (KineticChoreographyRuntime.BatchPlanEnvelope?) -> Void
    ) {
        let key = kineticRequestKey(requestJson)
        if let hit = kineticBatchCache[key] {
            completion(hit)
            return
        }
        if kineticBatchInFlight[key] != nil {
            kineticBatchInFlight[key]?.append(completion)
            return
        }
        kineticBatchInFlight[key] = [completion]
        kineticBatchSolveCount += 1
        let reqId = reqSeq
        reqSeq += 1
        kineticBatchCallbacks[reqId] = (key, [])
        ensureKineticWebView()
        let script = "window.solveClypraKineticBatch && window.solveClypraKineticBatch(\(reqId), \(jsQuote(requestJson)));"
        if isKineticReady {
            kineticWebView?.evaluateJavaScript(script, completionHandler: nil)
        } else {
            kineticQueue.append((reqId, script))
        }
    }

    func renderKineticBeat(
        beatJson: String,
        rasterKey: String,
        outputWidthPx: Int,
        outputHeightPx: Int,
        completion: @escaping (UIImage?) -> Void
    ) {
        let key = kineticBeatCacheKey(rasterKey: rasterKey, outputWidthPx: outputWidthPx, outputHeightPx: outputHeightPx)
        if let hit = kineticBeatCache.object(forKey: key as NSString) {
            completion(hit)
            return
        }
        if kineticBeatInFlight[key] != nil {
            kineticBeatInFlight[key]?.append(completion)
            return
        }
        kineticBeatInFlight[key] = [completion]
        kineticBeatRasterCount += 1
        let reqId = reqSeq
        reqSeq += 1
        kineticBeatCallbacks[reqId] = (key, [])
        ensureKineticWebView()
        let script = "window.renderClypraKineticBeat && window.renderClypraKineticBeat(\(reqId), \(jsQuote(beatJson)), \(outputWidthPx), \(outputHeightPx));"
        if isKineticReady {
            kineticWebView?.evaluateJavaScript(script, completionHandler: nil)
        } else {
            kineticQueue.append((reqId, script))
        }
    }

    private func ensureKineticWebView() {
        if kineticWebView != nil { return }
        let cfg = WKWebViewConfiguration()
        cfg.userContentController.add(WeakScriptMessageProxy(target: self), name: "clypraKinetic")
        let wv = WKWebView(frame: CGRect(x: 0, y: 0, width: 1280, height: 720), configuration: cfg)
        wv.isOpaque = false
        wv.backgroundColor = .clear
        wv.scrollView.backgroundColor = .clear
        wv.navigationDelegate = self
        if let url = Bundle.main.url(forResource: "kinetic-host", withExtension: "html", subdirectory: "text-effect-engine") {
            wv.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
        }
        kineticWebView = wv
    }

    private func captionFrameKey(text: String, styleJson: String, activeWordIdx: Int, maxW: Int, maxH: Int) -> String {
        let payload = "cap-v7||\(activeWordIdx)||\(maxW)x\(maxH)||\(text)||\(styleJson)"
        let digest = SHA256.hash(data: Data(payload.utf8))
        return digest.prefix(16).map { String(format: "%02x", $0) }.joined()
    }

    private func touchForLru(_ url: URL) {
        let now = Date()
        if let attrs = try? FileManager.default.attributesOfItem(atPath: url.path),
           let mod = attrs[.modificationDate] as? Date,
           now.timeIntervalSince(mod) <= 600 {
            return
        }
        try? FileManager.default.setAttributes([.modificationDate: now], ofItemAtPath: url.path)
    }

    private func decodeAndTouch(_ url: URL) -> UIImage? {
        guard FileManager.default.fileExists(atPath: url.path) else { return nil }
        if let data = try? Data(contentsOf: url), let img = UIImage(data: data) {
            touchForLru(url)
            return img
        }
        // Quarantine corrupt cached PNG immediately instead of waiting for startup cleanup.
        try? FileManager.default.removeItem(at: url)
        return nil
    }

    func cachedCaptionFrame(text: String, styleJson: String, activeWordIdx: Int, maxW: Int = 760, maxH: Int = 240) -> UIImage? {
        let key = captionFrameKey(text: text, styleJson: styleJson, activeWordIdx: activeWordIdx, maxW: maxW, maxH: maxH)
        if let hit = capRamCache.object(forKey: key as NSString) { return hit }
        let file = cacheDirectory.appendingPathComponent("cap_\(key).png")
        if let img = decodeAndTouch(file) {
            capRamCache.setObject(img, forKey: key as NSString)
            return img
        }
        return nil
    }

    func renderCaptionFrame(
        text: String,
        styleJson: String,
        activeWordIdx: Int,
        durationMs: Double,
        maxW: Int = 760,
        maxH: Int = 240,
        persistToDisk: Bool = false,
        completion: @escaping (UIImage?) -> Void
    ) {
        let key = captionFrameKey(text: text, styleJson: styleJson, activeWordIdx: activeWordIdx, maxW: maxW, maxH: maxH)
        if let hit = capRamCache.object(forKey: key as NSString) {
            completion(hit)
            return
        }
        let diskUrl = cacheDirectory.appendingPathComponent("cap_\(key).png")
        if let data = try? Data(contentsOf: diskUrl), let img = UIImage(data: data) {
            capRamCache.setObject(img, forKey: key as NSString)
            completion(img)
            return
        }
        if inFlight[key] != nil {
            inFlight[key]?.append(completion)
            return
        }
        inFlight[key] = [completion]
        let reqId = reqSeq
        reqSeq += 1
        pendingMeta[reqId] = (key, persistToDisk ? diskUrl : nil, 2)
        ensureWebView()
        let job = PendingRender(
            reqId: reqId,
            cacheKey: key,
            kind: .captionFrame(text: text, styleJson: styleJson, activeWordIdx: activeWordIdx, durationMs: max(300, durationMs), maxW: maxW, maxH: maxH)
        )
        if isReady { dispatchJs(job) } else { pendingQueue.append(job) }
    }

    /// Quantizes clip-local template time to 20 fps (50 ms) buckets for smooth playback & cache hits.
    static func quantizeTemplateTime(_ timeSec: Double, durationSec: Double) -> Double {
        let clamped = max(0.0, min(max(0.1, durationSec), timeSec))
        let fps = 20.0
        return (clamped * fps).rounded() / fps
    }

    private func templateFrameKey(rawJson: String, controlsJson: String, qTime: Double, durationSec: Double, maxW: Int, maxH: Int) -> String {
        let qDur = ((max(0.1, durationSec) * 10.0).rounded()) / 10.0
        let payload = String(format: "tpl-v2||%.2f||%.1f||%dx%d||%@||%@", qTime, qDur, maxW, maxH, controlsJson, rawJson)
        let digest = SHA256.hash(data: Data(payload.utf8))
        return digest.prefix(16).map { String(format: "%02x", $0) }.joined()
    }

    func clearTemplateFrameCache() {
        tplRamCache.removeAllObjects()
    }

    func clearAllRamCaches() {
        ramCache.removeAllObjects()
        tplRamCache.removeAllObjects()
        capRamCache.removeAllObjects()
    }

    func cachedTemplateFrame(
        rawJson: String,
        controlsJson: String,
        timeSec: Double,
        durationSec: Double,
        maxW: Int = 720,
        maxH: Int = 405
    ) -> UIImage? {
        let qTime = Self.quantizeTemplateTime(timeSec, durationSec: durationSec)
        let key = templateFrameKey(rawJson: rawJson, controlsJson: controlsJson, qTime: qTime, durationSec: durationSec, maxW: maxW, maxH: maxH)
        if let hit = tplRamCache.object(forKey: key as NSString) { return hit }
        let file = cacheDirectory.appendingPathComponent("tpl_\(key).png")
        if let img = decodeAndTouch(file) {
            tplRamCache.setObject(img, forKey: key as NSString)
            return img
        }
        return nil
    }

    func renderTemplateFrame(
        rawJson: String,
        controlsJson: String,
        timeSec: Double,
        durationSec: Double,
        maxW: Int = 720,
        maxH: Int = 405,
        persistToDisk: Bool = false,
        completion: @escaping (UIImage?) -> Void
    ) {
        let qTime = Self.quantizeTemplateTime(timeSec, durationSec: durationSec)
        let key = templateFrameKey(rawJson: rawJson, controlsJson: controlsJson, qTime: qTime, durationSec: durationSec, maxW: maxW, maxH: maxH)
        if let hit = tplRamCache.object(forKey: key as NSString) {
            completion(hit)
            return
        }
        let diskUrl = cacheDirectory.appendingPathComponent("tpl_\(key).png")
        if let data = try? Data(contentsOf: diskUrl), let img = UIImage(data: data) {
            tplRamCache.setObject(img, forKey: key as NSString)
            completion(img)
            return
        }
        if inFlight[key] != nil {
            inFlight[key]?.append(completion)
            return
        }
        inFlight[key] = [completion]

        let reqId = reqSeq
        reqSeq += 1
        pendingMeta[reqId] = (key, persistToDisk ? diskUrl : nil, 1)

        ensureWebView()
        let job = PendingRender(
            reqId: reqId,
            cacheKey: key,
            kind: .templateFrame(rawJson: rawJson, controlsJson: controlsJson, timeSec: qTime, clipDurationSec: max(0.5, durationSec), maxW: maxW, maxH: maxH)
        )
        if isReady {
            dispatchJs(job)
        } else {
            pendingQueue.append(job)
        }
    }

    /// Warms upcoming template frames smoothly ahead of playhead for jitter-free animated playback.
    func prefetchTemplateFrames(
        rawJson: String,
        controlsJson: String,
        fromTime: Double,
        durationSec: Double,
        stepSec: Double = 0.05,
        count: Int = 5,
        maxW: Int = 720,
        maxH: Int = 405
    ) {
        let dur = max(0.5, durationSec)
        for i in 1...max(1, count) {
            let t = fromTime + Double(i) * stepSec
            if t > dur { break }
            if cachedTemplateFrame(rawJson: rawJson, controlsJson: controlsJson, timeSec: t, durationSec: dur, maxW: maxW, maxH: maxH) != nil {
                continue
            }
            // Cap total in-flight requests so scrolling/scrubbing stays instant
            if inFlight.count >= 8 { break }
            renderTemplateFrame(rawJson: rawJson, controlsJson: controlsJson, timeSec: t, durationSec: dur, maxW: maxW, maxH: maxH, persistToDisk: false) { _ in }
        }
    }

    private var cacheDirectory: URL {
        let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first!
        let dir = base.appendingPathComponent("text_fx_cache", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private func shaKey(rawJson: String, text: String) -> String {
        let data = Data("v3-bundled||\(text)||\(rawJson)".utf8)
        let digest = SHA256.hash(data: data)
        return digest.prefix(16).map { String(format: "%02x", $0) }.joined()
    }

    /// Pre-warms the offscreen WKWebView + all 21 local bundled fonts when the Editor opens.
    func prewarm() {
        ensureWebView()
    }

    func cached(rawJson: String, text: String) -> UIImage? {
        let key = shaKey(rawJson: rawJson, text: text)
        if let hit = ramCache.object(forKey: key as NSString) { return hit }
        let file = cacheDirectory.appendingPathComponent("\(key).png")
        if let img = decodeAndTouch(file) {
            ramCache.setObject(img, forKey: key as NSString)
            return img
        }
        return nil
    }

    func render(
        rawJson: String,
        text: String,
        width: Int = 1280,
        height: Int = 720,
        completion: @escaping (UIImage?) -> Void
    ) {
        let key = shaKey(rawJson: rawJson, text: text)
        if let hit = cached(rawJson: rawJson, text: text) {
            completion(hit)
            return
        }
        if inFlight[key] != nil {
            inFlight[key]?.append(completion)
            return
        }
        inFlight[key] = [completion]

        let reqId = reqSeq
        reqSeq += 1
        let file = cacheDirectory.appendingPathComponent("\(key).png")
        pendingMeta[reqId] = (key, file, 0)

        ensureWebView()
        let job = PendingRender(reqId: reqId, cacheKey: key, kind: .effect(rawJson: rawJson, text: text, width: width, height: height))
        if isReady {
            dispatchJs(job)
        } else {
            pendingQueue.append(job)
        }
    }

    private func ensureWebView() {
        if webView != nil { return }
        let cfg = WKWebViewConfiguration()
        cfg.userContentController.add(WeakScriptMessageProxy(target: self), name: "clypraHost")
        let wv = WKWebView(frame: CGRect(x: 0, y: 0, width: 1280, height: 720), configuration: cfg)
        let offlineScript = WKUserScript(
            source: "window.__clypraOffline = \(isOffline ? "true" : "false");",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: false
        )
        wv.configuration.userContentController.addUserScript(offlineScript)
        wv.isOpaque = false
        wv.backgroundColor = .clear
        wv.scrollView.backgroundColor = .clear
        wv.navigationDelegate = self
        if let url = Bundle.main.url(forResource: "engine-host", withExtension: "html", subdirectory: "text-effect-engine") {
            wv.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
        }
        webView = wv
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        // Recover cleanly from WebKit content-process termination under iOS memory pressure.
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "clypraHost")
        isReady = false
        self.webView = nil
        pendingQueue.removeAll()
        pendingMeta.removeAll()
        let callbacks = inFlight.values.flatMap { $0 }
        inFlight.removeAll()
        for cb in callbacks { cb(nil) }
    }

    private func jsQuote(_ s: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [s]),
              let arrStr = String(data: data, encoding: .utf8),
              arrStr.count >= 2 else { return "\"\"" }
        return String(arrStr.dropFirst().dropLast())
    }

    private func dispatchJs(_ job: PendingRender) {
        guard let wv = webView else { return }
        let script: String
        switch job.kind {
        case let .effect(rawJson, text, width, height):
            let qJson = jsQuote(rawJson)
            let qText = jsQuote(text)
            script = "window.renderClypraEffect && window.renderClypraEffect(\(job.reqId), \(qJson), \(qText), \(width), \(height));"
        case let .templateFrame(rawJson, controlsJson, timeSec, clipDurationSec, maxW, maxH):
            let qJson = jsQuote(rawJson)
            let qCtrl = jsQuote(controlsJson)
            script = String(format: "window.renderClypraTemplateFrame && window.renderClypraTemplateFrame(%d, %@, %@, %.4f, %.4f, %d, %d);", job.reqId, qJson, qCtrl, timeSec, clipDurationSec, maxW, maxH)
        case let .captionFrame(text, styleJson, activeWordIdx, durationMs, maxW, maxH):
            let qText = jsQuote(text)
            let qStyle = jsQuote(styleJson)
            script = String(format: "window.renderClypraCaptionFrame && window.renderClypraCaptionFrame(%d, %@, %@, %d, %.1f, %d, %d);", job.reqId, qText, qStyle, activeWordIdx, durationMs, maxW, maxH)
        }
        wv.evaluateJavaScript(script, completionHandler: nil)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let dict = message.body as? [String: Any] else { return }
        if message.name == "clypraKinetic" {
            if (dict["ready"] as? Bool) == true {
                isKineticReady = true
                let flush = kineticQueue
                kineticQueue.removeAll()
                for (_, script) in flush {
                    kineticWebView?.evaluateJavaScript(script, completionHandler: nil)
                }
                return
            }
            let kind = (dict["kind"] as? String) ?? ""
            guard let reqId = dict["id"] as? Int else { return }
            let err = (dict["error"] as? String) ?? ""
            if kind == "template", let callback = kineticTemplateCallbacks.removeValue(forKey: reqId) {
                callback(err.isEmpty ? dict["payload"] as? String : nil)
                return
            }
            if kind == "batch", let (key, _) = kineticBatchCallbacks.removeValue(forKey: reqId) {
                var parsed: KineticChoreographyRuntime.BatchPlanEnvelope? = nil
                if err.isEmpty, let payload = dict["payload"] as? String,
                   let env = KineticChoreographyRuntime.decodeBatchJson(payload) {
                    kineticBatchCache[key] = env
                    parsed = env
                }
                let cbs = kineticBatchInFlight.removeValue(forKey: key) ?? []
                for cb in cbs { cb(parsed) }
                return
            }
            if kind == "beat", let (key, _) = kineticBeatCallbacks.removeValue(forKey: reqId) {
                var img: UIImage? = nil
                if err.isEmpty, let dataUrl = dict["dataUrl"] as? String,
                   let b64Range = dataUrl.range(of: "base64,"),
                   let bytes = Data(base64Encoded: String(dataUrl[b64Range.upperBound...])),
                   let decoded = UIImage(data: bytes) {
                    kineticBeatCache.setObject(decoded, forKey: key as NSString)
                    img = decoded
                }
                let cbs = kineticBeatInFlight.removeValue(forKey: key) ?? []
                for cb in cbs { cb(img) }
                return
            }
            return
        }
        if (dict["ready"] as? Bool) == true {
            isReady = true
            let flush = pendingQueue
            pendingQueue.removeAll()
            for job in flush { dispatchJs(job) }
            return
        }
        guard let reqId = dict["id"] as? Int,
              let meta = pendingMeta.removeValue(forKey: reqId) else { return }
        let (key, fileUrl, kindTag) = meta
        let dataUrl = (dict["dataUrl"] as? String) ?? ""
        let err = (dict["error"] as? String) ?? ""

        var img: UIImage? = nil
        if err.isEmpty, let b64Range = dataUrl.range(of: "base64,") {
            let b64 = String(dataUrl[b64Range.upperBound...])
            if let bytes = Data(base64Encoded: b64) {
                if let url = fileUrl {
                    try? bytes.write(to: url, options: .atomic)
                }
                if let decoded = UIImage(data: bytes) {
                    if kindTag == 2 {
                        capRamCache.setObject(decoded, forKey: key as NSString)
                    } else if kindTag == 1 {
                        tplRamCache.setObject(decoded, forKey: key as NSString)
                    } else {
                        ramCache.setObject(decoded, forKey: key as NSString)
                    }
                    img = decoded
                }
            }
        }
        let callbacks = inFlight.removeValue(forKey: key) ?? []
        for cb in callbacks { cb(img) }
    }
}
