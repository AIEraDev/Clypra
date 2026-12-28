package com.clypra.mobile.prototype.ui.editor.sheets

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ChevronLeft
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.app.ClypraEngine
import com.clypra.mobile.prototype.model.MediaKind
import com.clypra.mobile.prototype.model.ProjectMediaAsset
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.ClypraRadius
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import com.clypra.mobile.prototype.ui.ClypraIcons
import java.nio.ByteBuffer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Flagship Source Preview & Range Cut-Out Sheet (desktop `SourcePreview.tsx` parity).
 * Lets users scrub a Project Bin asset, drag `In` / `Out` handles over its real filmstrip,
 * and drop only the exact selected range onto the timeline (as Main clip or Overlay).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SourceRangeModalSheet(
    store: PrototypeStore,
    asset: ProjectMediaAsset,
    onDismiss: () -> Unit
) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val glassBg = if (isDark) Color.White.copy(alpha = 0.09f) else Color.Black.copy(alpha = 0.055f)
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val density = LocalDensity.current

    val safeDuration = max(0.3, asset.durationSec)
    val isVideo = asset.kind == MediaKind.VIDEO
    val isImage = asset.kind == MediaKind.IMAGE
    var inSec by remember(asset.id) { mutableDoubleStateOf(0.0) }
    var outSec by remember(asset.id) { mutableDoubleStateOf(safeDuration) }
    var scrubSec by remember(asset.id) { mutableDoubleStateOf(0.0) }
    var isPlayingPreview by remember(asset.id) { mutableStateOf(false) }
    var previewBitmap by remember(asset.id) { mutableStateOf<Bitmap?>(null) }
    val stripBitmaps = remember(asset.id) { mutableStateMapOf<Int, Bitmap>() }
    val spanSec = max(0.3, outSec - inSec)

    LaunchedEffect(asset.id) {
        if (!asset.id.startsWith("/")) return@LaunchedEffect
        val engine = ClypraEngine()
        if (isImage) {
            previewBitmap = withContext(Dispatchers.IO) { runCatching { decodeSampledBitmap(asset.id, 960) }.getOrNull() }
        } else if (isVideo) {
            previewBitmap = withContext(Dispatchers.IO) { decodeVideoBmp(engine, asset.id, 0.0, 360) }
            withContext(Dispatchers.IO) {
                for (idx in 0 until 8) {
                    val t = (safeDuration * (idx + 0.5)) / 8.0
                    decodeVideoBmp(engine, asset.id, t, 96)?.let { bmp ->
                        withContext(Dispatchers.Main) { stripBitmaps[idx] = bmp }
                    }
                }
            }
        }
    }

    LaunchedEffect((scrubSec * 4.0).roundToInt(), asset.id) {
        if (!isVideo || !asset.id.startsWith("/")) return@LaunchedEffect
        val bmp = withContext(Dispatchers.IO) { decodeVideoBmp(ClypraEngine(), asset.id, scrubSec, 360) }
        if (bmp != null) previewBitmap = bmp
    }

    LaunchedEffect(isPlayingPreview) {
        if (!isPlayingPreview) return@LaunchedEffect
        while (isPlayingPreview) {
            delay(120L)
            val next = scrubSec + 0.12
            scrubSec = if (next >= outSec) inSec else next
        }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = if (isDark) palette.surfaceCard else Color.White,
        shape = RoundedCornerShape(topStart = ClypraRadius.sheet, topEnd = ClypraRadius.sheet),
        dragHandle = { SheetDragHandlePill() },
        modifier = Modifier.statusBarsPadding().fillMaxHeight(0.95f)
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .navigationBarsPadding()
                .imePadding()
                .padding(horizontal = 16.dp)
                .padding(bottom = 14.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            // Header
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Box(
                    modifier = Modifier
                        .size(34.dp)
                        .clip(CircleShape)
                        .background(glassBg)
                        .clickable(onClick = onDismiss),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.Rounded.ChevronLeft, contentDescription = "Back", tint = palette.textPrimary, modifier = Modifier.size(20.dp))
                }
                Column(Modifier.weight(1f).padding(horizontal = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("Cut Range", color = palette.textPrimary, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                    Text(asset.name, color = palette.textMuted, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .background(palette.accentPrimary.copy(alpha = 0.14f))
                        .padding(horizontal = 9.dp, vertical = 5.dp)
                ) {
                    Text(
                        store.formatPreciseTimecode(spanSec),
                        color = palette.accentPrimary,
                        fontSize = 11.sp,
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }

            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
            // Source Monitor
            val baseColor = Color(asset.colorSeedHex)
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(280.dp)
                    .clip(RoundedCornerShape(16.dp))
                    .background(Color(0xFF0A0D12))
                    .border(0.75.dp, Color.White.copy(alpha = 0.1f), RoundedCornerShape(16.dp)),
                contentAlignment = Alignment.Center
            ) {
                val bmp = previewBitmap
                if (bmp != null) {
                    Image(
                        bitmap = bmp.asImageBitmap(),
                        contentDescription = asset.name,
                        contentScale = ContentScale.Fit,
                        modifier = Modifier.fillMaxSize()
                    )
                } else {
                    Box(
                        Modifier.fillMaxSize().background(
                            Brush.linearGradient(listOf(lerp(baseColor, Color.White, 0.14f), lerp(baseColor, Color.Black, 0.48f)))
                        ),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            painterResource(if (isVideo) ClypraIcons.ClipsTab else if (isImage) ClypraIcons.Layers else ClypraIcons.AudioTab),
                            contentDescription = null,
                            tint = Color.White.copy(alpha = 0.5f),
                            modifier = Modifier.size(32.dp)
                        )
                    }
                }

                if (isVideo) {
                    Box(
                        modifier = Modifier
                            .size(48.dp)
                            .clip(CircleShape)
                            .background(Color.Black.copy(alpha = 0.55f))
                            .border(1.dp, Color.White.copy(alpha = 0.24f), CircleShape)
                            .clickable { isPlayingPreview = !isPlayingPreview },
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            painterResource(if (isPlayingPreview) ClypraIcons.Pause else ClypraIcons.Play),
                            contentDescription = if (isPlayingPreview) "Pause" else "Play",
                            tint = Color.White,
                            modifier = Modifier.size(20.dp)
                        )
                    }
                }

                Row(
                    modifier = Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(10.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    TimePill("IN ${store.formatPreciseTimecode(inSec)}", Color.White)
                    TimePill(store.formatPreciseTimecode(scrubSec), palette.accentPrimary)
                    TimePill("OUT ${store.formatPreciseTimecode(outSec)}", Color.White)
                }
            }

            // Dual-Handle Range Filmstrip Scrubber
            if (!isImage) {
                BoxWithConstraints(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(58.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(Color.Black.copy(alpha = 0.45f))
                ) {
                    val widthPx = with(density) { maxWidth.toPx().coerceAtLeast(1f) }
                    val inFrac = (inSec / safeDuration).toFloat().coerceIn(0f, 1f)
                    val outFrac = (outSec / safeDuration).toFloat().coerceIn(inFrac, 1f)
                    val playFrac = (scrubSec / safeDuration).toFloat().coerceIn(0f, 1f)
                    val rangeLeftDp = maxWidth * inFrac
                    val rangeWidthDp = (maxWidth * (outFrac - inFrac)).coerceAtLeast(24.dp)

                    Row(
                        Modifier
                            .fillMaxSize()
                            .alpha(0.32f)
                            .pointerInput(safeDuration) {
                                detectTapGestures { pos ->
                                    isPlayingPreview = false
                                    scrubSec = ((pos.x / widthPx) * safeDuration).coerceIn(0.0, safeDuration)
                                }
                            }
                    ) {
                        for (idx in 0 until 8) {
                            val bmp = stripBitmaps[idx]
                            Box(Modifier.weight(1f).fillMaxHeight()) {
                                if (bmp != null) {
                                    Image(bmp.asImageBitmap(), contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                                } else {
                                    Box(Modifier.fillMaxSize().background(baseColor.copy(alpha = 0.55f)))
                                }
                            }
                        }
                    }

                    // Active selected range border
                    Box(
                        Modifier
                            .offset(x = rangeLeftDp)
                            .width(rangeWidthDp)
                            .fillMaxHeight()
                            .border(2.5.dp, palette.accentPrimary, RoundedCornerShape(8.dp))
                    )

                    // Playhead line
                    Box(
                        Modifier
                            .offset(x = (maxWidth * playFrac).coerceIn(0.dp, (maxWidth - 2.5.dp).coerceAtLeast(0.dp)))
                            .width(2.5.dp)
                            .fillMaxHeight()
                            .background(Color.White)
                    )

                    // IN handle (28dp touch target)
                    Box(
                        modifier = Modifier
                            .offset(x = (rangeLeftDp - 14.dp).coerceAtLeast(0.dp))
                            .width(28.dp)
                            .fillMaxHeight()
                            .pointerInput(safeDuration, outSec) {
                                detectHorizontalDragGestures { change, dragAmount ->
                                    change.consume()
                                    isPlayingPreview = false
                                    val deltaSec = (dragAmount / widthPx) * safeDuration
                                    val next = max(0.0, min(outSec - 0.3, inSec + deltaSec))
                                    inSec = next
                                    scrubSec = next
                                }
                            },
                        contentAlignment = Alignment.Center
                    ) {
                        RangeHandleBar(palette.accentPrimary, palette.accentOnPrimary)
                    }

                    // OUT handle (28dp touch target)
                    Box(
                        modifier = Modifier
                            .offset(x = (maxWidth * outFrac - 14.dp).coerceIn(0.dp, (maxWidth - 28.dp).coerceAtLeast(0.dp)))
                            .width(28.dp)
                            .fillMaxHeight()
                            .pointerInput(safeDuration, inSec) {
                                detectHorizontalDragGestures { change, dragAmount ->
                                    change.consume()
                                    isPlayingPreview = false
                                    val deltaSec = (dragAmount / widthPx) * safeDuration
                                    val next = min(safeDuration, max(inSec + 0.3, outSec + deltaSec))
                                    outSec = next
                                    scrubSec = next
                                }
                            },
                        contentAlignment = Alignment.Center
                    ) {
                        RangeHandleBar(palette.accentPrimary, palette.accentOnPrimary)
                    }
                }

                // Mark In / Out / Full controls
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    RangeActionChip("Set In [", palette.surfaceRaised, palette.textPrimary, Modifier.weight(1f)) {
                        inSec = max(0.0, min(outSec - 0.3, scrubSec))
                    }
                    RangeActionChip("Set Out ]", palette.surfaceRaised, palette.textPrimary, Modifier.weight(1f)) {
                        outSec = min(safeDuration, max(inSec + 0.3, scrubSec))
                    }
                    RangeActionChip("Full", palette.accentPrimary.copy(alpha = 0.14f), palette.accentPrimary, Modifier.width(68.dp)) {
                        inSec = 0.0
                        outSec = safeDuration
                        scrubSec = 0.0
                    }
                }
            }

            Spacer(Modifier.weight(1f))

            // Primary Actions
            }

            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (asset.kind != MediaKind.AUDIO) {
                    Box(
                        modifier = Modifier
                            .height(46.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(palette.surfaceRaised)
                            .clickable {
                                store.addAssetRangeToTimeline(asset, inSec, outSec, asOverlay = true)
                            }
                            .padding(horizontal = 18.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text("Overlay", color = palette.textPrimary, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
                Row(
                    modifier = Modifier
                        .weight(1f)
                        .height(46.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(palette.accentPrimary)
                        .clickable {
                            store.addAssetRangeToTimeline(asset, inSec, outSec, asOverlay = store.pendingImportAsOverlay)
                        },
                    horizontalArrangement = Arrangement.Center,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(painterResource(ClypraIcons.LaunchPlus), contentDescription = null, tint = palette.accentOnPrimary, modifier = Modifier.size(15.dp))
                    Spacer(Modifier.width(6.dp))
                    Text(
                        if (isImage) "Add Photo" else "Add Range · ${store.formatPreciseTimecode(spanSec)}",
                        color = palette.accentOnPrimary,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Bold
                    )
                }
            }
        }
    }
}

@Composable
private fun TimePill(text: String, color: Color) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(6.dp))
            .background(Color.Black.copy(alpha = 0.68f))
            .padding(horizontal = 7.dp, vertical = 3.dp)
    ) {
        Text(text, color = color, fontSize = 10.sp, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun RangeHandleBar(barColor: Color, gripColor: Color) {
    Box(
        modifier = Modifier
            .size(width = 12.dp, height = 58.dp)
            .clip(RoundedCornerShape(5.dp))
            .background(barColor),
        contentAlignment = Alignment.Center
    ) {
        Box(
            Modifier
                .size(width = 2.5.dp, height = 20.dp)
                .clip(CircleShape)
                .background(gripColor.copy(alpha = 0.65f))
        )
    }
}

@Composable
private fun RangeActionChip(text: String, bg: Color, fg: Color, modifier: Modifier, onClick: () -> Unit) {
    Box(
        modifier = modifier
            .height(36.dp)
            .clip(RoundedCornerShape(9.dp))
            .background(bg)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        Text(text, color = fg, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
    }
}

private fun decodeVideoBmp(engine: ClypraEngine, path: String, timeSec: Double, maxHeight: Int): Bitmap? {
    val res = engine.extractThumbnailRgba(path, timeSec, maxHeight) ?: return null
    val (w, h, rgba) = res
    return runCatching {
        Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).apply {
            copyPixelsFromBuffer(ByteBuffer.wrap(rgba))
        }
    }.getOrNull()
}
