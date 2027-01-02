import Foundation
import QuartzCore

public enum ClypraBridgeError: Error, LocalizedError {
    case message(String)

    public var errorDescription: String? {
        switch self {
        case .message(let text): return text
        }
    }
}

/// Real C-ABI Swift wrapper around `ClypraEngineHandle` (`libclypra_engine_ffi.dylib`).
/// Enforces API version handshake, main-queue event delivery, and clean resource teardown.
public final class ClypraEngineHost: @unchecked Sendable {
    private var handle: OpaquePointer?
    private var callbackBoxPtr: UnsafeMutableRawPointer?
    public let apiMajorVersion: UInt16

    private final class CallbackBox {
        let handler: (String) -> Void
        init(handler: @escaping (String) -> Void) { self.handler = handler }
    }

    public init(configJson: String? = nil, onEvent: @escaping (String) -> Void = { _ in }) throws {
        let version = clypra_engine_api_version()
        guard version.major == 1 else {
            throw ClypraBridgeError.message("Incompatible clypra-engine-ffi major version: \(version.major)")
        }
        self.apiMajorVersion = version.major

        let box = CallbackBox { json in
            DispatchQueue.main.async { onEvent(json) }
        }
        let retained = Unmanaged.passRetained(box).toOpaque()
        self.callbackBoxPtr = retained

        var errPtr: UnsafeMutablePointer<CChar>?
        let created: OpaquePointer? = if let configJson {
            configJson.withCString { cStr in
                clypra_engine_create(cStr, Self.cCallback, retained, &errPtr)
            }
        } else {
            clypra_engine_create(nil, Self.cCallback, retained, &errPtr)
        }

        if let created {
            self.handle = created
        } else {
            let msg = Self.consumeString(errPtr) ?? "Unknown engine creation error"
            Unmanaged<CallbackBox>.fromOpaque(retained).release()
            self.callbackBoxPtr = nil
            throw ClypraBridgeError.message(msg)
        }
    }

    deinit {
        if let handle {
            clypra_engine_destroy(handle)
            self.handle = nil
        }
        if let callbackBoxPtr {
            Unmanaged<CallbackBox>.fromOpaque(callbackBoxPtr).release()
            self.callbackBoxPtr = nil
        }
    }

    public func attach(metalLayer: CAMetalLayer, width: UInt32, height: UInt32) throws {
        guard let handle else { return }
        let layerPtr = Unmanaged.passUnretained(metalLayer).toOpaque()
        try Self.checkCall { errPtr in
            clypra_engine_attach_metal_layer(handle, layerPtr, width, height, &errPtr)
        }
    }

    /// Call from the main thread after attaching the CAMetalLayer. wgpu's surface
    /// configuration updates UIKit-owned layer properties and is main-thread-only.
    public func prepareSurface(width: UInt32, height: UInt32) throws {
        guard let handle else { return }
        try Self.checkCall { errPtr in
            clypra_engine_prepare_surface(handle, width, height, &errPtr)
        }
    }

    public func resize(width: UInt32, height: UInt32) throws {
        guard let handle else { return }
        try Self.checkCall { errPtr in
            clypra_engine_resize_surface(handle, width, height, &errPtr)
        }
    }

    public func suspend() throws {
        guard let handle else { return }
        try Self.checkCall { errPtr in clypra_engine_suspend(handle, &errPtr) }
    }

    public func resume() throws {
        guard let handle else { return }
        try Self.checkCall { errPtr in clypra_engine_resume(handle, &errPtr) }
    }

    public func loadScene(json: String) throws {
        guard let handle else { return }
        try Self.checkCall { errPtr in
            json.withCString { cStr in
                clypra_engine_load_scene_json(handle, cStr, &errPtr)
            }
        }
    }

    public func renderFrame() throws {
        guard let handle else { return }
        try Self.checkCall { errPtr in
            clypra_engine_render_to_surface(handle, &errPtr)
        }
    }

    public func telemetryJson() throws -> String {
        guard let handle else { return "{}" }
        var outPtr: UnsafeMutablePointer<CChar>?
        try Self.checkCall { errPtr in
            clypra_engine_telemetry_json(handle, &outPtr, &errPtr)
        }
        return Self.consumeString(outPtr) ?? "{}"
    }

    /// Calls desktop-ported Rust thumbnail extractor (`clypra_engine_extract_thumbnail_rgba`).
    /// Returns upright RGBA bytes alongside `(width, height)`.
    public static func extractThumbnailRgba(
        path: String,
        timeSecs: Double,
        maxHeight: UInt32 = 96
    ) -> (data: Data, width: Int, height: Int)? {
        var outPtr: UnsafeMutablePointer<UInt8>?
        var outLen: UInt32 = 0
        var outW: UInt32 = 0
        var outH: UInt32 = 0
        var errPtr: UnsafeMutablePointer<CChar>?
        let rc = path.withCString { cPath in
            clypra_engine_extract_thumbnail_rgba(
                cPath, timeSecs, maxHeight, &outPtr, &outLen, &outW, &outH, &errPtr
            )
        }
        if let errPtr { clypra_engine_free_string(errPtr) }
        guard rc == 0, let ptr = outPtr, outLen > 0, outW > 0, outH > 0 else {
            if let outPtr, outLen > 0 { clypra_engine_free_buffer(outPtr, outLen) }
            return nil
        }
        let data = Data(bytes: ptr, count: Int(outLen))
        clypra_engine_free_buffer(ptr, outLen)
        return (data, Int(outW), Int(outH))
    }

    public static func initDevLog(rootDir: String) {
        var errPtr: UnsafeMutablePointer<CChar>?
        let _ = rootDir.withCString { cDir in
            clypra_engine_devlog_init(cDir, &errPtr)
        }
        if let errPtr { clypra_engine_free_string(errPtr) }
    }

    public static func devLog(category: String, level: String = "info", msg: String, fieldsJson: String = "{}") {
        category.withCString { cCat in
            level.withCString { cLvl in
                msg.withCString { cMsg in
                    fieldsJson.withCString { cFld in
                        clypra_engine_devlog_write(cCat, cLvl, cMsg, cFld)
                    }
                }
            }
        }
    }

    /// Calls desktop-ported Rust audio decoder (`clypra_engine_decode_audio_f32`).
    /// Returns interleaved packed `f32` PCM samples, or empty array for silent video.
    public static func decodeAudioF32(
        path: String,
        sourceStartSecs: Double,
        durationSecs: Double,
        sampleRate: UInt32 = 48_000,
        channels: UInt16 = 2
    ) -> [Float] {
        var outPtr: UnsafeMutablePointer<Float>?
        var outSamples: UInt32 = 0
        var errPtr: UnsafeMutablePointer<CChar>?
        let rc = path.withCString { cPath in
            clypra_engine_decode_audio_f32(
                cPath,
                sourceStartSecs,
                durationSecs,
                sampleRate,
                channels,
                &outPtr,
                &outSamples,
                &errPtr
            )
        }
        if let errPtr { clypra_engine_free_string(errPtr) }
        guard rc == 0, let ptr = outPtr, outSamples > 0 else {
            if let outPtr, outSamples > 0 {
                clypra_engine_free_buffer(UnsafeMutableRawPointer(outPtr).assumingMemoryBound(to: UInt8.self), outSamples * 4)
            }
            return []
        }
        let samples = Array(UnsafeBufferPointer(start: ptr, count: Int(outSamples)))
        clypra_engine_free_buffer(UnsafeMutableRawPointer(ptr).assumingMemoryBound(to: UInt8.self), outSamples * 4)
        return samples
    }

    /// Requests immediate cancellation of any in-flight Whisper transcription.
    static func cancelTranscribe() {
        clypra_engine_cancel_transcribe()
    }

    /// Calls shared Rust on-device Whisper transcription (`clypra_engine_transcribe_json`).
    static func transcribeJson(
        modelPath: String,
        mediaPath: String,
        sourceStartSecs: Double,
        durationSecs: Double,
        language: String? = nil
    ) -> Result<String, ClypraBridgeError> {
        guard !modelPath.isEmpty, !mediaPath.isEmpty else {
            return .failure(.message("Missing model or media path."))
        }
        var outJson: UnsafeMutablePointer<CChar>? = nil
        var outErr: UnsafeMutablePointer<CChar>? = nil
        let rc: Int32 = modelPath.withCString { cModel in
            mediaPath.withCString { cMedia in
                if let lang = language, !lang.isEmpty {
                    return lang.withCString { cLang in
                        clypra_engine_transcribe_json(cModel, cMedia, sourceStartSecs, durationSecs, cLang, &outJson, &outErr)
                    }
                } else {
                    return clypra_engine_transcribe_json(cModel, cMedia, sourceStartSecs, durationSecs, nil, &outJson, &outErr)
                }
            }
        }
        defer {
            if let outJson { clypra_engine_free_string(outJson) }
            if let outErr { clypra_engine_free_string(outErr) }
        }
        if rc == 0, let outJson {
            return .success(String(cString: outJson))
        }
        let msg = outErr.map { String(cString: $0) } ?? "Whisper transcription failed (code \(rc))."
        return .failure(.message(msg))
    }

    /// Resolves a `"builtin:<id>"` preset or `.cube` file path via Rust `ParsedLut3D`
    /// for bit-exact CoreImage `CIColorCube` export parity.
    static func loadLutRgba8(lutKey: String) -> (size: Int, rgba8: Data)? {
        guard !lutKey.isEmpty else { return nil }
        var outPtr: UnsafeMutablePointer<UInt8>? = nil
        var outLen: UInt32 = 0
        var outSize: UInt32 = 0
        var outErr: UnsafeMutablePointer<CChar>? = nil
        let rc = lutKey.withCString { cKey in
            clypra_engine_lut_rgba8(cKey, &outPtr, &outLen, &outSize, &outErr)
        }
        if let outErr { clypra_engine_free_string(outErr) }
        guard rc == 0, let ptr = outPtr, outLen > 0, outSize >= 2 else {
            if let outPtr, outLen > 0 { clypra_engine_free_buffer(outPtr, outLen) }
            return nil
        }
        let data = Data(bytes: ptr, count: Int(outLen))
        clypra_engine_free_buffer(ptr, outLen)
        return (Int(outSize), data)
    }

    private static let cCallback: ClypraEventCallback = { eventPtr, userData in
        guard let eventPtr, let userData else { return }
        let json = String(cString: eventPtr)
        let box = Unmanaged<CallbackBox>.fromOpaque(userData).takeUnretainedValue()
        box.handler(json)
    }

    private static func checkCall(_ body: (inout UnsafeMutablePointer<CChar>?) -> Int32) throws {
        var errPtr: UnsafeMutablePointer<CChar>?
        let rc = body(&errPtr)
        if rc != 0 {
            let msg = consumeString(errPtr) ?? "Engine error code \(rc)"
            throw ClypraBridgeError.message(msg)
        }
    }

    private static func consumeString(_ ptr: UnsafeMutablePointer<CChar>?) -> String? {
        guard let ptr else { return nil }
        let text = String(cString: ptr)
        clypra_engine_free_string(ptr)
        return text
    }
}
