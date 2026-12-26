package com.clypra.mobile.prototype.ui.editor

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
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
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.viewinterop.AndroidView
import android.view.SurfaceHolder
import android.view.SurfaceView
import androidx.compose.runtime.LaunchedEffect
import kotlinx.coroutines.withTimeoutOrNull
import com.clypra.mobile.prototype.engine.SceneJsonBuilder
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.model.Project
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import com.clypra.mobile.prototype.ui.ClypraIcons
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

    Box(
        modifier = Modifier
            .fillMaxHeight(0.94f)
            .aspectRatio(aspectFloat)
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

        // Stacked PIP Overlays (Direct-Manipulation: drag, pinch-zoom, rotate, snap-to-center)
        overlays.forEach { ov ->
            val isOvSelected = store.selectedClipId == ov.id
            var liveX by remember(ov.id, ov.offsetX) { mutableFloatStateOf(ov.offsetX) }
            var liveY by remember(ov.id, ov.offsetY) { mutableFloatStateOf(ov.offsetY) }
            var liveScale by remember(ov.id, ov.scale) { mutableFloatStateOf(ov.scale) }
            var liveRot by remember(ov.id, ov.rotationDeg) { mutableFloatStateOf(ov.rotationDeg) }

            val snappedX = if (abs(liveX) < 0.03f) 0f else liveX
            val snappedY = if (abs(liveY) < 0.03f) 0f else liveY

            if (isOvSelected && (snappedX == 0f || snappedY == 0f)) {
                if (snappedX == 0f) {
                    Box(Modifier.width(1.dp).fillMaxHeight().background(palette.accentPrimary.copy(alpha = 0.8f)))
                }
                if (snappedY == 0f) {
                    Box(Modifier.height(1.dp).fillMaxWidth().background(palette.accentPrimary.copy(alpha = 0.8f)))
                }
            }

            val pipShape = RoundedCornerShape(7.dp)
            Box(
                modifier = Modifier
                    .graphicsLayer {
                        translationX = snappedX * 180f
                        translationY = snappedY * 260f
                        rotationZ = liveRot
                        alpha = ov.opacity
                        scaleX = if (ov.flipX) -1f else 1f
                        scaleY = if (ov.flipY) -1f else 1f
                    }
                    .fillMaxWidth(liveScale.coerceIn(0.25f, 1.0f))
                    .fillMaxHeight(liveScale.coerceIn(0.2f, 0.85f))
                    .clip(pipShape)
                    .background(
                        Brush.linearGradient(
                            colors = listOf(
                                lerp(Color(ov.colorSeedHex), Color.White, 0.14f),
                                lerp(Color(ov.colorSeedHex), Color.Black, 0.35f)
                            )
                        )
                    )
                    .border(
                        width = if (isOvSelected) 1.75.dp else 0.75.dp,
                        color = if (isOvSelected) palette.accentPrimary else Color.White.copy(alpha = 0.25f),
                        shape = pipShape
                    )
                    .clickable { store.selectedClipId = ov.id }
                    .pointerInput(ov.id) {
                        detectTransformGestures { _, pan, zoom, rotation ->
                            store.selectedClipId = ov.id
                            liveX = (liveX + pan.x / 180f).coerceIn(-0.6f, 0.6f)
                            liveY = (liveY + pan.y / 260f).coerceIn(-0.6f, 0.6f)
                            liveScale = (liveScale * zoom).coerceIn(0.25f, 2.0f)
                            liveRot += rotation
                            store.updateSelectedTransform(
                                offsetX = if (abs(liveX) < 0.03f) 0f else liveX,
                                offsetY = if (abs(liveY) < 0.03f) 0f else liveY,
                                scale = liveScale,
                                rotationDeg = liveRot,
                                label = "Transform Overlay"
                            )
                        }
                    },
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
                if (isOvSelected) {
                    Box(Modifier.size(8.dp).align(Alignment.TopStart).clip(CircleShape).background(palette.accentPrimary))
                    Box(Modifier.size(8.dp).align(Alignment.TopEnd).clip(CircleShape).background(palette.accentPrimary))
                    Box(Modifier.size(8.dp).align(Alignment.BottomStart).clip(CircleShape).background(palette.accentPrimary))
                    Box(Modifier.size(8.dp).align(Alignment.BottomEnd).clip(CircleShape).background(palette.accentPrimary))
                }
            }
        }

        // Text Overlays
        texts.forEach { t ->
            Box(
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .padding(top = 24.dp)
                    .background(Color.Black.copy(alpha = 0.58f), RoundedCornerShape(6.dp))
                    .padding(horizontal = 10.dp, vertical = 4.dp)
            ) {
                Text(t.textContent, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 13.sp)
            }
        }

        // Captions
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
}
