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
final class StudioTextEffectRenderer: NSObject, WKScriptMessageHandler {
    static let shared = StudioTextEffectRenderer()

    private let ramCache = NSCache<NSString, UIImage>()
    private var inFlight: [String: [(UIImage?) -> Void]] = [:]
    private var pendingQueue: [PendingRender] = []
    private var pendingMeta: [Int: (String, URL)] = [:]
    private var reqSeq: Int = 1
    private var webView: WKWebView? = nil
    private var isReady: Bool = false

    private struct PendingRender {
        let reqId: Int
        let cacheKey: String
        let rawJson: String
        let text: String
        let width: Int
        let height: Int
    }

    private override init() {
        super.init()
        ramCache.countLimit = 64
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
        if let data = try? Data(contentsOf: file), let img = UIImage(data: data) {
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
        pendingMeta[reqId] = (key, file)

        ensureWebView()
        let job = PendingRender(reqId: reqId, cacheKey: key, rawJson: rawJson, text: text, width: width, height: height)
        if isReady {
            dispatchJs(job)
        } else {
            pendingQueue.append(job)
        }
    }

    private func ensureWebView() {
        if webView != nil { return }
        let cfg = WKWebViewConfiguration()
        cfg.userContentController.add(self, name: "clypraHost")
        let wv = WKWebView(frame: CGRect(x: 0, y: 0, width: 1280, height: 720), configuration: cfg)
        wv.isOpaque = false
        wv.backgroundColor = .clear
        wv.scrollView.backgroundColor = .clear
        if let url = Bundle.main.url(forResource: "engine-host", withExtension: "html", subdirectory: "text-effect-engine") {
            wv.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
        }
        webView = wv
    }

    private func jsQuote(_ s: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [s]),
              let arrStr = String(data: data, encoding: .utf8),
              arrStr.count >= 2 else { return "\"\"" }
        return String(arrStr.dropFirst().dropLast())
    }

    private func dispatchJs(_ job: PendingRender) {
        guard let wv = webView else { return }
        let qJson = jsQuote(job.rawJson)
        let qText = jsQuote(job.text)
        let script = "window.renderClypraEffect && window.renderClypraEffect(\(job.reqId), \(qJson), \(qText), \(job.width), \(job.height));"
        wv.evaluateJavaScript(script, completionHandler: nil)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let dict = message.body as? [String: Any] else { return }
        if (dict["ready"] as? Bool) == true {
            isReady = true
            let flush = pendingQueue
            pendingQueue.removeAll()
            for job in flush { dispatchJs(job) }
            return
        }
        guard let reqId = dict["id"] as? Int,
              let meta = pendingMeta.removeValue(forKey: reqId) else { return }
        let (key, fileUrl) = meta
        let dataUrl = (dict["dataUrl"] as? String) ?? ""
        let err = (dict["error"] as? String) ?? ""

        var img: UIImage? = nil
        if err.isEmpty, let b64Range = dataUrl.range(of: "base64,") {
            let b64 = String(dataUrl[b64Range.upperBound...])
            if let bytes = Data(base64Encoded: b64) {
                try? bytes.write(to: fileUrl, options: .atomic)
                if let decoded = UIImage(data: bytes) {
                    ramCache.setObject(decoded, forKey: key as NSString)
                    img = decoded
                }
            }
        }
        let callbacks = inFlight.removeValue(forKey: key) ?? []
        for cb in callbacks { cb(img) }
    }
}
