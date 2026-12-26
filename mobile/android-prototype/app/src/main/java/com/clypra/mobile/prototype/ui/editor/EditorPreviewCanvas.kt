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
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.viewinterop.AndroidView
import android.view.SurfaceHolder
import android.view.SurfaceView
import androidx.compose.runtime.LaunchedEffect
import kotlinx.coroutines.withTimeoutOrNull
import com.clypra.mobile.prototype.engine.SceneJsonBuilder
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.roundToInt
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.model.Project
import com.clypra.mobile.prototype.state.EditorSheet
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
        "1:1" -> 1f
        "21:9" -> 21f / 9f
        else -> 9f / 16f
    }
    val active = store.activeClipsAt(store.playheadSec)
    val baseVisual = active.firstOrNull { it.kind == ClipKind.VIDEO || it.kind == ClipKind.IMAGE }
    val overlays = active.filter { (it.kind == ClipKind.VIDEO || it.kind == ClipKind.IMAGE) && it.id != baseVisual?.id }
    val texts = active.filter { it.kind == ClipKind.TEXT }
    val captions = active.filter { it.kind == ClipKind.CAPTION }
    val hasRealMedia = active.any { it.mediaAssetId?.startsWith("/") == true }
    val frameShape = RoundedCornerShape(10.dp)

    val frameIdx = (store.playheadSec * project.fps).toInt().coerceAtLeast(0)
    val lastRenderKey = remember(project.id) { mutableStateOf("") }
    val activeSig = active
        .filter { it.kind == ClipKind.VIDEO || it.kind == ClipKind.IMAGE }
        .joinToString(",") {
            "${it.id}:${it.fitMode}:${it.scale}:${it.offsetX}:${it.offsetY}:${it.rotationDeg}:${it.opacity}:${it.blendMode}:${it.filterPreset}:${String.format(java.util.Locale.US, "%.2f", it.filterIntensity)}:${it.effectKind}:${String.format(java.util.Locale.US, "%.2f,%.2f,%.2f", it.exposure, it.contrast, it.saturation)}"
        }
    val renderKey = "${project.id}|${project.aspectRatio}|$frameIdx|${store.catalogRevision}|${store.isComparingOriginal}|$activeSig"
    LaunchedEffect(renderKey, store.engineSession.isSurfaceReady, hasRealMedia) {
        if (hasRealMedia && store.engineSession.isSurfaceReady && renderKey != lastRenderKey.value) {
            lastRenderKey.value = renderKey
            val json = SceneJsonBuilder.buildFrameRequestJson(
                project = project,
                timeSec = store.playheadSec,
                generation = store.engineSession.nextGeneration(),
                catalogRepo = store.catalogRepo,
                bypassGrades = store.isComparingOriginal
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
                            } else {
                                if (!store.isPlaying && store.playheadSec >= project.totalDurationSec - 0.05) {
                                    store.playheadSec = 0.0
                                }
                                store.isPlaying = !store.isPlaying
                            }
                        },
                        onPress = {
                            val held = try {
                                withTimeoutOrNull(140L) {
                                    tryAwaitRelease()
                                    false
                                } ?: true
                            } catch (_: Throwable) {
                                false
                            }
                            if (held && project.clips.isNotEmpty()) {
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

                // Top-left live engine & playback badges
                Row(
                    modifier = Modifier
                        .align(Alignment.TopStart)
                        .padding(8.dp),
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    if (store.engineSession.isEngineReady) {
                        Box(
                            modifier = Modifier
                                .background(Color.Black.copy(alpha = 0.58f), RoundedCornerShape(5.dp))
                                .padding(horizontal = 6.dp, vertical = 2.dp)
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                Box(Modifier.size(5.dp).clip(CircleShape).background(Color(0xFF22C55E)))
                                Text(
                                    "RUST v${store.engineSession.apiMajorVersion}",
                                    color = Color.White,
                                    fontSize = 8.5.sp,
                                    fontWeight = FontWeight.Bold,
                                    letterSpacing = 0.5.sp
                                )
                            }
                        }
                    }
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
                } else if (store.activeSheet == EditorSheet.FILTERS && baseVisual.filterPreset != "None") {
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
                                "${baseVisual.filterPreset} · ${(baseVisual.filterIntensity * 100f).toInt()}%",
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

        // Live magnetic snap & safe-zone guide overlay (visible only during active drag/rotate/resize)
        CanvasSnapGuideOverlay(guides = snapGuides, accent = palette.accentPrimary)

        // Captions (clipped inside the canvas frame)
        captions.firstOrNull()?.let { cap ->
            Box(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .padding(bottom = 16.dp, start = 10.dp, end = 10.dp)
                    .background(Color.Black.copy(alpha = 0.78f), RoundedCornerShape(6.dp))
                    .padding(horizontal = 9.dp, vertical = 4.dp)
            ) {
                Text(cap.textContent, color = Color(0xFFFACC15), fontWeight = FontWeight.SemiBold, fontSize = 11.5.sp)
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

        // Stacked PIP Overlays via shared CanvasTransformGizmo (live in full preview stage so off-edge drags stay grabbable)
        overlays.forEach { ov ->
            val isOvSelected = store.selectedClipId == ov.id
            val pipShape = RoundedCornerShape(7.dp)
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
                onGuidesChanged = { snapGuides = it }
            ) {
                Box(
                    modifier = Modifier
                        .size(
                            width = (canvasWidthDp.floatValue * 0.56f).coerceAtMost(130f).dp,
                            height = (canvasHeightDp.floatValue * 0.30f).coerceAtMost(92f).dp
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
        }

        // Styled Text & Lower-Third Templates via shared CanvasTransformGizmo
        texts.forEach { t ->
            val isTextSel = store.selectedClipId == t.id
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
            val cW = canvasWidthDp.floatValue.coerceAtLeast(120f)
            val safeWDp = (cW * 0.86f).dp
            val sizeNorm = ((t.textFontSize - 14f) / 26f).coerceIn(0f, 1f)
            val fontSizeVal = (cW * (0.052f + sizeNorm * 0.036f)).coerceIn(9f, 32f)
            val fontSp = fontSizeVal.sp
            val strokeVal = (fontSizeVal * 0.095f).coerceAtLeast(1.0f)
            val trackingSp = if (styleId == "cinema") (fontSizeVal * 0.14f).sp else 0.sp
            val padHDp = (fontSizeVal * 0.52f).coerceAtLeast(6f).dp
            val padVDp = (fontSizeVal * 0.26f).coerceAtLeast(3f).dp
            val pillRadiusDp = (fontSizeVal * 0.34f).coerceAtLeast(4f).dp
            val textShadow = when (styleId) {
                "neon" -> Shadow(color = Color(0xFF7CC4E8), offset = Offset.Zero, blurRadius = 12f)
                "retro" -> Shadow(color = Color(0xFFE11D48), offset = Offset(fontSizeVal * 0.1f, fontSizeVal * 0.1f), blurRadius = 0f)
                "shadow-hard" -> Shadow(color = Color.Black, offset = Offset(fontSizeVal * 0.1f, fontSizeVal * 0.1f), blurRadius = 0f)
                "shadow-soft" -> Shadow(color = Color.White.copy(alpha = 0.72f), offset = Offset.Zero, blurRadius = 8f)
                "pill-yellow", "pill-dark" -> null
                else -> Shadow(color = Color.Black.copy(alpha = 0.45f), offset = Offset(0f, 1.5f), blurRadius = 3f)
            }
            val isTemplateCard = !t.textTemplateId.isNullOrBlank()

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
                onGuidesChanged = { snapGuides = it }
            ) {
                if (isTemplateCard) {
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
                                .background(if (styleId == "gold") Color(0xFFFBBF24) else palette.accentPrimary)
                        )
                        Spacer(Modifier.width((fontSizeVal * 0.42f).coerceAtLeast(5f).dp))
                        Column(horizontalAlignment = horizAlign) {
                            Text(
                                t.textContent.ifBlank { "Title" },
                                color = fgColor,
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
                                    fontWeight = FontWeight.Medium,
                                    fontSize = (fontSizeVal * 0.6f).coerceAtLeast(7.5f).sp,
                                    textAlign = alignEnum,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                    }
                } else {
                    Box(
                        modifier = Modifier
                            .widthIn(max = safeWDp)
                            .then(
                                if (t.textBgEnabled || styleId == "pill-dark" || styleId == "pill-yellow") Modifier
                                    .clip(RoundedCornerShape(pillRadiusDp))
                                    .background(if (styleId == "pill-yellow") Color(0xFFFACC15) else Color.Black.copy(alpha = 0.74f))
                                    .padding(horizontal = padHDp, vertical = padVDp)
                                else Modifier.padding(horizontal = 4.dp, vertical = 2.dp)
                            )
                    ) {
                        Column(horizontalAlignment = horizAlign) {
                            val apiSpec = if (styleId == "api-spec") {
                                com.clypra.mobile.prototype.model.TextEffectRenderSpec.fromJsonString(t.textEffectSpecJson)
                            } else null
                            if (apiSpec != null) {
                                val outerStroke = (fontSizeVal * (apiSpec.strokeWidth * 0.015f).coerceAtLeast(0.06f)).coerceIn(1.6f, 4.2f)
                                val isDouble = apiSpec.strokeType == "double"
                                val fillTop = Color(apiSpec.gradientStartHex ?: apiSpec.fillHex)
                                val fillBot = Color(apiSpec.gradientEndHex ?: apiSpec.fillHex)
                                val specTrackSp = (apiSpec.letterSpacing * 0.25f).coerceIn(0f, 6f).sp
                                val specWeight = if (apiSpec.fontWeight >= 800) FontWeight.Black else FontWeight.Bold
                                val specShadow = when {
                                    apiSpec.glowEnabled -> Shadow(Color(apiSpec.glowHex).copy(alpha = 0.9f), Offset.Zero, (apiSpec.glowBlur * 0.6f).coerceAtLeast(6f))
                                    apiSpec.shadowEnabled -> Shadow(Color(apiSpec.shadowHex).copy(alpha = 0.75f), Offset(apiSpec.shadowOffsetX * 0.35f, apiSpec.shadowOffsetY * 0.35f), apiSpec.shadowBlur * 0.45f)
                                    else -> null
                                }
                                Box(
                                    modifier = Modifier
                                        .drawWithContent {
                                            val sk = apiSpec.skewX * 0.85f
                                            if (sk != 0f) {
                                                val ctx = drawContext.canvas.nativeCanvas
                                                ctx.save()
                                                ctx.translate(size.width / 2f, size.height / 2f)
                                                ctx.skew(sk, 0f)
                                                ctx.translate(-size.width / 2f, -size.height / 2f)
                                                this@drawWithContent.drawContent()
                                                ctx.restore()
                                            } else {
                                                this@drawWithContent.drawContent()
                                            }
                                        }
                                        .then(
                                            if (apiSpec.panelEnabled) Modifier
                                                .clip(RoundedCornerShape(pillRadiusDp))
                                                .background(Color(apiSpec.panelHex).copy(alpha = apiSpec.panelOpacity))
                                                .padding(horizontal = padHDp, vertical = padVDp)
                                            else Modifier.padding(horizontal = (outerStroke + 2f).dp, vertical = (outerStroke + 1f).dp)
                                        )
                                ) {
                                    val txt = t.textContent.ifBlank { "Text" }
                                    if (apiSpec.strokeEnabled && isDouble) {
                                        MultiPassStrokedText(txt, Color.Transparent, Color(apiSpec.strokeHex), strokeDp = outerStroke * 1.45f, fontSizeSp = fontSp.value, letterSpacingSp = specTrackSp.value, fontWeight = specWeight, textAlign = alignEnum, maxLines = 4)
                                        MultiPassStrokedText(txt, Color.Transparent, Color(0xFF241102), strokeDp = outerStroke * 0.65f, fontSizeSp = fontSp.value, letterSpacingSp = specTrackSp.value, fontWeight = specWeight, textAlign = alignEnum, maxLines = 4)
                                    } else if (apiSpec.strokeEnabled) {
                                        MultiPassStrokedText(txt, Color.Transparent, Color(apiSpec.strokeHex), strokeDp = outerStroke, fontSizeSp = fontSp.value, letterSpacingSp = specTrackSp.value, fontWeight = specWeight, textAlign = alignEnum, maxLines = 4)
                                    }
                                    Text(
                                        txt,
                                        fontWeight = specWeight,
                                        fontSize = fontSp,
                                        letterSpacing = specTrackSp,
                                        textAlign = alignEnum,
                                        maxLines = 4,
                                        overflow = TextOverflow.Ellipsis,
                                        style = TextStyle(
                                            brush = Brush.verticalGradient(listOf(fillTop, fillBot)),
                                            shadow = specShadow
                                        )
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
                            } else {
                                Text(
                                    if (styleId == "cinema") t.textContent.ifBlank { "Text" }.uppercase() else t.textContent.ifBlank { "Text" },
                                    color = fgColor,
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
                                    fontWeight = FontWeight.Medium,
                                    fontSize = (fontSizeVal * 0.6f).coerceAtLeast(7.5f).sp,
                                    textAlign = alignEnum,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
