package com.clypra.mobile.prototype.engine

import android.os.Handler
import android.os.Looper
import android.view.Surface
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * Thread-safe lifecycle controller around [ClypraEngineBridge].
 * Runs all native wgpu/FFmpeg calls on a dedicated single-thread executor so
 * the Compose main thread never stalls during initialization, scene loading, or rendering.
 */
class NativeEngineSession {
    private val bridge = ClypraEngineBridge()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val executor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "clypra-native-engine").apply { isDaemon = true }
    }
    private val initialized = AtomicBoolean(false)
    private val surfaceAttached = AtomicBoolean(false)
    private val renderInFlight = AtomicBoolean(false)
    @Volatile private var pendingSceneJson: String? = null
    private val generationCounter = AtomicLong(0L)

    var isLibraryLoaded by mutableStateOf(bridge.isNativeAvailable)
        private set
    var isEngineReady by mutableStateOf(false)
        private set
    var isSurfaceReady by mutableStateOf(false)
        private set
    var apiMajorVersion by mutableIntStateOf(-1)
        private set
    var statusMessage by mutableStateOf(if (bridge.isNativeAvailable) "Initializing Rust engine…" else "Native libs absent")
        private set
    var lastError by mutableStateOf<String?>(null)
        private set
    var framesSubmitted by mutableLongStateOf(0L)
        private set
    var lastTelemetryJson by mutableStateOf("{}")
        private set
    var lastBackendLabel by mutableStateOf("wgpu")
        private set

    fun initializeAsync() {
        if (!bridge.isNativeAvailable) {
            isLibraryLoaded = false
            statusMessage = "Native libs absent"
            return
        }
        if (initialized.getAndSet(true)) return
        executor.execute {
            val ok = bridge.create()
            if (ok) {
                val version = com.clypra.mobile.app.ClypraEngine().let {
                    if (it.isLoaded) it.apiVersion() else -1
                }
                val telemetry = bridge.telemetryJson()
                mainHandler.post {
                    apiMajorVersion = version
                    lastTelemetryJson = telemetry
                    isEngineReady = true
                    lastError = null
                    statusMessage = "Rust v$version Ready"
                    parseTelemetrySummary(telemetry)
                }
            } else {
                initialized.set(false)
                mainHandler.post {
                    isEngineReady = false
                    lastError = "Failed to create Rust Engine instance"
                    statusMessage = "Engine init failed"
                }
            }
        }
    }

    fun attachSurface(surface: Surface, width: Int, height: Int) {
        if (!isEngineReady || width <= 0 || height <= 0) return
        executor.execute {
            val res = bridge.attachSurface(surface, width, height)
            if (res == "OK") {
                surfaceAttached.set(true)
                mainHandler.post {
                    isSurfaceReady = true
                    lastError = null
                    statusMessage = "Rust v$apiMajorVersion · Surface ${width}×${height}"
                }
            } else {
                surfaceAttached.set(false)
                mainHandler.post {
                    isSurfaceReady = false
                    lastError = res
                    statusMessage = "Surface error"
                }
            }
        }
    }

    fun resizeSurface(width: Int, height: Int) {
        if (!surfaceAttached.get() || width <= 0 || height <= 0) return
        executor.execute {
            val res = bridge.resizeSurface(width, height)
            if (res != "OK") {
                mainHandler.post { lastError = res }
            } else {
                mainHandler.post { statusMessage = "Rust v$apiMajorVersion · Surface ${width}×${height}" }
            }
        }
    }

    fun detachSurface() {
        pendingSceneJson = null
        if (!surfaceAttached.getAndSet(false)) return
        isSurfaceReady = false
        executor.execute {
            bridge.suspendEngine()
        }
    }

    fun renderSceneAsync(sceneJson: String) {
        if (!isEngineReady || !surfaceAttached.get()) return
        // Coalesce rapid live drag/resize updates so the newest transform always renders next.
        pendingSceneJson = sceneJson
        if (!renderInFlight.compareAndSet(false, true)) return
        executor.execute {
            try {
                while (surfaceAttached.get()) {
                    val nextJson = pendingSceneJson ?: break
                    pendingSceneJson = null
                    val res = bridge.loadAndRender(nextJson)
                    if (res == "OK") {
                        val tel = if (pendingSceneJson == null) bridge.telemetryJson() else null
                        mainHandler.post {
                            framesSubmitted++
                            lastError = null
                            if (tel != null) {
                                lastTelemetryJson = tel
                                parseTelemetrySummary(tel)
                            }
                        }
                    } else if (!res.startsWith("FALLBACK")) {
                        mainHandler.post { lastError = res }
                    }
                }
            } finally {
                renderInFlight.set(false)
                // Guard against a write racing right after the loop exited and before flag reset.
                val leftover = pendingSceneJson
                if (leftover != null && surfaceAttached.get()) {
                    renderSceneAsync(leftover)
                }
            }
        }
    }

    fun refreshTelemetryAsync() {
        if (!isEngineReady) return
        executor.execute {
            val tel = bridge.telemetryJson()
            mainHandler.post {
                lastTelemetryJson = tel
                parseTelemetrySummary(tel)
            }
        }
    }

    fun nextGeneration(): Long = generationCounter.incrementAndGet()

    fun onPause() {
        if (!isEngineReady) return
        executor.execute { bridge.suspendEngine() }
    }

    fun onResume() {
        if (!isEngineReady) return
        executor.execute { bridge.resumeEngine() }
    }

    fun destroy() {
        surfaceAttached.set(false)
        isSurfaceReady = false
        isEngineReady = false
        initialized.set(false)
        executor.execute { bridge.destroy() }
        executor.shutdown()
    }

    private fun parseTelemetrySummary(json: String) {
        if (json.isBlank() || json == "{}") return
        runCatching {
            val obj = JSONObject(json)
            val backend = obj.optString("backend", "").ifBlank { obj.optString("graphicsBackend", "wgpu") }
            if (backend.isNotBlank()) lastBackendLabel = backend
        }
    }
}
