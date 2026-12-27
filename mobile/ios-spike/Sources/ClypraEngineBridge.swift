import Foundation
import QuartzCore
import ClypraEngineFFI

public enum ClypraBridgeError: Error, LocalizedError {
    case message(String)

    public var errorDescription: String? {
        switch self {
        case .message(let text): return text
        }
    }
}

/// Host wrapper around `ClypraEngineHandle` enforcing version handshake,
/// thread-safe event delivery onto the main actor/queue, and clean teardown.
public final class ClypraEngineHost {
    private var handle: OpaquePointer?
    private let onEvent: (String) -> Void
    private var callbackBoxPtr: UnsafeMutableRawPointer?

    private final class CallbackBox {
        let handler: (String) -> Void
        init(handler: @escaping (String) -> Void) {
            self.handler = handler
        }
    }

    public init(configJson: String? = nil, onEvent: @escaping (String) -> Void) throws {
        self.onEvent = onEvent
        let version = clypra_engine_api_version()
        guard version.major == 1 else {
            throw ClypraBridgeError.message("Incompatible clypra-engine-ffi major version: \(version.major)")
        }

        let box = CallbackBox(handler: { json in
            DispatchQueue.main.async {
                onEvent(json)
            }
        })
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

    public func resize(width: UInt32, height: UInt32) throws {
        guard let handle else { return }
        try Self.checkCall { errPtr in
            clypra_engine_resize_surface(handle, width, height, &errPtr)
        }
    }

    public func surfaceLost() throws {
        guard let handle else { return }
        try Self.checkCall { errPtr in
            clypra_engine_surface_lost(handle, &errPtr)
        }
    }

    public func suspend() throws {
        guard let handle else { return }
        try Self.checkCall { errPtr in
            clypra_engine_suspend(handle, &errPtr)
        }
    }

    public func resume() throws {
        guard let handle else { return }
        try Self.checkCall { errPtr in
            clypra_engine_resume(handle, &errPtr)
        }
    }

    public func loadScene(json: String) throws {
        guard let handle else { return }
        try Self.checkCall { errPtr in
            json.withCString { cStr in
                clypra_engine_load_scene_json(handle, cStr, &errPtr)
            }
        }
    }

    public func dispatch(commandJson: String) throws {
        guard let handle else { return }
        try Self.checkCall { errPtr in
            commandJson.withCString { cStr in
                clypra_engine_dispatch_json(handle, cStr, &errPtr)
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
