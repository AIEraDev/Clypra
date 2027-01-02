package com.clypra.mobile.prototype.ui.editor

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.foundation.Image
import androidx.compose.ui.graphics.asImageBitmap
import com.clypra.mobile.prototype.engine.StudioTextEffectRenderer
import com.clypra.mobile.prototype.model.TextEffectRenderSpec
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.viewinterop.AndroidView
import android.view.SurfaceHolder
import android.view.SurfaceView
import androidx.compose.runtime.LaunchedEffect
import kotlinx.coroutines.withTimeoutOrNull
import com.clypra.mobile.prototype.engine.ImageRgbaCache
import com.clypra.mobile.prototype.engine.ProxyManager
import com.clypra.mobile.prototype.engine.SceneJsonBuilder
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.roundToInt
import androidx.compose.ui.zIndex
import com.clypra.mobile.prototype.model.ClipKind
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.graphics.asComposeRenderEffect
import com.clypra.mobile.prototype.engine.KineticChoreographyRuntime
import com.clypra.mobile.prototype.model.TemplateRendererCompatibility
import com.clypra.mobile.prototype.model.Project
import com.clypra.mobile.prototype.model.SubtitleTools
import com.clypra.mobile.prototype.model.TextTemplateMeta
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.model.Clip
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import com.clypra.mobile.prototype.ui.ClypraIcons
import com.clypra.mobile.prototype.ui.editor.sheets.MultiPassStrokedText
import kotlin.math.abs

@Composable
internal fun DummyPreviewCanvas(store: PrototypeStore, project: Project) {
    val palette = LocalClypraPalette.current
    val aspectFloat = when (project.aspectRatio) {
        "16:9" -> 16f / 9f
        "4:5" -> 4f / 5f
        "1:1" -> 1f
        "21:9" -> 21f / 9f
        else -> 9f / 16f
    }
    val active = store.activeClipsAt(store.playheadSec)
    val baseVisual = active.firstOrNull { it.kind == ClipKind.VIDEO || it.kind == ClipKind.IMAGE }
    val overlays = active.filter { (it.kind == ClipKind.VIDEO || it.kind == ClipKind.IMAGE) && it.id != baseVisual?.id }
    val texts = active.filter { it.kind == ClipKind.TEXT }
    val captions = active.filter { it.kind == ClipKind.CAPTION }
    val prewarmCtx = LocalContext.current
    val lookaheadBucket = (store.playheadSec * 2.0).toInt()
    LaunchedEffect(project.id, lookaheadBucket) {
        val windowStart = store.playheadSec
        val windowEnd = windowStart + 3.0
        project.clips
            .filter { it.kind == ClipKind.CAPTION && it.startTimeSec <= windowEnd && (it.startTimeSec + it.durationSec) >= windowStart }
            .take(3)
            .forEach { cap ->
                val sJson = cap.captionStyleJson ?: SubtitleTools.builtInStyles[0].toPresetJson()
                val isHighlight = sJson.contains("\"highlightTreatment\"")
                val wordCount = if (isHighlight) {
                    cap.textContent.trim().split(Regex("\\s+")).count { it.isNotEmpty() }.coerceIn(1, 10)
                } else 1
                val durMs = (cap.durationSec * 1000.0).coerceAtLeast(400.0)
                for (wIdx in 0 until wordCount) {
                    if (StudioTextEffectRenderer.getCachedCaptionFrame(prewarmCtx, cap.textContent, sJson, wIdx) == null) {
                        StudioTextEffectRenderer.renderCaptionFrame(
                            prewarmCtx, cap.textContent, sJson, wIdx, durMs,
                            persistToDisk = false
                        ) {}
                    }
                }
            }
    }
    val hasRealMedia = active.any { it.mediaAssetId?.startsWith("/") == true }
    val frameShape = androidx.compose.ui.graphics.RectangleShape

    val frameIdx = (store.playheadSec * project.fps).toInt().coerceAtLeast(0)
    val lastRenderKey = remember(project.id) { mutableStateOf("") }
    val proxyCtx = LocalContext.current
    val proxyRev = ProxyManager.revision
    val imageCacheRev = ImageRgbaCache.revision
    val imageClipSig = project.clips
        .filter { it.kind == ClipKind.IMAGE }
        .joinToString(",") { "${it.id}:${it.mediaAssetId}" }
    ImageRgbaCache.init(proxyCtx)
    LaunchedEffect(project.id, project.clips.size, store.proxyEditingEnabled) {
        ProxyManager.ensureProxiesForProject(proxyCtx, project, store.proxyEditingEnabled)
    }
    LaunchedEffect(project.id, imageClipSig) {
        ImageRgbaCache.ensureCachedForProject(proxyCtx, project)
    }
    val hasRenderableVisual = SceneJsonBuilder.hasRenderableVisual(project, store.playheadSec)
    val liveTransforms = remember { androidx.compose.runtime.mutableStateMapOf<String, LiveElementTransform>() }
    val layerZMap = TimelineRules.layerZIndexMap(project.tracks)
    val activeSig = active
        .filter { it.kind == ClipKind.VIDEO || it.kind == ClipKind.IMAGE }
        .joinToString(",") {
            val lt = liveTransforms[it.id]
            val kf = TimelineRules.evaluateClipTransform(it, (store.playheadSec - it.startTimeSec).coerceAtLeast(0.0))
            val effS = lt?.scale ?: kf.scale
            val effX = lt?.offsetX ?: kf.offsetX
            val effY = lt?.offsetY ?: kf.offsetY
            val effR = lt?.rotationDeg ?: kf.rotationDeg
            "${it.id}:${it.trackId}:${layerZMap[it.trackId] ?: 0}:${it.fitMode}:${String.format(java.util.Locale.US, "%.4f,%.4f,%.4f,%.3f", it.trimStartSec, it.startTimeSec, it.durationSec, it.speed)}:${String.format(java.util.Locale.US, "%.3f,%.3f,%.3f,%.1f,%.2f", effS, effX, effY, effR, kf.opacity)}:${if (it.flipX) 1 else 0}${if (it.flipY) 1 else 0}:${it.blendMode}:${it.filterPreset}:${String.format(java.util.Locale.US, "%.2f", it.filterIntensity)}:${it.effectKind}:${String.format(java.util.Locale.US, "%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f", it.exposure, it.contrast, it.saturation, it.temperature, it.tint, it.brightness, it.vignette, it.grainIntensity)}"
        }
    val activeFilterClip = TimelineRules.activeFilterClip(project.tracks, project.clips, store.playheadSec)
    val filterSig = activeFilterClip?.let { "${it.id}:${it.filterPreset}:${String.format(java.util.Locale.US, "%.2f", it.filterIntensity)}" } ?: "none"
    val renderKey = "${project.id}|${project.aspectRatio}|$frameIdx|${store.previewQuality}|${store.catalogRevision}|${store.isComparingOriginal}|${store.proxyEditingEnabled}|$proxyRev|$imageCacheRev|$filterSig|$activeSig"
    if (!store.engineSession.isSurfaceReady) {
        lastRenderKey.value = ""
    }
    LaunchedEffect(renderKey, store.engineSession.isSurfaceReady, hasRenderableVisual) {
        if (hasRenderableVisual && store.engineSession.isSurfaceReady && renderKey != lastRenderKey.value) {
            lastRenderKey.value = renderKey
            val json = SceneJsonBuilder.buildFrameRequestJson(
                project = project,
                timeSec = store.playheadSec,
                generation = store.engineSession.nextGeneration(),
                catalogRepo = store.catalogRepo,
                bypassGrades = store.isComparingOriginal,
                useProxy = store.proxyEditingEnabled,
                previewQuality = store.previewQuality,
                liveTransforms = liveTransforms.toMap()
            )
            store.engineSession.renderSceneAsync(json)
        }
    }

    val canvasWidthDp = remember { mutableFloatStateOf(240f) }
    val canvasHeightDp = remember { mutableFloatStateOf(320f) }
    var snapGuides by remember { mutableStateOf(CanvasSnapGuides()) }
    val rootDensity = androidx.compose.ui.platform.LocalDensity.current
    // Outer full-stage container hosts interactive gizmos unclipped beyond the canvas frame
    // (mirrors desktop NativeInteractionOverlay margin layer so off-edge elements stay visible & grabbable).
    Box(
        modifier = Modifier
            .fillMaxSize()
            .clipToBounds(),
        contentAlignment = Alignment.Center
    ) {
        Box(
            modifier = Modifier
                .fillMaxHeight(0.94f)
                .aspectRatio(aspectFloat)
                .onSizeChanged { size ->
                    val w = with(rootDensity) { size.width.toDp().value }
                    val h = with(rootDensity) { size.height.toDp().value }
                    if (w > 10f) canvasWidthDp.floatValue = w
                    if (h > 10f) canvasHeightDp.floatValue = h
                }
                .shadow(elevation = 10.dp, shape = frameShape, ambientColor = Color.Black, spotColor = Color.Black)
                .clip(frameShape)
                .background(Color(0xFF0A0D12))
                .border(0.75.dp, Color.White.copy(alpha = 0.08f), frameShape)
                .pointerInput(project.clips.isEmpty(), project.totalDurationSec, store.isPlaying) {
                    detectTapGestures(
                        onTap = {
                            if (project.clips.isEmpty()) {
                                store.pendingImportAsOverlay = false
                                store.activeSheet = EditorSheet.MEDIA_PICKER
                            } else if (store.selectedClipId != null) {
                                store.selectedClipId = null
                            }
                        },
                        onPress = {
                            val held = try {
                                withTimeoutOrNull(280L) {
                                    tryAwaitRelease()
                                    false
                                } ?: true
                            } catch (_: Throwable) {
                                false
                            }
                            val canCompare = baseVisual != null && (
                                store.activeSheet == EditorSheet.FILTERS ||
                                    baseVisual.filterPreset != "None" ||
                                    baseVisual.effectKind != "None"
                                )
                            if (held && canCompare) {
                                store.isComparingOriginal = true
                                try {
                                    tryAwaitRelease()
                                } finally {
                                    store.isComparingOriginal = false
                                }
                            }
                        }
                    )
                },
            contentAlignment = Alignment.Center
        ) {
        if (project.clips.isEmpty()) {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.padding(16.dp)
            ) {
                Box(
                    modifier = Modifier
                        .size(44.dp)
                        .clip(CircleShape)
                        .background(palette.accentPrimary.copy(alpha = 0.16f)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        painter = painterResource(ClypraIcons.LaunchPlus),
                        contentDescription = "Add media",
                        tint = palette.accentPrimary,
                        modifier = Modifier.size(20.dp)
                    )
                }
                Text("Start your cut", color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                Text("Tap canvas to add clips", color = Color.White.copy(alpha = 0.55f), fontSize = 11.sp)
            }
        } else if (baseVisual != null) {
            val baseColor = Color(baseVisual.colorSeedHex)
            val tint = when (baseVisual.filterPreset) {
                "Cinematic" -> Color(0x381E3A5F)
                "Warm" -> Color(0x38B45309)
                "Cool" -> Color(0x380EA5E9)
                "B&W" -> Color(0x991F2937)
                else -> Color.Transparent
            }
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(
                        Brush.linearGradient(
                            colors = listOf(
                                lerp(baseColor, Color.White, 0.14f),
                                baseColor,
                                lerp(baseColor, Color.Black, 0.52f)
                            )
                        )
                    )
                    .background(tint)
            ) {
                // Subtle cinematic vignette
                Box(
                    Modifier
                        .fillMaxSize()
                        .background(
                            Brush.verticalGradient(
                                colors = listOf(
                                    Color.Black.copy(alpha = 0.24f),
                                    Color.Transparent,
                                    Color.Black.copy(alpha = 0.34f)
                                )
                            )
                        )
                )

                // Rule-of-thirds guides when any clip is selected
                if (store.selectedClipId != null) {
                    Box(Modifier.fillMaxHeight().width(0.5.dp).align(Alignment.Center).background(Color.White.copy(alpha = 0.12f)))
                    Box(Modifier.fillMaxWidth().height(0.5.dp).align(Alignment.Center).background(Color.White.copy(alpha = 0.12f)))
                }

                // Top-left playback & missing-media badges
                Row(
                    modifier = Modifier
                        .align(Alignment.TopStart)
                        .padding(8.dp),
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    if (store.isPlaying) {
                        Box(
                            modifier = Modifier
                                .background(Color.Black.copy(alpha = 0.58f), RoundedCornerShape(5.dp))
                                .padding(horizontal = 6.dp, vertical = 2.dp)
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                Box(Modifier.size(5.dp).clip(CircleShape).background(palette.accentPrimary))
                                Text("LIVE", color = Color.White, fontSize = 8.5.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.6.sp)
                            }
                        }
                    }
                    if (baseVisual.isMissing) {
                        Box(
                            modifier = Modifier
                                .background(Color.Black.copy(alpha = 0.72f), RoundedCornerShape(5.dp))
                                .padding(horizontal = 6.dp, vertical = 2.dp)
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                                Icon(Icons.Outlined.WarningAmber, contentDescription = null, tint = palette.warning, modifier = Modifier.size(10.dp))
                                Text("Missing", color = palette.warning, fontSize = 9.sp, fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }
                }

                if (store.isComparingOriginal) {
                    Box(
                        modifier = Modifier
                            .align(Alignment.TopCenter)
                            .padding(top = 10.dp)
                            .clip(RoundedCornerShape(999.dp))
                            .background(Color.Black.copy(alpha = 0.68f))
                            .padding(horizontal = 10.dp, vertical = 4.dp)
                    ) {
                        Text(
                            "ORIGINAL",
                            color = Color.White,
                            fontSize = 10.5.sp,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = 0.6.sp
                        )
                    }
                } else if (store.activeSheet == EditorSheet.FILTERS && (activeFilterClip != null || baseVisual.filterPreset != "None")) {
                    val badgePreset = activeFilterClip?.name?.takeIf { it.isNotBlank() } ?: baseVisual.filterPreset
                    val badgePct = ((activeFilterClip?.filterIntensity ?: baseVisual.filterIntensity) * 100f).toInt()
                    Row(
                        modifier = Modifier
                            .align(Alignment.TopCenter)
                            .fillMaxWidth()
                            .padding(10.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(999.dp))
                                .background(Color.Black.copy(alpha = 0.62f))
                                .padding(horizontal = 9.dp, vertical = 4.dp)
                        ) {
                            Text(
                                "$badgePreset · $badgePct%",
                                color = Color.White,
                                fontSize = 10.5.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(999.dp))
                                .background(Color.Black.copy(alpha = 0.5f))
                                .padding(horizontal = 8.dp, vertical = 3.dp)
                        ) {
                            Text("Hold to compare", color = Color.White.copy(alpha = 0.8f), fontSize = 10.sp)
                        }
                    }
                }

                // Subtle center tap-to-play affordance when paused
                Column(
                    modifier = Modifier.align(Alignment.Center).padding(horizontal = 12.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    if (!store.isPlaying) {
                        Box(
                            modifier = Modifier
                                .size(38.dp)
                                .clip(CircleShape)
                                .background(Color.Black.copy(alpha = 0.44f))
                                .border(0.75.dp, Color.White.copy(alpha = 0.18f), CircleShape),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                painter = painterResource(ClypraIcons.Play),
                                contentDescription = "Play",
                                tint = Color.White.copy(alpha = 0.92f),
                                modifier = Modifier.size(16.dp)
                            )
                        }
                    }
                    Text(
                        if (baseVisual.isMissing) "MISSING MEDIA" else baseVisual.name,
                        color = if (baseVisual.isMissing) palette.danger else Color.White.copy(alpha = 0.9f),
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 11.5.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }

                // Bottom-right clean FX / speed pill
                val badges = buildList {
                    if (baseVisual.speed != 1f) add("${baseVisual.speed}x")
                    if (baseVisual.filterPreset != "None") add(baseVisual.filterPreset)
                    if (baseVisual.effectKind != "None") add(baseVisual.effectKind)
                    baseVisual.bodyEffectKind?.takeIf { it.isNotBlank() }?.let { add(it) }
                }
                if (badges.isNotEmpty()) {
                    Box(
                        modifier = Modifier
                            .align(Alignment.BottomEnd)
                            .padding(8.dp)
                            .background(Color.Black.copy(alpha = 0.62f), RoundedCornerShape(5.dp))
                            .padding(horizontal = 6.dp, vertical = 2.dp)
                    ) {
                        Text(
                            badges.joinToString(" · "),
                            color = Color.White.copy(alpha = 0.9f),
                            fontSize = 9.sp,
                            fontWeight = FontWeight.Medium
                        )
                    }
                }
            }
        }

        // Real hardware-accelerated Rust wgpu SurfaceView (when active clip is real local media)
        if (hasRealMedia && store.engineSession.isEngineReady) {
            AndroidView(
                factory = { ctx ->
                    SurfaceView(ctx).apply {
                        setZOrderMediaOverlay(true)
                        holder.addCallback(object : SurfaceHolder.Callback {
                            override fun surfaceCreated(holder: SurfaceHolder) {
                                lastRenderKey.value = ""
                                store.engineSession.attachSurface(holder.surface, width.coerceAtLeast(1), height.coerceAtLeast(1))
                            }
                            override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
                                store.engineSession.resizeSurface(width, height)
                            }
                            override fun surfaceDestroyed(holder: SurfaceHolder) {
                                store.engineSession.detachSurface()
                            }
                        })
                    }
                },
                modifier = Modifier.fillMaxSize()
            )
        }

        // Throttled on-device Body FX preview overlay + one-tap remove pill (Android ML Kit)
        val activeBodyClip = baseVisual?.takeIf {
            !it.bodyEffectKind.isNullOrBlank() && it.mediaAssetId?.startsWith("/") == true
        }
        if (activeBodyClip != null) {
            val bfxName = activeBodyClip.bodyEffectKind!!
            val bfxSpec = remember(bfxName) {
                com.clypra.mobile.prototype.engine.BodyEffectSpec.resolve(bfxName)
            }
            if (bfxSpec != null) {
                val srcSec = ((store.playheadSec - activeBodyClip.startTimeSec).coerceAtLeast(0.0) *
                    activeBodyClip.speed.toDouble().coerceIn(0.25, 4.0) + activeBodyClip.trimStartSec)
                val qBucket = (srcSec * 5.0).toInt() // 200 ms buckets for smooth, non-blocking preview
                var fxBitmap by remember(activeBodyClip.id, bfxName) { mutableStateOf<android.graphics.Bitmap?>(null) }
                LaunchedEffect(activeBodyClip.id, activeBodyClip.mediaAssetId, bfxName, qBucket) {
                    val path = activeBodyClip.mediaAssetId ?: return@LaunchedEffect
                    val rendered = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                        runCatching {
                            val rawBmp = if (activeBodyClip.kind == ClipKind.IMAGE) {
                                android.graphics.BitmapFactory.decodeFile(path)
                            } else {
                                val mmr = android.media.MediaMetadataRetriever()
                                try {
                                    mmr.setDataSource(path)
                                    mmr.getFrameAtTime(
                                        (qBucket * 200_000L).coerceAtLeast(0L),
                                        android.media.MediaMetadataRetriever.OPTION_CLOSEST
                                    )
                                } finally {
                                    runCatching { mmr.release() }
                                }
                            } ?: return@runCatching null
                            val tw = 270
                            val th = ((tw.toFloat() / rawBmp.width.coerceAtLeast(1)) * rawBmp.height).toInt().coerceAtLeast(1)
                            val scaled = android.graphics.Bitmap.createScaledBitmap(rawBmp, tw, th, true)
                            if (scaled !== rawBmp) rawBmp.recycle()
                            val res = com.clypra.mobile.prototype.engine.BodyEffectRenderer.renderOverlayBitmap(
                                scaled, bfxSpec, qBucket * 0.2
                            )
                            scaled.recycle()
                            res
                        }.getOrNull()
                    }
                    if (rendered != null) {
                        val old = fxBitmap
                        fxBitmap = rendered
                        if (old != null && old !== rendered && !old.isRecycled) old.recycle()
                    }
                }
                DisposableEffect(activeBodyClip.id, bfxName) {
                    onDispose {
                        fxBitmap?.takeIf { !it.isRecycled }?.recycle()
                        fxBitmap = null
                    }
                }
                fxBitmap?.takeIf { !it.isRecycled }?.let { bmp ->
                    val isCutout = bfxSpec.kind == com.clypra.mobile.prototype.engine.BodyEffectSpec.Kind.CUTOUT
                    androidx.compose.foundation.Image(
                        bitmap = bmp.asImageBitmap(),
                        contentDescription = bfxName,
                        contentScale = if (activeBodyClip.fitMode == "Fill") androidx.compose.ui.layout.ContentScale.Crop else androidx.compose.ui.layout.ContentScale.Fit,
                        modifier = Modifier
                            .fillMaxSize()
                            .then(if (isCutout) Modifier.background(Color.Black) else Modifier)
                    )
                }
            }
            // One-tap active Body FX badge + clear control
            Box(
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(8.dp)
                    .clip(RoundedCornerShape(6.dp))
                    .background(Color(0xCC0A1922))
                    .border(0.75.dp, Color(0x9900FFFF), RoundedCornerShape(6.dp))
                    .clickable {
                        val targetId = activeBodyClip.id
                        store.executeCommand("Remove $bfxName") { tracks, clips ->
                            tracks to clips.map { if (it.id == targetId) it.copy(bodyEffectKind = null) else it }
                        }
                        store.showToast("Removed $bfxName")
                    }
                    .padding(horizontal = 8.dp, vertical = 4.dp)
            ) {
                Text(
                    "✦ $bfxName  ×",
                    color = Color(0xFF7CF7FF),
                    fontSize = 10.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1
                )
            }
        }

        // Clipped painted overlays, texts & word-timed captions inside the canvas frame (matches desktop Program Monitor!)
        // Real local video/image overlays are composited directly by Rust wgpu (`SurfaceView`), so never paint
        // the synthetic placeholder PIP card on top of them.
        overlays.forEach { ov ->
            if (ov.mediaAssetId?.startsWith("/") == true) return@forEach
            val lt = liveTransforms[ov.id]
            val kf = TimelineRules.evaluateClipTransform(ov, (store.playheadSec - ov.startTimeSec).coerceAtLeast(0.0))
            val anim = com.clypra.mobile.prototype.engine.ClipAnimationCatalog.evaluate(ov, store.playheadSec)
            val ox = lt?.offsetX ?: kf.offsetX
            val oy = lt?.offsetY ?: kf.offsetY
            val sc = (lt?.scale ?: kf.scale) * anim.scaleMul.toFloat()
            val rot = (lt?.rotationDeg ?: kf.rotationDeg) + anim.rotationDeltaDeg.toFloat()
            Box(
                modifier = Modifier
                    .align(Alignment.Center)
                    .graphicsLayer {
                        translationX = with(rootDensity) { ((ox * canvasWidthDp.floatValue) + anim.translateX.toFloat()).dp.toPx() }
                        translationY = with(rootDensity) { ((oy * canvasHeightDp.floatValue) + anim.translateY.toFloat()).dp.toPx() }
                        alpha = (kf.opacity * anim.opacityMul.toFloat()).coerceIn(0f, 1f)
                        rotationZ = rot
                        scaleX = sc
                        scaleY = sc
                    }
            ) {
                PipOverlayVisual(ov = ov, canvasWidthDp = canvasWidthDp.floatValue, canvasHeightDp = canvasHeightDp.floatValue)
            }
        }

        texts.forEach { t ->
            val lt = liveTransforms[t.id]
            val kf = TimelineRules.evaluateClipTransform(t, (store.playheadSec - t.startTimeSec).coerceAtLeast(0.0))
            val anim = com.clypra.mobile.prototype.engine.ClipAnimationCatalog.evaluate(t, store.playheadSec)
            val ox = lt?.offsetX ?: kf.offsetX
            val oy = lt?.offsetY ?: kf.offsetY
            val sc = (lt?.scale ?: kf.scale) * anim.scaleMul.toFloat()
            val rot = (lt?.rotationDeg ?: kf.rotationDeg) + anim.rotationDeltaDeg.toFloat()
            Box(
                modifier = Modifier
                    .align(Alignment.Center)
                    .graphicsLayer {
                        translationX = with(rootDensity) { ((ox * canvasWidthDp.floatValue) + anim.translateX.toFloat()).dp.toPx() }
                        translationY = with(rootDensity) { ((oy * canvasHeightDp.floatValue) + anim.translateY.toFloat()).dp.toPx() }
                        alpha = (kf.opacity * anim.opacityMul.toFloat()).coerceIn(0f, 1f)
                        rotationZ = rot
                        scaleX = sc
                        scaleY = sc
                    }
            ) {
                StyledTextVisual(
                    t = t,
                    canvasWidthDp = canvasWidthDp.floatValue,
                    canvasHeightDp = canvasHeightDp.floatValue,
                    accentColor = palette.accentPrimary,
                    playheadSec = store.playheadSec,
                    isPlaying = store.isPlaying
                )
            }
        }

        captions.forEach { cap ->
            val lt = liveTransforms[cap.id]
            val localSec = (store.playheadSec - cap.startTimeSec).coerceAtLeast(0.0)
            val kf = TimelineRules.evaluateClipTransform(cap, localSec)
            val anim = com.clypra.mobile.prototype.engine.ClipAnimationCatalog.evaluate(cap, store.playheadSec)
            val ox = lt?.offsetX ?: kf.offsetX
            val oy = lt?.offsetY ?: kf.offsetY
            val sc = (lt?.scale ?: kf.scale) * anim.scaleMul.toFloat()
            val rot = (lt?.rotationDeg ?: kf.rotationDeg) + anim.rotationDeltaDeg.toFloat()
            val styleJson = cap.captionStyleJson ?: SubtitleTools.builtInStyles[0].toPresetJson()
            val activeWordIdx = SubtitleTools.resolveActiveWordIndex(cap.textContent, localSec, cap.durationSec.coerceAtLeast(0.4), SubtitleTools.decodeWordTimings(cap.captionWordsJson))
            Box(
                modifier = Modifier
                    .align(Alignment.Center)
                    .graphicsLayer {
                        translationX = with(rootDensity) { ((ox * canvasWidthDp.floatValue) + anim.translateX.toFloat()).dp.toPx() }
                        translationY = with(rootDensity) { ((oy * canvasHeightDp.floatValue) + anim.translateY.toFloat()).dp.toPx() }
                        alpha = (kf.opacity * anim.opacityMul.toFloat()).coerceIn(0f, 1f)
                        rotationZ = rot
                        scaleX = sc
                        scaleY = sc
                    }
            ) {
                val kineticJson = cap.textTemplateSpecJson.orEmpty()
                if (KineticChoreographyRuntime.isKineticTemplate(kineticJson)) {
                    KineticChoreographyPreviewFrame(
                        rawJson = kineticJson,
                        controlsJson = cap.textTemplateControlsJson.orEmpty().ifBlank { "{}" },
                        text = cap.textContent,
                        localTimeSec = localSec,
                        durationSec = cap.durationSec.coerceAtLeast(0.5),
                        canvasWidthDp = canvasWidthDp.floatValue,
                        canvasHeightDp = canvasHeightDp.floatValue
                    )
                } else {
                    StudioCaptionFrame(
                        text = cap.textContent,
                        styleJson = styleJson,
                        activeWordIdx = activeWordIdx,
                        durationMs = (cap.durationSec * 1000.0).coerceAtLeast(400.0),
                        maxWidthDp = canvasWidthDp.floatValue * 0.88f,
                        maxHeightDp = (canvasHeightDp.floatValue * 0.28f).coerceAtLeast(44f)
                    )
                }
            }
        }

        if (store.isFullscreen) {
            Surface(
                color = Color.Black.copy(alpha = 0.58f),
                shape = CircleShape,
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(12.dp)
                    .size(38.dp)
                    .clip(CircleShape)
                    .clickable { store.isFullscreen = false }
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(
                        painter = painterResource(ClypraIcons.ExitFullscreen),
                        contentDescription = "Exit fullscreen",
                        tint = Color.White,
                        modifier = Modifier.size(18.dp)
                    )
                }
            }
        }
        }

        // Outer unclipped chrome-only gizmos: handles remain visible/grabbable off-edge while painted pixels stay clipped inside!
        overlays.forEach { ov ->
            androidx.compose.runtime.key(ov.id) {
            val isOvSelected = store.selectedClipId == ov.id
            CanvasTransformGizmo(
                clip = ov,
                isSelected = isOvSelected,
                canvasWidthDp = canvasWidthDp.floatValue,
                canvasHeightDp = canvasHeightDp.floatValue,
                accent = palette.accentPrimary,
                onSelect = { store.selectedClipId = ov.id },
                onDelete = { store.selectedClipId = ov.id; store.deleteSelectedClip() },
                onDuplicate = { store.selectedClipId = ov.id; store.duplicateSelectedClip(toOverlay = true) },
                onCommitTransform = { nx, ny, ns, nr ->
                    store.selectedClipId = ov.id
                    store.updateSelectedTransform(offsetX = nx, offsetY = ny, scale = ns, rotationDeg = nr, label = "Transform Overlay")
                },
                onGuidesChanged = { snapGuides = it },
                isChromeOnly = true,
                onLiveTransform = { lt ->
                    if (lt != null) liveTransforms[ov.id] = lt else liveTransforms.remove(ov.id)
                }
            ) {
                if (ov.mediaAssetId?.startsWith("/") == true) {
                    val baseSize = resolveRealOverlayBaseDp(ov, canvasWidthDp.floatValue, canvasHeightDp.floatValue)
                    Box(Modifier.size(width = baseSize.first.dp, height = baseSize.second.dp))
                } else {
                    PipOverlayVisual(ov = ov, canvasWidthDp = canvasWidthDp.floatValue, canvasHeightDp = canvasHeightDp.floatValue)
                }
            }
            }
        }

        texts.forEach { t ->
            androidx.compose.runtime.key(t.id) {
            val isTextSel = store.selectedClipId == t.id
            CanvasTransformGizmo(
                clip = t,
                isSelected = isTextSel,
                canvasWidthDp = canvasWidthDp.floatValue,
                canvasHeightDp = canvasHeightDp.floatValue,
                accent = palette.accentPrimary,
                onSelect = { store.selectedClipId = t.id },
                onEdit = { store.activeSheet = EditorSheet.TEXT },
                onDelete = { store.selectedClipId = t.id; store.deleteSelectedClip() },
                onDuplicate = { store.selectedClipId = t.id; store.duplicateSelectedClip(toOverlay = false) },
                onCommitTransform = { nx, ny, ns, nr ->
                    store.selectedClipId = t.id
                    store.updateSelectedTransform(offsetX = nx, offsetY = ny, scale = ns, rotationDeg = nr, label = "Transform Text")
                },
                onGuidesChanged = { snapGuides = it },
                isChromeOnly = true,
                onLiveTransform = { lt ->
                    if (lt != null) liveTransforms[t.id] = lt else liveTransforms.remove(t.id)
                }
            ) {
                StyledTextVisual(
                    t = t,
                    canvasWidthDp = canvasWidthDp.floatValue,
                    canvasHeightDp = canvasHeightDp.floatValue,
                    accentColor = palette.accentPrimary,
                    playheadSec = store.playheadSec,
                    isPlaying = store.isPlaying
                )
            }
            }
        }

        captions.forEach { cap ->
            androidx.compose.runtime.key(cap.id) {
            val isCapSel = store.selectedClipId == cap.id
            val styleJson = cap.captionStyleJson ?: SubtitleTools.builtInStyles[0].toPresetJson()
            val localSec = (store.playheadSec - cap.startTimeSec).coerceAtLeast(0.0)
            val activeWordIdx = SubtitleTools.resolveActiveWordIndex(cap.textContent, localSec, cap.durationSec.coerceAtLeast(0.4), SubtitleTools.decodeWordTimings(cap.captionWordsJson))
            CanvasTransformGizmo(
                clip = cap,
                isSelected = isCapSel,
                canvasWidthDp = canvasWidthDp.floatValue,
                canvasHeightDp = canvasHeightDp.floatValue,
                accent = palette.accentPrimary,
                onSelect = { store.selectedClipId = cap.id },
                onEdit = { store.selectedClipId = cap.id; store.activeSheet = EditorSheet.CAPTIONS },
                onDelete = { store.deleteCaptionCue(cap.id) },
                onDuplicate = { store.selectedClipId = cap.id; store.duplicateSelectedClip(toOverlay = false) },
                onCommitTransform = { nx, ny, ns, nr ->
                    store.selectedClipId = cap.id
                    store.updateSelectedTransform(offsetX = nx, offsetY = ny, scale = ns, rotationDeg = nr, label = "Move Caption")
                },
                onGuidesChanged = { snapGuides = it },
                isChromeOnly = true,
                onLiveTransform = { lt ->
                    if (lt != null) liveTransforms[cap.id] = lt else liveTransforms.remove(cap.id)
                }
            ) {
                StudioCaptionFrame(
                    text = cap.textContent,
                    styleJson = styleJson,
                    activeWordIdx = activeWordIdx,
                    durationMs = (cap.durationSec * 1000.0).coerceAtLeast(400.0),
                    maxWidthDp = canvasWidthDp.floatValue * 0.88f,
                    maxHeightDp = (canvasHeightDp.floatValue * 0.28f).coerceAtLeast(44f)
                )
            }
            }
        }

        // Topmost guide-line layer: sits above all overlays, texts, captions, and selection handles.
        Box(
            modifier = Modifier
                .align(Alignment.Center)
                .size(width = canvasWidthDp.floatValue.dp, height = canvasHeightDp.floatValue.dp)
                .zIndex(200f)
        ) {
            CanvasSnapGuideOverlay(guides = snapGuides, accent = palette.accentPrimary)
        }
    }
}

/** Unscaled (`userScale = 1`) conform bounding box in dp so gizmo handles match the Rust GPU layer. */
private fun resolveRealOverlayBaseDp(ov: Clip, canvasWidthDp: Float, canvasHeightDp: Float): Pair<Float, Float> {
    val rawPath = ov.mediaAssetId ?: return canvasWidthDp to canvasHeightDp
    if (ov.kind == ClipKind.IMAGE && ImageRgbaCache.isSupportedImagePath(rawPath)) {
        val cached = ImageRgbaCache.getCached(rawPath)
        if (cached != null) {
            val rect = ImageRgbaCache.resolveConformRect(
                fitMode = ov.fitMode,
                srcWidth = cached.width.toFloat(),
                srcHeight = cached.height.toFloat(),
                canvasWidth = canvasWidthDp,
                canvasHeight = canvasHeightDp,
                userScale = 1f,
                offsetXNorm = 0f,
                offsetYNorm = 0f
            )
            return rect[2].coerceAtLeast(24f) to rect[3].coerceAtLeast(24f)
        }
    }
    return canvasWidthDp.coerceAtLeast(24f) to canvasHeightDp.coerceAtLeast(24f)
}

@Composable
private fun PipOverlayVisual(ov: Clip, canvasWidthDp: Float, canvasHeightDp: Float) {
    val pipShape = RoundedCornerShape(7.dp)
    Box(
        modifier = Modifier
            .size(
                width = (canvasWidthDp * 0.56f).coerceAtMost(130f).dp,
                height = (canvasHeightDp * 0.30f).coerceAtMost(92f).dp
            )
            .graphicsLayer {
                scaleX = if (ov.flipX) -1f else 1f
                scaleY = if (ov.flipY) -1f else 1f
            }
            .clip(pipShape)
            .background(
                Brush.linearGradient(
                    colors = listOf(
                        lerp(Color(ov.colorSeedHex), Color.White, 0.14f),
                        lerp(Color(ov.colorSeedHex), Color.Black, 0.35f)
                    )
                )
            )
            .border(0.75.dp, Color.White.copy(alpha = 0.22f), pipShape),
        contentAlignment = Alignment.Center
    ) {
        Box(
            modifier = Modifier
                .align(Alignment.TopStart)
                .padding(4.dp)
                .background(Color.Black.copy(alpha = 0.55f), RoundedCornerShape(3.dp))
                .padding(horizontal = 4.dp, vertical = 1.dp)
        ) {
            Text("PIP", color = Color.White, fontSize = 7.5.sp, fontWeight = FontWeight.Bold)
        }
        Text(
            ov.name,
            color = Color.White,
            fontSize = 9.5.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(horizontal = 6.dp)
        )
    }
}

@Composable
private fun StyledTextVisual(
    t: Clip,
    canvasWidthDp: Float,
    canvasHeightDp: Float,
    accentColor: Color,
    playheadSec: Double = 0.0,
    isPlaying: Boolean = false
) {
    val alignEnum = when (t.textAlign) {
        "left" -> TextAlign.Start
        "right" -> TextAlign.End
        else -> TextAlign.Center
    }
    val horizAlign = when (t.textAlign) {
        "left" -> Alignment.Start
        "right" -> Alignment.End
        else -> Alignment.CenterHorizontally
    }
    val styleId = t.textEffectStyle.lowercase()
    val fgColor = when (styleId) {
        "gold" -> Color(0xFFFCD34D)
        "pill-yellow" -> Color(0xFF0B0E12)
        else -> Color(t.textColorHex)
    }
    val cW = canvasWidthDp.coerceAtLeast(120f)
    val safeWDp = (cW * 0.86f).dp
    val density = LocalDensity.current
    val sizeNorm = ((t.textFontSize - 14f) / 26f).coerceIn(0f, 1f)
    val fontSizeVal = (cW * (0.052f + sizeNorm * 0.036f)).coerceAtLeast(4f)
    // Video-canvas text MUST ignore OS accessibility font_scale so preview matches exported MP4 1:1.
    val fontSp = with(density) { fontSizeVal.dp.toSp() }
    val strokeVal = (fontSizeVal * 0.095f).coerceAtLeast(0.8f)
    val customStrokeDp = t.textStrokeWidth.coerceAtLeast(0f) * (cW / 360f)
    val customStrokeColor = Color(t.textStrokeColorHex)
    val trackingDpVal = (if (styleId == "cinema") fontSizeVal * 0.14f else 0f) + (t.textLetterSpacing * (cW / 360f))
    val trackingSp = with(density) { trackingDpVal.dp.toSp() }
    val subFontSp = with(density) { (fontSizeVal * 0.6f).coerceAtLeast(3f).dp.toSp() }
    val padHDp = (fontSizeVal * 0.52f).dp
    val padVDp = (fontSizeVal * 0.26f).dp
    val pillRadiusDp = (t.textBgRadius.coerceIn(0f, 24f) * (cW / 360f)).dp
    val bgAlpha = t.textBgOpacity.coerceIn(0f, 1f)
    val textShadow = when (styleId) {
        "neon" -> Shadow(color = Color(0xFF7CC4E8), offset = Offset.Zero, blurRadius = 12f)
        "retro" -> Shadow(color = Color(0xFFE11D48), offset = Offset(fontSizeVal * 0.1f, fontSizeVal * 0.1f), blurRadius = 0f)
        "shadow-hard" -> Shadow(color = Color.Black, offset = Offset(fontSizeVal * 0.1f, fontSizeVal * 0.1f), blurRadius = 0f)
        "shadow-soft" -> Shadow(color = Color.White.copy(alpha = 0.72f), offset = Offset.Zero, blurRadius = 8f)
        "pill-yellow", "pill-dark" -> null
        else -> Shadow(color = Color.Black.copy(alpha = 0.45f), offset = Offset(0f, 1.5f), blurRadius = 3f)
    }
    val isTemplateCard = !t.textTemplateId.isNullOrBlank()
    val tplRaw = t.textTemplateSpecJson?.takeIf { it.isNotBlank() }

    if (tplRaw != null) {
        val compatAction = TemplateRendererCompatibility.resolveTemplateExportAction(tplRaw)
        if (compatAction is TemplateRendererCompatibility.ExportResolution.UnsupportedPlaceholder) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .widthIn(max = (cW * 0.72f).dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(Color(0xE617171F))
                    .border(1.5.dp, Color(0xFFF59E0B), RoundedCornerShape(8.dp))
                    .padding(horizontal = 12.dp, vertical = 8.dp)
            ) {
                Text(
                    compatAction.message,
                    color = Color(0xFFFDE68A),
                    fontSize = (fontSizeVal * 0.55f).coerceIn(10f, 14f).sp,
                    fontWeight = FontWeight.SemiBold,
                    textAlign = TextAlign.Center
                )
            }
        } else if (KineticChoreographyRuntime.isKineticTemplate(tplRaw)) {
            val localTime = (playheadSec - t.startTimeSec).coerceIn(0.0, t.durationSec.coerceAtLeast(0.5))
            KineticChoreographyPreviewFrame(
                rawJson = tplRaw,
                controlsJson = t.textTemplateControlsJson.orEmpty().ifBlank { "{}" },
                text = t.textContent,
                localTimeSec = localTime,
                durationSec = t.durationSec.coerceAtLeast(0.5),
                canvasWidthDp = cW,
                canvasHeightDp = canvasHeightDp
            )
        } else {
            val localTime = (playheadSec - t.startTimeSec).coerceIn(0.0, t.durationSec.coerceAtLeast(0.5))
            StudioTextTemplateFrame(
                rawJson = tplRaw,
                controlsJson = t.textTemplateControlsJson.orEmpty().ifBlank { "{}" },
                localTimeSec = localTime,
                durationSec = t.durationSec.coerceAtLeast(0.5),
                isPlaying = isPlaying,
                maxWidthDp = cW * 0.94f,
                maxHeightDp = (canvasHeightDp * 0.62f).coerceAtLeast(72f),
                fallbackTitle = t.textContent.ifBlank { "Template" },
                fallbackSubtitle = t.textSubtitle,
                accentColor = accentColor
            )
        }
    } else if (isTemplateCard) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .widthIn(max = safeWDp)
                .clip(RoundedCornerShape(pillRadiusDp))
                .background(Color.Black.copy(alpha = 0.72f))
                .border(0.75.dp, Color.White.copy(alpha = 0.16f), RoundedCornerShape(pillRadiusDp))
                .padding(horizontal = padHDp, vertical = padVDp)
        ) {
            Box(
                modifier = Modifier
                    .width(3.dp)
                    .height(if (t.textSubtitle.isNotBlank()) (fontSizeVal * 1.9f).coerceAtLeast(24f).dp else (fontSizeVal * 1.1f).coerceAtLeast(14f).dp)
                    .clip(RoundedCornerShape(2.dp))
                    .background(if (styleId == "gold") Color(0xFFFBBF24) else accentColor)
            )
            Spacer(Modifier.width((fontSizeVal * 0.42f).coerceAtLeast(5f).dp))
            Column(horizontalAlignment = horizAlign) {
                Text(
                    t.textContent.ifBlank { "Title" },
                    color = fgColor,
                    fontFamily = FontFamily.SansSerif,
                    fontWeight = FontWeight.Bold,
                    fontSize = fontSp,
                    letterSpacing = trackingSp,
                    textAlign = alignEnum,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    style = TextStyle(shadow = textShadow)
                )
                if (t.textSubtitle.isNotBlank()) {
                    Text(
                        t.textSubtitle,
                        color = Color.White.copy(alpha = 0.78f),
                        fontFamily = FontFamily.SansSerif,
                        fontWeight = FontWeight.Medium,
                        fontSize = subFontSp,
                        textAlign = alignEnum,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        }
    } else {
        val hasBox = t.textBgEnabled || styleId == "pill-dark" || styleId == "pill-yellow"
        val valignStr = t.textValign.lowercase()
        val boxContentAlign = when (valignStr) {
            "top" -> Alignment.TopCenter
            "bottom" -> Alignment.BottomCenter
            else -> Alignment.Center
        }
        val minBoxHDp = if (hasBox && valignStr != "center") (fontSizeVal * 2.8f).dp else 0.dp
        val unboxedOffsetY = if (!hasBox) {
            when (valignStr) {
                "top" -> (-fontSizeVal * 0.28f).dp
                "bottom" -> (fontSizeVal * 0.28f).dp
                else -> 0.dp
            }
        } else 0.dp
        Box(
            contentAlignment = boxContentAlign,
            modifier = Modifier
                .widthIn(max = safeWDp)
                .then(
                    if (hasBox) Modifier
                        .heightIn(min = minBoxHDp)
                        .clip(RoundedCornerShape(pillRadiusDp))
                        .background(if (styleId == "pill-yellow") Color(0xFFFACC15).copy(alpha = bgAlpha) else Color.Black.copy(alpha = bgAlpha))
                        .padding(horizontal = padHDp, vertical = padVDp)
                    else Modifier
                        .offset(y = unboxedOffsetY)
                        .padding(horizontal = 4.dp, vertical = 2.dp)
                )
        ) {
            Column(horizontalAlignment = horizAlign) {
                val apiSpec = if (styleId == "api-spec") {
                    TextEffectRenderSpec.fromJsonString(t.textEffectSpecJson)
                } else null
                if (apiSpec != null && !apiSpec.rawJson.isNullOrBlank()) {
                    val ctx = LocalContext.current
                    val txt = t.textContent.ifBlank { "Text" }
                    var fxBmp by remember(apiSpec.rawJson, txt) {
                        mutableStateOf(StudioTextEffectRenderer.getCached(ctx, apiSpec.rawJson, txt))
                    }
                    LaunchedEffect(apiSpec.rawJson, txt) {
                        if (fxBmp == null) {
                            StudioTextEffectRenderer.render(ctx, apiSpec.rawJson, txt) { rendered ->
                                if (rendered != null) fxBmp = rendered
                            }
                        }
                    }
                    val img = fxBmp
                    if (img != null) {
                        val maxW = cW * 0.86f
                        val maxH = (canvasHeightDp * 0.46f).coerceAtLeast(60f)
                        val aspect = (img.width.toFloat() / img.height.coerceAtLeast(1).toFloat()).coerceAtLeast(0.2f)
                        val wDp = minOf(maxW, maxH * aspect)
                        val hDp = wDp / aspect
                        Image(
                            bitmap = img.asImageBitmap(),
                            contentDescription = txt,
                            contentScale = ContentScale.Fit,
                            modifier = Modifier.size(width = wDp.dp, height = hDp.dp)
                        )
                    } else {
                        Text(
                            txt,
                            color = Color(apiSpec.gradientStartHex ?: apiSpec.fillHex).copy(alpha = 0.85f),
                            fontWeight = FontWeight.Black,
                            fontSize = fontSp,
                            textAlign = alignEnum,
                            modifier = Modifier.padding(6.dp)
                        )
                    }
                } else if (styleId == "glitch") {
                    Box {
                        Text(t.textContent.ifBlank { "Text" }, color = Color(0xFF22D3EE).copy(alpha = 0.85f), fontWeight = FontWeight.ExtraBold, fontSize = fontSp, textAlign = alignEnum, modifier = Modifier.offset(x = (-1.5).dp, y = (-0.4).dp))
                        Text(t.textContent.ifBlank { "Text" }, color = Color(0xFFF43F5E).copy(alpha = 0.85f), fontWeight = FontWeight.ExtraBold, fontSize = fontSp, textAlign = alignEnum, modifier = Modifier.offset(x = 1.5.dp, y = 0.4.dp))
                        Text(t.textContent.ifBlank { "Text" }, color = fgColor, fontWeight = FontWeight.ExtraBold, fontSize = fontSp, textAlign = alignEnum)
                    }
                } else if (styleId == "outline") {
                    MultiPassStrokedText(t.textContent.ifBlank { "Text" }, fgColor, Color.Black, strokeDp = strokeVal, fontSizeSp = fontSp.value, letterSpacingSp = trackingSp.value, textAlign = alignEnum, maxLines = 4)
                } else if (styleId == "outline-light") {
                    MultiPassStrokedText(t.textContent.ifBlank { "Text" }, fgColor, Color.White, strokeDp = strokeVal, fontSizeSp = fontSp.value, letterSpacingSp = trackingSp.value, textAlign = alignEnum, maxLines = 4)
                } else if (styleId == "gold") {
                    MultiPassStrokedText(t.textContent.ifBlank { "Text" }, Color(0xFFFCD34D), Color(0xFFB45309), strokeDp = (strokeVal * 0.8f).coerceAtLeast(0.8f), fontSizeSp = fontSp.value, letterSpacingSp = trackingSp.value, textAlign = alignEnum, maxLines = 4)
                } else if (customStrokeDp > 0.25f && styleId != "pill-yellow") {
                    MultiPassStrokedText(
                        if (styleId == "cinema") t.textContent.ifBlank { "Text" }.uppercase() else t.textContent.ifBlank { "Text" },
                        fgColor,
                        customStrokeColor,
                        strokeDp = customStrokeDp,
                        fontSizeSp = fontSp.value,
                        letterSpacingSp = trackingSp.value,
                        textAlign = alignEnum,
                        maxLines = 4
                    )
                } else {
                    Text(
                        if (styleId == "cinema") t.textContent.ifBlank { "Text" }.uppercase() else t.textContent.ifBlank { "Text" },
                        color = fgColor,
                        fontFamily = FontFamily.SansSerif,
                        fontWeight = FontWeight.Bold,
                        fontSize = fontSp,
                        letterSpacing = trackingSp,
                        textAlign = alignEnum,
                        maxLines = 4,
                        overflow = TextOverflow.Ellipsis,
                        style = TextStyle(shadow = textShadow)
                    )
                }
                if (t.textSubtitle.isNotBlank()) {
                    Text(
                        t.textSubtitle,
                        color = Color.White.copy(alpha = 0.82f),
                        fontFamily = FontFamily.SansSerif,
                        fontWeight = FontWeight.Medium,
                        fontSize = subFontSp,
                        textAlign = alignEnum,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        }
    }
}

/**
 * Renders an animated `@clypra-studio/engine` text template frame at clip-local [localTimeSec].
 * Holds the last rendered frame while the next frame renders for zero-flicker playback & scrubbing.
 */
@Composable
private fun KineticChoreographyPreviewFrame(
    rawJson: String,
    controlsJson: String,
    text: String,
    localTimeSec: Double,
    durationSec: Double,
    canvasWidthDp: Float,
    canvasHeightDp: Float
) {
    val ctx = LocalContext.current
    val density = LocalDensity.current
    val outW = with(density) { canvasWidthDp.dp.roundToPx().coerceAtLeast(64) }
    val outH = with(density) { canvasHeightDp.dp.roundToPx().coerceAtLeast(64) }
    val identity = remember(rawJson, controlsJson, text, durationSec, outW, outH) {
        "${rawJson.hashCode()}||${controlsJson.hashCode()}||$text||${(durationSec * 10).toInt()}||${outW}x$outH"
    }
    val gatedNotices = remember(rawJson, controlsJson) {
        KineticChoreographyRuntime.detectGatedNotices(rawJson, controlsJson)
    }
    var plan by remember(identity) { mutableStateOf<KineticChoreographyRuntime.BatchPlanEnvelope?>(null) }
    val beatBitmaps = remember(identity) { mutableStateMapOf<String, android.graphics.Bitmap>() }

    LaunchedEffect(identity) {
        val reqJson = KineticChoreographyRuntime.buildBatchRequestJson(
            templateRawJson = rawJson,
            controlsJson = controlsJson,
            text = text,
            durationSec = durationSec,
            canvasWidth = outW,
            canvasHeight = outH,
            fps = 30.0
        ) ?: return@LaunchedEffect
        StudioTextEffectRenderer.solveKineticBatch(ctx, reqJson) { env ->
            if (env != null) {
                plan = env
                for (beat in KineticChoreographyRuntime.uniqueBeats(env)) {
                    StudioTextEffectRenderer.renderKineticBeat(ctx, beat.rawJson, beat.rasterKey, outW, outH) { bmp ->
                        if (bmp != null) beatBitmaps[beat.rasterKey] = bmp
                    }
                }
            }
        }
    }

    Box(
        modifier = Modifier.size(width = canvasWidthDp.dp, height = canvasHeightDp.dp)
    ) {
        val currentPlan = plan
        if (currentPlan != null && beatBitmaps.isNotEmpty()) {
            val beatStates = KineticChoreographyRuntime.statesAtTime(currentPlan, localTimeSec)
            beatStates.forEach { st ->
                val bmp = beatBitmaps[st.rasterKey]
                if (bmp != null && st.opacity > 0.001) {
                    val sigmaPx = KineticChoreographyRuntime.sigmaPx(st.blurFractionOfOutputWidth, outW.toDouble()).toFloat()
                    val posXDp = canvasWidthDp * st.transform.translateX.toFloat()
                    val posYDp = canvasHeightDp * st.transform.translateY.toFloat()
                    val bwDp = with(density) { bmp.width.toDp() }
                    val bhDp = with(density) { bmp.height.toDp() }
                    Image(
                        bitmap = bmp.asImageBitmap(),
                        contentDescription = text,
                        contentScale = ContentScale.Fit,
                        modifier = Modifier
                            .size(width = bwDp, height = bhDp)
                            .offset(x = posXDp.dp - bwDp / 2f, y = posYDp.dp - bhDp / 2f)
                            .graphicsLayer {
                                alpha = st.opacity.toFloat().coerceIn(0f, 1f)
                                scaleX = st.transform.scaleX.toFloat()
                                scaleY = st.transform.scaleY.toFloat()
                                rotationZ = st.transform.rotateDeg.toFloat()
                                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S && sigmaPx > 0.5f) {
                                    val effectRadius = KineticChoreographyRuntime.androidRenderEffectRadiusPx(sigmaPx.toDouble()).toFloat()
                                    if (effectRadius > 0.01f) {
                                        renderEffect = android.graphics.RenderEffect.createBlurEffect(
                                            effectRadius,
                                            effectRadius,
                                            android.graphics.Shader.TileMode.CLAMP
                                        ).asComposeRenderEffect()
                                    }
                                }
                            }
                    )
                }
            }
        } else {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .align(Alignment.Center)
                    .clip(RoundedCornerShape(7.dp))
                    .background(Color.Black.copy(alpha = 0.66f))
                    .padding(horizontal = 10.dp, vertical = 6.dp)
            ) {
                Text(text.ifBlank { "Kinetic Template" }, color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold)
            }
        }

        if (gatedNotices.isNotEmpty()) {
            Box(
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .padding(top = 6.dp)
                    .clip(RoundedCornerShape(6.dp))
                    .background(Color(0xE017171F))
                    .border(1.dp, Color(0xFFF59E0B), RoundedCornerShape(6.dp))
                    .padding(horizontal = 8.dp, vertical = 3.dp)
            ) {
                Text(
                    gatedNotices.joinToString(" • "),
                    color = Color(0xFFFDE68A),
                    fontSize = 9.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }
        }
    }
}

@Composable
internal fun StudioTextTemplateFrame(
    rawJson: String,
    controlsJson: String,
    localTimeSec: Double,
    durationSec: Double,
    isPlaying: Boolean,
    maxWidthDp: Float,
    maxHeightDp: Float,
    fallbackTitle: String = "Template",
    fallbackSubtitle: String = "",
    accentColor: Color = Color(0xFF7CC4E8)
) {
    val ctx = LocalContext.current
    val identity = remember(rawJson, controlsJson) { "${rawJson.hashCode()}||${controlsJson.hashCode()}" }
    val heroT = remember(rawJson, durationSec) {
        TextTemplateMeta.parse(rawJson)?.heroTimeSec ?: minOf(1.2, maxOf(0.35, durationSec * 0.45))
    }
    val qTime = StudioTextEffectRenderer.quantizeTemplateTime(localTimeSec, durationSec)
    val qBucket = kotlin.math.round(qTime * 20.0).toInt()

    var lastBmp by remember(identity) {
        mutableStateOf(
            StudioTextEffectRenderer.getCachedTemplateFrame(ctx, rawJson, controlsJson, qTime, durationSec)
                ?: StudioTextEffectRenderer.getCachedTemplateFrame(ctx, rawJson, controlsJson, heroT, durationSec)
        )
    }

    val exactHit = remember(identity, qBucket) {
        StudioTextEffectRenderer.getCachedTemplateFrame(ctx, rawJson, controlsJson, qTime, durationSec)
    }
    val display = exactHit ?: lastBmp

    LaunchedEffect(identity, qBucket, isPlaying) {
        // Warm & persist hero frame once so project poster thumbnails never show blank t=0.
        if (StudioTextEffectRenderer.getCachedTemplateFrame(ctx, rawJson, controlsJson, heroT, durationSec) == null) {
            StudioTextEffectRenderer.renderTemplateFrame(
                ctx, rawJson, controlsJson, heroT, durationSec, persistToDisk = true
            ) { heroBmp ->
                if (heroBmp != null && lastBmp == null) lastBmp = heroBmp
            }
        }
        val hit = StudioTextEffectRenderer.getCachedTemplateFrame(ctx, rawJson, controlsJson, qTime, durationSec)
        if (hit != null) {
            lastBmp = hit
        } else {
            StudioTextEffectRenderer.renderTemplateFrame(
                ctx, rawJson, controlsJson, qTime, durationSec,
                persistToDisk = kotlin.math.abs(qTime - heroT) < 0.06
            ) { rendered ->
                if (rendered != null) lastBmp = rendered
            }
        }
        if (isPlaying) {
            StudioTextEffectRenderer.prefetchTemplateFrames(
                ctx, rawJson, controlsJson, qTime, durationSec, stepSec = 0.05, count = 5
            )
        }
    }

    if (display != null) {
        val aspect = (display.width.toFloat() / display.height.coerceAtLeast(1).toFloat()).coerceAtLeast(0.25f)
        val wDp = minOf(maxWidthDp, maxHeightDp * aspect)
        val hDp = wDp / aspect
        Image(
            bitmap = display.asImageBitmap(),
            contentDescription = fallbackTitle,
            contentScale = ContentScale.Fit,
            modifier = Modifier.size(width = wDp.dp, height = hDp.dp)
        )
    } else {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .clip(RoundedCornerShape(7.dp))
                .background(Color.Black.copy(alpha = 0.66f))
                .padding(horizontal = 10.dp, vertical = 5.dp)
        ) {
            Box(
                Modifier
                    .width(3.dp)
                    .height(if (fallbackSubtitle.isNotBlank()) 26.dp else 16.dp)
                    .clip(RoundedCornerShape(2.dp))
                    .background(accentColor)
            )
            Spacer(Modifier.width(6.dp))
            Column {
                Text(fallbackTitle, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (fallbackSubtitle.isNotBlank()) {
                    Text(fallbackSubtitle, color = Color.White.copy(alpha = 0.75f), fontWeight = FontWeight.Medium, fontSize = 9.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}

/** Renders a word-timed animated `@clypra-studio/engine/captions` frame on the editor canvas. */
@Composable
private fun StudioCaptionFrame(
    text: String,
    styleJson: String,
    activeWordIdx: Int,
    durationMs: Double,
    maxWidthDp: Float,
    maxHeightDp: Float
) {
    val ctx = LocalContext.current
    val identity = remember(text, styleJson) { "${text.hashCode()}||${styleJson.hashCode()}" }
    var lastBmp by remember(identity) {
        mutableStateOf(StudioTextEffectRenderer.getCachedCaptionFrame(ctx, text, styleJson, activeWordIdx))
    }
    val exact = remember(identity, activeWordIdx) {
        StudioTextEffectRenderer.getCachedCaptionFrame(ctx, text, styleJson, activeWordIdx)
    }
    val display = exact ?: lastBmp

    LaunchedEffect(identity, activeWordIdx) {
        val hit = StudioTextEffectRenderer.getCachedCaptionFrame(ctx, text, styleJson, activeWordIdx)
        if (hit != null) {
            lastBmp = hit
            return@LaunchedEffect
        }
        StudioTextEffectRenderer.renderCaptionFrame(
            ctx, text, styleJson, activeWordIdx, durationMs, persistToDisk = activeWordIdx == 0
        ) { rendered ->
            if (rendered != null) lastBmp = rendered
        }
    }

    if (display != null) {
        val aspect = (display.width.toFloat() / display.height.coerceAtLeast(1).toFloat()).coerceAtLeast(0.3f)
        val wDp = minOf(maxWidthDp, maxHeightDp * aspect)
        val hDp = wDp / aspect
        Image(
            bitmap = display.asImageBitmap(),
            contentDescription = text,
            contentScale = ContentScale.Fit,
            modifier = Modifier.size(width = wDp.dp, height = hDp.dp)
        )
    } else {
        // Never flash a hardcoded yellow placeholder while the styled caption bitmap renders.
        Spacer(Modifier.size(0.dp))
    }
}
