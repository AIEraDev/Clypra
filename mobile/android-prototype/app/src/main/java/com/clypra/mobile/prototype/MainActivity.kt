package com.clypra.mobile.prototype

import android.content.pm.ActivityInfo
import android.os.Bundle
import android.view.Choreographer
import androidx.activity.ComponentActivity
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
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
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

class MainActivity : ComponentActivity() {
    private var appStore: PrototypeStore? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
        enableEdgeToEdge()
        setContent {
            val store = remember {
                PrototypeStore().also { s ->
                    appStore = s
                    s.catalogRepo.configureCacheDir(this@MainActivity.filesDir)
                    s.attachAppContext(this@MainActivity)
                    s.attachFavoritePrefs(this@MainActivity)
                    com.clypra.mobile.prototype.engine.VideoExportEngine.cleanupOrphans(this@MainActivity, olderThanMs = 3_600_000L)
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
                    com.clypra.mobile.prototype.platform.AppUpdateManager.checkOnStartup(this@MainActivity)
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
            s.engineSession.onPause()
        }
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        appStore?.refreshRelativeClock()
        appStore?.engineSession?.onResume()
    }

    override fun onDestroy() {
        appStore?.engineSession?.destroy()
        super.onDestroy()
    }

    override fun onKeyDown(keyCode: Int, event: android.view.KeyEvent?): Boolean {
        val store = appStore ?: return super.onKeyDown(keyCode, event)
        if (store.activeProjectId != null) {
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

        // Audio-hardware-locked master clock (with monotonic wall-clock fallback for silent videos)
        LaunchedEffect(store.isPlaying, store.activeProjectId) {
            if (!store.isPlaying) {
                com.clypra.mobile.prototype.engine.AudioPlaybackEngine.stop()
                return@LaunchedEffect
            }
            val engine = com.clypra.mobile.app.ClypraEngine()
            val startNs = System.nanoTime()
            val startPlayhead = store.playheadSec
            var highestPlayhead = startPlayhead
            var lastNs = startNs
            store.activeProject?.let { proj ->
                com.clypra.mobile.prototype.engine.AudioPlaybackEngine.start(
                    proj,
                    startPlayhead,
                    currentPlayhead = { store.playheadSec }
                )
            }
            engine.devLog("playback", "info", "play_start", String.format(java.util.Locale.US, "{\"t\":%.3f}", startPlayhead))
            try {
                while (store.isPlaying) {
                    delay(16L)
                    val nowNs = System.nanoTime()
                    val dtMs = (nowNs - lastNs) / 1_000_000.0
                    lastNs = nowNs
                    if (dtMs > 50.0) {
                        engine.devLog("playback", "warn", "late_tick", String.format(java.util.Locale.US, "{\"dt_ms\":%.1f}", dtMs))
                    }
                    val maxDur = store.activeProject?.totalDurationSec ?: 0.0
                    val rawNext = com.clypra.mobile.prototype.engine.AudioPlaybackEngine.currentTimelineTimeSec()
                        ?: (startPlayhead + (nowNs - startNs) / 1_000_000_000.0)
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

                // Cinema Frame Splice GPU splash overlay (runs on cold launch or Settings replay)
                CinemaFrameSpliceSplash(store)
            }
        }
    }
}
