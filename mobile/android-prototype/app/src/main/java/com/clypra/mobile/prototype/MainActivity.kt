package com.clypra.mobile.prototype

import android.content.Intent
import android.content.pm.ActivityInfo
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.Choreographer
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.FastOutLinearInEasing
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutVertically
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.zIndex
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.prototype.platform.RealMediaImporter
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.persistence.PersistedAppState
import com.clypra.mobile.prototype.persistence.ProjectPersistence
import com.clypra.mobile.prototype.theme.ClypraRadius
import com.clypra.mobile.prototype.theme.ClypraSpacing
import com.clypra.mobile.prototype.theme.ClypraTheme
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import com.clypra.mobile.prototype.ui.CinemaFrameSpliceSplash
import com.clypra.mobile.prototype.ui.editor.EditorScreen
import com.clypra.mobile.prototype.ui.home.HomeShell
import com.clypra.mobile.prototype.ui.ThemeTransitionHost
import kotlinx.coroutines.delay
import java.util.concurrent.Executors

class MainActivity : ComponentActivity() {
    private var appStore: PrototypeStore? = null
    private val shareImportExecutor = Executors.newSingleThreadExecutor()
    private val shareImportSeq = java.util.concurrent.atomic.AtomicLong(0L)
    private var networkCallback: android.net.ConnectivityManager.NetworkCallback? = null
    private var connectivityManager: android.net.ConnectivityManager? = null

    private fun registerNetworkMonitor(store: PrototypeStore) {
        val cm = getSystemService(android.net.ConnectivityManager::class.java) ?: return
        connectivityManager = cm
        val activeCaps = cm.getNetworkCapabilities(cm.activeNetwork)
        store.isDeviceOnline = activeCaps?.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET) == true &&
            activeCaps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_VALIDATED)
        val callback = object : android.net.ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: android.net.Network) {
                runOnUiThread { store.isDeviceOnline = true }
            }
            override fun onLost(network: android.net.Network) {
                val stillOnline = cm.getNetworkCapabilities(cm.activeNetwork)
                    ?.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
                runOnUiThread { store.isDeviceOnline = stillOnline }
            }
            override fun onCapabilitiesChanged(
                network: android.net.Network,
                caps: android.net.NetworkCapabilities
            ) {
                val online = caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                    caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_VALIDATED)
                runOnUiThread { store.isDeviceOnline = online }
            }
        }
        networkCallback = callback
        runCatching { cm.registerDefaultNetworkCallback(callback) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
        // Start with dark system bar icons matching the dark cold splash background.
        val splashBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)
        enableEdgeToEdge(statusBarStyle = splashBarStyle, navigationBarStyle = splashBarStyle)
        val coldShareIntent = if (savedInstanceState == null && hasIncomingMediaIntent(intent)) intent else null
        setContent {
            val store = remember {
                PrototypeStore().also { s ->
                    appStore = s
                    if (coldShareIntent != null) {
                        s.skipInitialSplash = true
                    }
                    s.catalogRepo.configureCacheDir(this@MainActivity.filesDir)
                    com.clypra.mobile.prototype.engine.ClipAnimationCatalog.configureCacheDir(this@MainActivity.filesDir)
                    s.attachAppContext(this@MainActivity)
                    s.attachFavoritePrefs(this@MainActivity)
                    com.clypra.mobile.prototype.persistence.UnifiedMobileCache.enforceBudgetsAsync(this@MainActivity)
                    ProjectPersistence.load(this@MainActivity)?.let { saved ->
                        s.darkTheme = saved.darkTheme
                        s.defaultAspect = saved.defaultAspect
                        s.defaultFps = saved.defaultFps
                        s.previewQuality = saved.previewQuality
                        s.proxyEditingEnabled = saved.proxyEditingEnabled
                        s.autoSaveEnabled = saved.autoSaveEnabled
                        s.scenario = s.scenario.copy(
                            magneticSnapEnabled = saved.magneticSnapEnabled,
                            hapticsEnabled = saved.hapticsEnabled,
                            reduceMotion = saved.reduceMotion,
                            isOnline = saved.isOnline
                        )
                        s.themeTransitionStyle = runCatching {
                            com.clypra.mobile.prototype.ui.ThemeTransitionStyle.valueOf(saved.themeTransitionStyle)
                        }.getOrDefault(com.clypra.mobile.prototype.ui.ThemeTransitionStyle.RANDOM)
                        s.projects = saved.projects
                        s.syncSeqWithLoadedProjects(saved.projects)
                    }
                    s.engineSession.initializeAsync()
                    registerNetworkMonitor(s)
                    if (s.effectiveIsOnline) {
                        com.clypra.mobile.prototype.platform.AppUpdateManager.checkOnStartup(this@MainActivity)
                    }
                }
            }
            LaunchedEffect(store.effectiveIsOnline) {
                com.clypra.mobile.prototype.engine.StudioTextEffectRenderer.setOffline(!store.effectiveIsOnline)
            }
            LaunchedEffect(store.darkTheme) {
                val style = if (store.darkTheme) {
                    SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)
                } else {
                    SystemBarStyle.light(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT)
                }
                enableEdgeToEdge(statusBarStyle = style, navigationBarStyle = style)
            }
            LaunchedEffect(Unit) {
                if (coldShareIntent != null) {
                    consumeShareIntent(coldShareIntent, store)
                }
            }
            LaunchedEffect(
                store.projects,
                store.darkTheme,
                store.defaultAspect,
                store.defaultFps,
                store.previewQuality,
                store.proxyEditingEnabled,
                store.autoSaveEnabled,
                store.scenario.magneticSnapEnabled,
                store.scenario.hapticsEnabled,
                store.scenario.reduceMotion,
                store.scenario.isOnline,
                store.themeTransitionStyle
            ) {
                if (!store.autoSaveEnabled) return@LaunchedEffect
                delay(450L)
                ProjectPersistence.save(
                    this@MainActivity,
                    PersistedAppState(
                        darkTheme = store.darkTheme,
                        defaultAspect = store.defaultAspect,
                        defaultFps = store.defaultFps,
                        previewQuality = store.previewQuality,
                        proxyEditingEnabled = store.proxyEditingEnabled,
                        autoSaveEnabled = store.autoSaveEnabled,
                        projects = store.projects,
                        magneticSnapEnabled = store.scenario.magneticSnapEnabled,
                        hapticsEnabled = store.scenario.hapticsEnabled,
                        reduceMotion = store.scenario.reduceMotion,
                        isOnline = store.scenario.isOnline,
                        themeTransitionStyle = store.themeTransitionStyle.name
                    )
                )
            }
            ClypraPrototypeApp(store)
        }
    }

    override fun onPause() {
        appStore?.let { s ->
            s.activeProject?.let { proj ->
                com.clypra.mobile.prototype.ui.components.ProjectThumbnailService.captureAndSave(
                    this,
                    proj,
                    preferredTimeSec = s.playheadSec,
                    force = true
                ) {
                    s.thumbnailVersion += 1
                }
            }
            if (s.autoSaveEnabled) {
                ProjectPersistence.save(
                    this,
                    PersistedAppState(
                        darkTheme = s.darkTheme,
                        defaultAspect = s.defaultAspect,
                        defaultFps = s.defaultFps,
                        previewQuality = s.previewQuality,
                        proxyEditingEnabled = s.proxyEditingEnabled,
                        autoSaveEnabled = s.autoSaveEnabled,
                        projects = s.projects,
                        magneticSnapEnabled = s.scenario.magneticSnapEnabled,
                        hapticsEnabled = s.scenario.hapticsEnabled,
                        reduceMotion = s.scenario.reduceMotion,
                        isOnline = s.scenario.isOnline,
                        themeTransitionStyle = s.themeTransitionStyle.name
                    )
                )
            }
            s.isPlaying = false
            com.clypra.mobile.prototype.engine.AudioPlaybackEngine.stop()
            s.engineSession.onPause()
        }
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        appStore?.refreshRelativeClock()
        appStore?.engineSession?.onResume()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val store = appStore ?: return
        if (hasIncomingMediaIntent(intent)) {
            consumeShareIntent(intent, store)
        }
    }

    private fun hasIncomingMediaIntent(intent: Intent?): Boolean {
        val action = intent?.action ?: return false
        return action == Intent.ACTION_SEND ||
            action == Intent.ACTION_SEND_MULTIPLE ||
            action == Intent.ACTION_VIEW
    }

    @Suppress("DEPRECATION")
    private fun extractSharedUris(intent: Intent?): List<Uri> {
        if (intent == null) return emptyList()
        val collected = LinkedHashSet<Uri>()
        when (intent.action) {
            Intent.ACTION_SEND -> {
                val streamUri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
                } else {
                    intent.getParcelableExtra(Intent.EXTRA_STREAM)
                }
                if (streamUri != null) collected.add(streamUri)
            }
            Intent.ACTION_SEND_MULTIPLE -> {
                val streamList = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
                } else {
                    intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM)
                }
                streamList?.filterNotNull()?.let { collected.addAll(it) }
            }
            Intent.ACTION_VIEW -> {
                intent.data?.let { collected.add(it) }
            }
        }
        if (collected.isEmpty()) {
            intent.clipData?.let { clipData ->
                for (i in 0 until clipData.itemCount) {
                    clipData.getItemAt(i)?.uri?.let { collected.add(it) }
                }
            }
        }
        return collected.filter { uri ->
            val scheme = uri.scheme?.lowercase()
            scheme == "content" || scheme == "file"
        }
    }

    private fun consumeShareIntent(intent: Intent?, store: PrototypeStore) {
        val uris = extractSharedUris(intent)
        val mime = intent?.type?.lowercase().orEmpty()
        setIntent(Intent(Intent.ACTION_MAIN))
        if (uris.isEmpty()) {
            store.showToast("Couldn't open shared media. File may be unavailable or unsupported.")
            return
        }
        val label = when {
            uris.size > 1 -> "Opening ${uris.size} shared items…"
            mime.startsWith("image/") -> "Opening shared photo…"
            mime.startsWith("video/") -> "Opening shared video…"
            else -> "Opening shared media…"
        }
        store.skipInitialSplash = true
        store.sharedImportLabel = label
        store.isImportingSharedMedia = true

        val mySeq = shareImportSeq.incrementAndGet()
        val appCtx = applicationContext
        shareImportExecutor.execute {
            val imported = RealMediaImporter.importUris(appCtx, uris)
            runOnUiThread {
                if (isDestroyed || isFinishing || mySeq != shareImportSeq.get()) return@runOnUiThread
                store.isImportingSharedMedia = false
                store.openSharedMediaAssets(imported, totalRequested = uris.size)
            }
        }
    }

    override fun onDestroy() {
        networkCallback?.let { cb ->
            runCatching { connectivityManager?.unregisterNetworkCallback(cb) }
        }
        networkCallback = null
        shareImportExecutor.shutdownNow()
        appStore?.engineSession?.destroy()
        super.onDestroy()
    }

    override fun onKeyDown(keyCode: Int, event: android.view.KeyEvent?): Boolean {
        val store = appStore ?: return super.onKeyDown(keyCode, event)
        val imm = getSystemService(INPUT_METHOD_SERVICE) as? android.view.inputmethod.InputMethodManager
        val typingInField = currentFocus is android.widget.EditText || imm?.isAcceptingText == true
        if (store.activeProjectId != null && !typingInField) {
            val isCtrlOrMeta = event?.isCtrlPressed == true || event?.isMetaPressed == true
            when (keyCode) {
                android.view.KeyEvent.KEYCODE_SPACE -> {
                    store.isPlaying = !store.isPlaying
                    return true
                }
                android.view.KeyEvent.KEYCODE_S -> {
                    store.splitSelectedClip()
                    return true
                }
                android.view.KeyEvent.KEYCODE_FORWARD_DEL,
                android.view.KeyEvent.KEYCODE_DEL -> {
                    store.deleteSelectedClip()
                    return true
                }
                android.view.KeyEvent.KEYCODE_Z -> {
                    if (isCtrlOrMeta) {
                        if (event?.isShiftPressed == true) store.redo() else store.undo()
                        return true
                    }
                }
            }
        }
        return super.onKeyDown(keyCode, event)
    }
}

@Composable
private fun ClypraPrototypeApp(store: PrototypeStore) {
    ClypraTheme(darkTheme = store.darkTheme) {
        val palette = LocalClypraPalette.current

        // Keep relative project timestamps ("Just now" → "1m ago" → "2m ago") fresh automatically
        LaunchedEffect(Unit) {
            while (true) {
                delay(30_000L)
                store.refreshRelativeClock()
            }
        }

        // Init structured JSONL dev_logs under files/dev_logs/<session>/events.jsonl
        val appFilesDir = androidx.compose.ui.platform.LocalContext.current.filesDir.absolutePath
        LaunchedEffect(Unit) {
            val engine = com.clypra.mobile.app.ClypraEngine()
            if (engine.initDevLog(appFilesDir)) {
                engine.devLog("lifecycle", "info", "android_app_started", "{\"version\":\"${com.clypra.mobile.prototype.BuildConfig.VERSION_NAME}\"}")
            }
        }

        // Audio-hardware-locked master clock (with monotonic wall-clock fallback for silent videos).
        // Keyed on audible clip trim/timing signature so trimming/moving/speed edits during playback
        // immediately re-anchor and re-decode audio instead of playing stale pre-trim buffers.
        val audioSyncSig = store.activeProject?.clips
            ?.filter { it.kind == com.clypra.mobile.prototype.model.ClipKind.VIDEO || it.kind == com.clypra.mobile.prototype.model.ClipKind.AUDIO }
            ?.joinToString("|") {
                String.format(
                    java.util.Locale.US,
                    "%s:%s:%.4f:%.4f:%.4f:%.3f:%.3f",
                    it.id, it.trackId, it.startTimeSec, it.durationSec, it.trimStartSec, it.speed, it.volume
                )
            } ?: ""
        LaunchedEffect(store.isPlaying, store.activeProjectId, audioSyncSig) {
            if (!store.isPlaying) {
                com.clypra.mobile.prototype.engine.AudioPlaybackEngine.stop()
                return@LaunchedEffect
            }
            val engine = com.clypra.mobile.app.ClypraEngine()
            var wallAnchorNs = System.nanoTime()
            var wallAnchorSec = store.playheadSec
            var highestPlayhead = wallAnchorSec
            var lastNs = wallAnchorNs
            var audioWasDriving = false
            store.activeProject?.let { proj ->
                com.clypra.mobile.prototype.engine.AudioPlaybackEngine.start(
                    proj,
                    wallAnchorSec,
                    currentPlayhead = { store.playheadSec }
                )
            }
            engine.devLog("playback", "info", "play_start", String.format(java.util.Locale.US, "{\"t\":%.3f}", wallAnchorSec))
            try {
                while (store.isPlaying) {
                    delay(16L)
                    val nowNs = System.nanoTime()
                    val dtMs = (nowNs - lastNs) / 1_000_000.0
                    lastNs = nowNs
                    if (dtMs > 50.0) {
                        engine.devLog("playback", "warn", "late_tick", String.format(java.util.Locale.US, "{\"dt_ms\":%.1f}", dtMs))
                    }
                    // Detect manual seek/scrub while playing (especially backward) and re-anchor clock + audio.
                    if (store.playheadSec < highestPlayhead - 0.08) {
                        wallAnchorSec = store.playheadSec
                        wallAnchorNs = nowNs
                        highestPlayhead = wallAnchorSec
                        audioWasDriving = false
                        store.activeProject?.let { proj ->
                            com.clypra.mobile.prototype.engine.AudioPlaybackEngine.start(
                                proj,
                                wallAnchorSec,
                                currentPlayhead = { store.playheadSec }
                            )
                        }
                        continue
                    }
                    val maxDur = store.activeProject?.totalDurationSec ?: 0.0
                    val audioNow = com.clypra.mobile.prototype.engine.AudioPlaybackEngine.currentTimelineTimeSec()
                    val rawNext = if (audioNow != null) {
                        audioWasDriving = true
                        wallAnchorSec = audioNow
                        wallAnchorNs = nowNs
                        audioNow
                    } else {
                        if (audioWasDriving) {
                            audioWasDriving = false
                            wallAnchorSec = highestPlayhead
                            wallAnchorNs = nowNs
                        }
                        wallAnchorSec + (nowNs - wallAnchorNs) / 1_000_000_000.0
                    }
                    val next = maxOf(highestPlayhead, rawNext)
                    highestPlayhead = next
                    if (next >= maxDur) {
                        com.clypra.mobile.prototype.engine.AudioPlaybackEngine.stop()
                        store.playheadSec = maxDur
                        store.isPlaying = false
                        engine.devLog("playback", "info", "play_eof", String.format(java.util.Locale.US, "{\"t\":%.3f}", maxDur))
                    } else {
                        store.playheadSec = next
                    }
                }
            } finally {
                com.clypra.mobile.prototype.engine.AudioPlaybackEngine.stop()
            }
        }

        // Auto-dismiss toast
        LaunchedEffect(store.toast?.id) {
            if (store.toast != null) {
                delay(2400L)
                store.toast = null
            }
        }

        // Live Frame-Time HUD via Android Choreographer
        DisposableEffect(store.scenario.showFrameHud) {
            if (!store.scenario.showFrameHud) return@DisposableEffect onDispose {}
            var lastNs = 0L
            val cb = object : Choreographer.FrameCallback {
                override fun doFrame(frameTimeNanos: Long) {
                    if (lastNs != 0L) {
                        val ms = (frameTimeNanos - lastNs) / 1_000_000f
                        store.lastFrameMs = ms
                        store.fpsEstimate = if (ms > 0.1f) (1000f / ms).toInt().coerceIn(1, 120) else 60
                    }
                    lastNs = frameTimeNanos
                    Choreographer.getInstance().postFrameCallback(this)
                }
            }
            Choreographer.getInstance().postFrameCallback(cb)
            onDispose { Choreographer.getInstance().removeFrameCallback(cb) }
        }

        var lastEditorProject by remember { mutableStateOf(store.activeProject) }
        LaunchedEffect(store.activeProjectId) {
            if (store.activeProjectId != null) {
                store.activeProject?.let { lastEditorProject = it }
            }
        }

        ThemeTransitionHost(store = store) {
            Box(Modifier.fillMaxSize()) {
                // Keep HomeShell always mounted underneath so Editor slides down cleanly over it.
                HomeShell(store)

                AnimatedVisibility(
                    visible = store.activeProjectId != null,
                    enter = slideInHorizontally(animationSpec = tween(320, easing = FastOutSlowInEasing)) { it },
                    exit = slideOutVertically(animationSpec = tween(280, easing = FastOutLinearInEasing)) { (it * 1.25f).toInt() },
                    modifier = Modifier
                        .fillMaxSize()
                        .zIndex(2f)
                ) {
                    EditorScreen(store, fallbackProject = lastEditorProject)
                }

                // Toast Pill with optional Undo action
                store.toast?.let { msg ->
                    Surface(
                        color = palette.surfaceFloating,
                        shape = RoundedCornerShape(ClypraRadius.pill),
                        shadowElevation = 8.dp,
                        modifier = Modifier
                            .align(Alignment.BottomCenter)
                            .padding(bottom = 86.dp)
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = ClypraSpacing.lg, vertical = ClypraSpacing.xs),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(msg.text, color = palette.textPrimary, fontSize = 13.sp)
                            if (msg.canUndo && store.canUndo) {
                                Spacer(Modifier.width(ClypraSpacing.sm))
                                TextButton(onClick = { store.undo(); store.toast = null }) {
                                    Text("Undo", color = palette.accentPrimary, fontWeight = FontWeight.Bold)
                                }
                            }
                        }
                    }
                }

                // Frame-Time HUD (when toggled in Debug Menu)
                if (store.scenario.showFrameHud) {
                    Box(
                        modifier = Modifier
                            .align(Alignment.TopEnd)
                            .statusBarsPadding()
                            .padding(top = 52.dp, end = 8.dp)
                            .background(Color.Black.copy(alpha = 0.78f), RoundedCornerShape(6.dp))
                            .padding(horizontal = 8.dp, vertical = 4.dp)
                    ) {
                        Text(
                            "${store.fpsEstimate} FPS · ${String.format("%.1f", store.lastFrameMs)} ms",
                            color = if (store.lastFrameMs <= 16.7f) palette.success else palette.warning,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Bold
                        )
                    }
                }

                // Incoming share import overlay (keeps navigation crisp while probing & copying media)
                if (store.isImportingSharedMedia) {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .zIndex(9f)
                            .background(Color(0xE6070A0E))
                            .clickable(
                                interactionSource = remember { MutableInteractionSource() },
                                indication = null,
                                onClick = {}
                            ),
                        contentAlignment = Alignment.Center
                    ) {
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.Center
                        ) {
                            CircularProgressIndicator(
                                color = palette.accentPrimary,
                                strokeWidth = 3.dp,
                                modifier = Modifier.size(34.dp)
                            )
                            Spacer(Modifier.height(16.dp))
                            Text(
                                store.sharedImportLabel,
                                color = Color(0xFFEDF2F4),
                                fontSize = 15.sp,
                                fontWeight = FontWeight.Medium
                            )
                        }
                    }
                }

                // Cinema Frame Splice GPU splash overlay (runs on cold launch or Settings replay)
                CinemaFrameSpliceSplash(store)
            }
        }
    }
}
