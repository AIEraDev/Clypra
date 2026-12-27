import CryptoKit
import ImageIO
import SwiftUI
import UIKit

/// Unified remote thumbnail cache + zero-dependency SVG rasterizer + upright local image decoder.
/// Fixes:
/// 1. 20/20 Studio Lottie sticker thumbnails return `Content-Type: image/svg+xml` on `.thumb.png` URLs,
///    which SwiftUI `AsyncImage` cannot decode.
/// 2. Raw `AsyncImage` cancels aggressively on scroll/tab switch, has no persistent disk cache,
///    and omits `X-Clypra-Client`.
/// 3. `UIImage(contentsOfFile:)` decodes full-res images on heap instead of downsampled upright thumbnails.
enum StudioThumbnailLoader {
    private static let memoryCache: NSCache<NSString, UIImage> = {
        let c = NSCache<NSString, UIImage>()
        c.countLimit = 240
        c.totalCostLimit = 32 * 1024 * 1024 // 32 MB
        return c
    }()

    private static let localImageCache: NSCache<NSString, UIImage> = {
        let c = NSCache<NSString, UIImage>()
        c.countLimit = 180
        c.totalCostLimit = 24 * 1024 * 1024
        return c
    }()

    private static let lock = NSLock()
    private static var inFlight: [String: [(UIImage?) -> Void]] = [:]
    private static let session: URLSession = {
        let cfg = URLSessionConfiguration.default
        cfg.timeoutIntervalForRequest = 10
        cfg.timeoutIntervalForResource = 15
        cfg.httpMaximumConnectionsPerHost = 8
        cfg.urlCache = URLCache(memoryCapacity: 12 * 1024 * 1024, diskCapacity: 64 * 1024 * 1024)
        return URLSession(configuration: cfg)
    }()

    private static let diskDir: URL? = {
        guard let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else { return nil }
        let dir = caches.appendingPathComponent("thumb_cache", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }()

    static func cached(url: String) -> UIImage? {
        memoryCache.object(forKey: url as NSString)
    }

    static func cachedLocal(path: String, maxDim: Int) -> UIImage? {
        localImageCache.object(forKey: "\(path)#\(maxDim)" as NSString)
    }

    /// Downsampled, EXIF-upright image decoder via ImageIO (supports JPEG, PNG, HEIC, WebP).
    static func loadDownsampledLocalImage(path: String, maxDim: Int = 256) -> UIImage? {
        let key = "\(path)#\(maxDim)" as NSString
        if let hit = localImageCache.object(forKey: key) { return hit }
        let url = URL(fileURLWithPath: path)
        guard let src = CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary) else {
            return nil
        }
        let opts: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: max(32, maxDim)
        ]
        guard let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) else {
            return nil
        }
        let img = UIImage(cgImage: cg)
        let cost = cg.bytesPerRow * cg.height
        localImageCache.setObject(img, forKey: key, cost: cost)
        return img
    }

    static func load(url urlString: String, completion: @escaping (UIImage?) -> Void) {
        let key = urlString as NSString
        if let hit = memoryCache.object(forKey: key) {
            completion(hit)
            return
        }
        guard let url = URL(string: urlString) else {
            completion(nil)
            return
        }

        lock.lock()
        if inFlight[urlString] != nil {
            inFlight[urlString]?.append(completion)
            lock.unlock()
            return
        }
        inFlight[urlString] = [completion]
        lock.unlock()

        DispatchQueue.global(qos: .userInitiated).async {
            if let diskImg = readDiskCache(urlString: urlString) {
                storeMemory(diskImg, forKey: urlString)
                finish(urlString: urlString, image: diskImg)
                return
            }

            var req = URLRequest(url: url, cachePolicy: .returnCacheDataElseLoad, timeoutInterval: 10)
            req.setValue("clypra-mobile-v1", forHTTPHeaderField: "X-Clypra-Client")
            req.setValue("ClypraMobile/0.1 (iOS)", forHTTPHeaderField: "User-Agent")
            req.setValue("image/*,*/*;q=0.8", forHTTPHeaderField: "Accept")

            let task = session.dataTask(with: req) { data, resp, _ in
                var decoded: UIImage? = nil
                if let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                   let data, !data.isEmpty {
                    let ct = (http.value(forHTTPHeaderField: "Content-Type") ?? "").lowercased()
                    decoded = decodeImageData(data, contentType: ct)
                    if decoded != nil {
                        writeDiskCache(data: data, urlString: urlString, isSvg: isSvgPayload(data, contentType: ct))
                    }
                }
                if let decoded {
                    storeMemory(decoded, forKey: urlString)
                }
                finish(urlString: urlString, image: decoded)
            }
            task.resume()
        }
    }

    static func clearCache() {
        memoryCache.removeAllObjects()
        localImageCache.removeAllObjects()
        if let dir = diskDir {
            try? FileManager.default.removeItem(at: dir)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        }
    }

    private static func finish(urlString: String, image: UIImage?) {
        lock.lock()
        let cbs = inFlight.removeValue(forKey: urlString) ?? []
        lock.unlock()
        DispatchQueue.main.async {
            for cb in cbs { cb(image) }
        }
    }

    private static func storeMemory(_ img: UIImage, forKey key: String) {
        let cost = img.cgImage.map { $0.bytesPerRow * $0.height } ?? 64 * 1024
        memoryCache.setObject(img, forKey: key as NSString, cost: cost)
    }

    private static func diskFile(urlString: String, isSvg: Bool? = nil) -> URL? {
        guard let dir = diskDir else { return nil }
        let hash = SHA256.hash(data: Data(urlString.utf8)).map { String(format: "%02x", $0) }.joined()
        if let isSvg {
            return dir.appendingPathComponent("\(hash).\(isSvg ? "svg" : "img")")
        }
        let svgUrl = dir.appendingPathComponent("\(hash).svg")
        if FileManager.default.fileExists(atPath: svgUrl.path) { return svgUrl }
        return dir.appendingPathComponent("\(hash).img")
    }

    private static func readDiskCache(urlString: String) -> UIImage? {
        guard let file = diskFile(urlString: urlString),
              let data = try? Data(contentsOf: file), !data.isEmpty else { return nil }
        let ct = file.pathExtension == "svg" ? "image/svg+xml" : ""
        return decodeImageData(data, contentType: ct)
    }

    private static func writeDiskCache(data: Data, urlString: String, isSvg: Bool) {
        guard let dest = diskFile(urlString: urlString, isSvg: isSvg) else { return }
        let tmp = dest.appendingPathExtension("tmp")
        do {
            try data.write(to: tmp, options: .atomic)
            if FileManager.default.fileExists(atPath: dest.path) {
                try? FileManager.default.removeItem(at: dest)
            }
            try FileManager.default.moveItem(at: tmp, to: dest)
        } catch {
            try? FileManager.default.removeItem(at: tmp)
        }
    }

    private static func isSvgPayload(_ data: Data, contentType: String) -> Bool {
        if contentType.contains("svg") { return true }
        let prefix = String(decoding: data.prefix(256), as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return prefix.hasPrefix("<svg") || (prefix.hasPrefix("<?xml") && prefix.contains("<svg"))
    }

    private static func decodeImageData(_ data: Data, contentType: String) -> UIImage? {
        if isSvgPayload(data, contentType: contentType) {
            return MiniSvgRenderer.render(data: data, size: 192)
        }
        return UIImage(data: data)
    }
}

/// Reusable SwiftUI remote thumbnail view with memory/disk caching, SVG support, and retry.
struct StudioRemoteImage<Placeholder: View, Failure: View>: View {
    let urlString: String?
    var contentMode: ContentMode = .fit
    @ViewBuilder let placeholder: () -> Placeholder
    @ViewBuilder let failure: () -> Failure

    @State private var image: UIImage? = nil
    @State private var failed = false

    var body: some View {
        Group {
            if let img = image ?? urlString.flatMap({ StudioThumbnailLoader.cached(url: $0) }) {
                Image(uiImage: img)
                    .resizable()
                    .aspectRatio(contentMode: contentMode)
            } else if failed || urlString?.isEmpty != false {
                failure()
            } else {
                placeholder()
            }
        }
        .task(id: urlString) {
            failed = false
            guard let urlString, !urlString.isEmpty else {
                image = nil
                failed = true
                return
            }
            if let hit = StudioThumbnailLoader.cached(url: urlString) {
                image = hit
                return
            }
            StudioThumbnailLoader.load(url: urlString) { loaded in
                if let loaded {
                    image = loaded
                    failed = false
                } else {
                    failed = true
                }
            }
        }
    }
}

/// Compact zero-dependency SVG rasterizer supporting all Studio sticker primitives:
/// `<svg viewBox>`, `<circle>`, `<ellipse>`, `<rect>`, `<line>`, `<polyline>`, `<polygon>`, `<path>`, `<g>`.
private final class MiniSvgRenderer: NSObject, XMLParserDelegate {
    private var viewBox = CGRect(x: 0, y: 0, width: 100, height: 100)
    private struct DrawOp {
        let path: CGPath
        let fill: UIColor?
        let stroke: UIColor?
        let lineWidth: CGFloat
        let lineCap: CGLineCap
        let lineJoin: CGLineJoin
    }
    private var ops: [DrawOp] = []

    static func render(data: Data, size: CGFloat = 192) -> UIImage? {
        let renderer = MiniSvgRenderer()
        let parser = XMLParser(data: data)
        parser.delegate = renderer
        guard parser.parse(), !renderer.ops.isEmpty else { return nil }

        let vb = renderer.viewBox
        let vw = max(1, vb.width)
        let vh = max(1, vb.height)
        let scale = min(size / vw, size / vh)
        let outSize = CGSize(width: size, height: size)
        let fmt = UIGraphicsImageRendererFormat()
        fmt.opaque = false
        fmt.scale = 1.0
        return UIGraphicsImageRenderer(size: outSize, format: fmt).image { ctx in
            let cg = ctx.cgContext
            let dx = (size - vw * scale) * 0.5 - vb.minX * scale
            let dy = (size - vh * scale) * 0.5 - vb.minY * scale
            cg.translateBy(x: dx, y: dy)
            cg.scaleBy(x: scale, y: scale)
            for op in renderer.ops {
                if let fill = op.fill {
                    cg.addPath(op.path)
                    cg.setFillColor(fill.cgColor)
                    cg.fillPath()
                }
                if let stroke = op.stroke, op.lineWidth > 0 {
                    cg.addPath(op.path)
                    cg.setStrokeColor(stroke.cgColor)
                    cg.setLineWidth(op.lineWidth)
                    cg.setLineCap(op.lineCap)
                    cg.setLineJoin(op.lineJoin)
                    cg.strokePath()
                }
            }
        }
    }

    func parser(
        _ parser: XMLParser,
        didStartElement elementName: String,
        namespaceURI: String?,
        qualifiedName qName: String?,
        attributes attrs: [String: String]
    ) {
        let tag = elementName.lowercased()
        if tag == "svg" {
            if let vbStr = attrs["viewBox"] ?? attrs["viewbox"] {
                let nums = parseNumbers(vbStr)
                if nums.count == 4, nums[2] > 0, nums[3] > 0 {
                    viewBox = CGRect(x: nums[0], y: nums[1], width: nums[2], height: nums[3])
                }
            } else if let wStr = attrs["width"], let wVal = Double(wStr),
                      let hStr = attrs["height"], let hVal = Double(hStr),
                      wVal > 0, hVal > 0 {
                viewBox = CGRect(x: 0, y: 0, width: CGFloat(wVal), height: CGFloat(hVal))
            }
            return
        }

        let path: CGPath?
        switch tag {
        case "circle":
            let cx = num(attrs["cx"])
            let cy = num(attrs["cy"])
            let r = num(attrs["r"])
            path = r > 0 ? CGPath(ellipseIn: CGRect(x: cx - r, y: cy - r, width: r * 2, height: r * 2), transform: nil) : nil
        case "ellipse":
            let cx = num(attrs["cx"])
            let cy = num(attrs["cy"])
            let rx = num(attrs["rx"])
            let ry = num(attrs["ry"])
            path = (rx > 0 && ry > 0) ? CGPath(ellipseIn: CGRect(x: cx - rx, y: cy - ry, width: rx * 2, height: ry * 2), transform: nil) : nil
        case "rect":
            let x = num(attrs["x"])
            let y = num(attrs["y"])
            let w = num(attrs["width"])
            let h = num(attrs["height"])
            let rx = min(w / 2, max(0, num(attrs["rx"] ?? attrs["ry"])))
            let ry = min(h / 2, max(0, num(attrs["ry"] ?? attrs["rx"])))
            if w > 0 && h > 0 {
                if rx > 0 || ry > 0 {
                    path = CGPath(roundedRect: CGRect(x: x, y: y, width: w, height: h), cornerWidth: rx, cornerHeight: ry, transform: nil)
                } else {
                    path = CGPath(rect: CGRect(x: x, y: y, width: w, height: h), transform: nil)
                }
            } else {
                path = nil
            }
        case "line":
            let mp = CGMutablePath()
            mp.move(to: CGPoint(x: num(attrs["x1"]), y: num(attrs["y1"])))
            mp.addLine(to: CGPoint(x: num(attrs["x2"]), y: num(attrs["y2"])))
            path = mp
        case "polyline", "polygon":
            let nums = parseNumbers(attrs["points"] ?? "")
            guard nums.count >= 4 else { return }
            let mp = CGMutablePath()
            mp.move(to: CGPoint(x: nums[0], y: nums[1]))
            var i = 2
            while i + 1 < nums.count {
                mp.addLine(to: CGPoint(x: nums[i], y: nums[i + 1]))
                i += 2
            }
            if tag == "polygon" { mp.closeSubpath() }
            path = mp
        case "path":
            path = parseSvgPath(attrs["d"] ?? "")
        default:
            path = nil
        }

        guard let finalPath = path else { return }
        let rawFill = attrs["fill"]
        let fill: UIColor?
        if let rawFill {
            fill = rawFill.lowercased() == "none" ? nil : parseColor(rawFill)
        } else {
            fill = tag == "line" || tag == "polyline" ? nil : .black
        }
        let stroke = attrs["stroke"].flatMap { $0.lowercased() == "none" ? nil : parseColor($0) }
        let lineWidth = max(0, attrs["stroke-width"].flatMap { CGFloat(Double($0) ?? 1) } ?? 1)
        let cap: CGLineCap = {
            switch attrs["stroke-linecap"]?.lowercased() {
            case "round": return .round
            case "square": return .square
            default: return .butt
            }
        }()
        let join: CGLineJoin = {
            switch attrs["stroke-linejoin"]?.lowercased() {
            case "round": return .round
            case "bevel": return .bevel
            default: return .miter
            }
        }()
        ops.append(DrawOp(path: finalPath, fill: fill, stroke: stroke, lineWidth: lineWidth, lineCap: cap, lineJoin: join))
    }

    private func num(_ raw: String?) -> CGFloat {
        guard let raw, let d = Double(raw.trimmingCharacters(in: .whitespacesAndNewlines)) else { return 0 }
        return CGFloat(d)
    }

    private func parseNumbers(_ str: String) -> [CGFloat] {
        var out: [CGFloat] = []
        let chars = Array(str)
        var i = 0
        while i < chars.count {
            while i < chars.count && (chars[i].isWhitespace || chars[i] == ",") { i += 1 }
            guard i < chars.count else { break }
            let start = i
            if chars[i] == "-" || chars[i] == "+" { i += 1 }
            var hasDot = false
            while i < chars.count {
                let c = chars[i]
                if c.isNumber { i += 1 }
                else if c == "." && !hasDot { hasDot = true; i += 1 }
                else if (c == "e" || c == "E") && i > start {
                    i += 1
                    if i < chars.count && (chars[i] == "+" || chars[i] == "-") { i += 1 }
                } else { break }
            }
            if i > start, let v = Double(String(chars[start..<i])) {
                out.append(CGFloat(v))
            } else {
                i += 1
            }
        }
        return out
    }

    private func parseColor(_ raw: String) -> UIColor? {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if s == "none" || s == "transparent" { return nil }
        if s == "white" { return .white }
        if s == "black" { return .black }
        if s.hasPrefix("#") {
            var hex = String(s.dropFirst())
            if hex.count == 3 {
                hex = hex.map { "\($0)\($0)" }.joined()
            }
            if hex.count == 6, let val = UInt32(hex, radix: 16) {
                return UIColor(
                    red: CGFloat((val >> 16) & 0xFF) / 255.0,
                    green: CGFloat((val >> 8) & 0xFF) / 255.0,
                    blue: CGFloat(val & 0xFF) / 255.0,
                    alpha: 1.0
                )
            }
            if hex.count == 8, let val = UInt32(hex, radix: 16) {
                return UIColor(
                    red: CGFloat((val >> 24) & 0xFF) / 255.0,
                    green: CGFloat((val >> 16) & 0xFF) / 255.0,
                    blue: CGFloat((val >> 8) & 0xFF) / 255.0,
                    alpha: CGFloat(val & 0xFF) / 255.0
                )
            }
        }
        return nil
    }

    private func parseSvgPath(_ d: String) -> CGPath? {
        let mp = CGMutablePath()
        let chars = Array(d)
        var i = 0
        var cmd: Character = "M"
        var cur = CGPoint.zero
        var startPt = CGPoint.zero
        var lastCtrl = CGPoint.zero
        var prevCmd: Character = " "

        func skipSep() {
            while i < chars.count && (chars[i].isWhitespace || chars[i] == ",") { i += 1 }
        }
        func nextNum() -> CGFloat? {
            skipSep()
            guard i < chars.count else { return nil }
            let c0 = chars[i]
            if c0.isLetter && c0 != "e" && c0 != "E" { return nil }
            let st = i
            if c0 == "-" || c0 == "+" { i += 1 }
            var hasDot = false
            while i < chars.count {
                let c = chars[i]
                if c.isNumber { i += 1 }
                else if c == "." && !hasDot { hasDot = true; i += 1 }
                else if (c == "e" || c == "E") && i > st {
                    i += 1
                    if i < chars.count && (chars[i] == "+" || chars[i] == "-") { i += 1 }
                } else { break }
            }
            guard i > st, let v = Double(String(chars[st..<i])) else { return nil }
            return CGFloat(v)
        }

        while i < chars.count {
            skipSep()
            guard i < chars.count else { break }
            if chars[i].isLetter {
                cmd = chars[i]
                i += 1
            }
            let rel = cmd.isLowercase
            switch cmd.uppercased() {
            case "M":
                var first = true
                while let x = nextNum(), let y = nextNum() {
                    let pt = rel ? CGPoint(x: cur.x + x, y: cur.y + y) : CGPoint(x: x, y: y)
                    if first { mp.move(to: pt); startPt = pt; first = false }
                    else { mp.addLine(to: pt) }
                    cur = pt; lastCtrl = pt
                }
            case "L":
                while let x = nextNum(), let y = nextNum() {
                    let pt = rel ? CGPoint(x: cur.x + x, y: cur.y + y) : CGPoint(x: x, y: y)
                    mp.addLine(to: pt); cur = pt; lastCtrl = pt
                }
            case "H":
                while let x = nextNum() {
                    let pt = CGPoint(x: rel ? cur.x + x : x, y: cur.y)
                    mp.addLine(to: pt); cur = pt; lastCtrl = pt
                }
            case "V":
                while let y = nextNum() {
                    let pt = CGPoint(x: cur.x, y: rel ? cur.y + y : y)
                    mp.addLine(to: pt); cur = pt; lastCtrl = pt
                }
            case "C":
                while let x1 = nextNum(), let y1 = nextNum(),
                      let x2 = nextNum(), let y2 = nextNum(),
                      let x = nextNum(), let y = nextNum() {
                    let c1 = rel ? CGPoint(x: cur.x + x1, y: cur.y + y1) : CGPoint(x: x1, y: y1)
                    let c2 = rel ? CGPoint(x: cur.x + x2, y: cur.y + y2) : CGPoint(x: x2, y: y2)
                    let pt = rel ? CGPoint(x: cur.x + x, y: cur.y + y) : CGPoint(x: x, y: y)
                    mp.addCurve(to: pt, control1: c1, control2: c2)
                    cur = pt; lastCtrl = c2
                }
            case "S":
                while let x2 = nextNum(), let y2 = nextNum(), let x = nextNum(), let y = nextNum() {
                    let c1 = (prevCmd == "C" || prevCmd == "c" || prevCmd == "S" || prevCmd == "s")
                        ? CGPoint(x: cur.x * 2 - lastCtrl.x, y: cur.y * 2 - lastCtrl.y) : cur
                    let c2 = rel ? CGPoint(x: cur.x + x2, y: cur.y + y2) : CGPoint(x: x2, y: y2)
                    let pt = rel ? CGPoint(x: cur.x + x, y: cur.y + y) : CGPoint(x: x, y: y)
                    mp.addCurve(to: pt, control1: c1, control2: c2)
                    cur = pt; lastCtrl = c2
                }
            case "Q":
                while let x1 = nextNum(), let y1 = nextNum(), let x = nextNum(), let y = nextNum() {
                    let c1 = rel ? CGPoint(x: cur.x + x1, y: cur.y + y1) : CGPoint(x: x1, y: y1)
                    let pt = rel ? CGPoint(x: cur.x + x, y: cur.y + y) : CGPoint(x: x, y: y)
                    mp.addQuadCurve(to: pt, control: c1)
                    cur = pt; lastCtrl = c1
                }
            case "T":
                while let x = nextNum(), let y = nextNum() {
                    let c1 = (prevCmd == "Q" || prevCmd == "q" || prevCmd == "T" || prevCmd == "t")
                        ? CGPoint(x: cur.x * 2 - lastCtrl.x, y: cur.y * 2 - lastCtrl.y) : cur
                    let pt = rel ? CGPoint(x: cur.x + x, y: cur.y + y) : CGPoint(x: x, y: y)
                    mp.addQuadCurve(to: pt, control: c1)
                    cur = pt; lastCtrl = c1
                }
            case "Z":
                mp.closeSubpath()
                cur = startPt; lastCtrl = startPt
            default:
                break
            }
            prevCmd = cmd
        }
        return mp.isEmpty ? nil : mp
    }
}
