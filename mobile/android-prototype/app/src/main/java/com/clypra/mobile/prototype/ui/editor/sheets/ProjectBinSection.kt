package com.clypra.mobile.prototype.ui.editor.sheets

import android.graphics.Bitmap
import com.clypra.mobile.prototype.ui.components.StudioThumbnailLoader
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.WarningAmber
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.app.ClypraEngine
import com.clypra.mobile.prototype.model.MediaKind
import com.clypra.mobile.prototype.model.ProjectMediaAsset
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import com.clypra.mobile.prototype.ui.ClypraIcons
import java.nio.ByteBuffer
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Flagship per-project Media Bin grid (desktop `MediaTab.tsx` parity).
 * Shows persistent project assets with `IN USE · N×` / `MISSING` badges,
 * search filtering, quick `+` full-add button, tap-to-cut-range, and `•••` lifecycle menu.
 */
@Composable
fun ProjectBinSection(
    store: PrototypeStore,
    onImportFromDevice: () -> Unit
) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val controlBg = if (isDark) Color.White.copy(alpha = 0.06f) else Color(0xFFF1F5F9)
    val hairlineStrong = if (isDark) Color.White.copy(alpha = 0.09f) else palette.borderDefault
    val allAssets = store.activeProject?.resolvedBinAssets.orEmpty()
    val missingCount = allAssets.count { it.isMissing }
    var searchText by remember { mutableStateOf("") }
    var renameTarget by remember { mutableStateOf<ProjectMediaAsset?>(null) }
    var renameText by remember { mutableStateOf("") }

    val q = searchText.trim().lowercase(Locale.US)
    val filtered = allAssets.filter { q.isEmpty() || it.name.lowercase(Locale.US).contains(q) }

    Column(modifier = Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        // Unified search bar
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp)
                .height(40.dp)
                .clip(RoundedCornerShape(12.dp))
                .background(controlBg)
                .border(0.5.dp, hairlineStrong, RoundedCornerShape(12.dp))
                .padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Icon(painterResource(ClypraIcons.Search), contentDescription = null, tint = palette.textMuted, modifier = Modifier.size(15.dp))
            Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                if (searchText.isEmpty()) {
                    Text("Search project media…", color = palette.textMuted, fontSize = 13.sp)
                }
                BasicTextField(
                    value = searchText,
                    onValueChange = { searchText = it },
                    singleLine = true,
                    textStyle = TextStyle(color = palette.textPrimary, fontSize = 13.sp),
                    cursorBrush = SolidColor(palette.accentPrimary),
                    modifier = Modifier.fillMaxWidth()
                )
            }
            if (searchText.isNotEmpty()) {
                Icon(
                    Icons.Rounded.Close,
                    contentDescription = "Clear",
                    tint = palette.textMuted,
                    modifier = Modifier.size(15.dp).clickable { searchText = "" }
                )
            }
        }

        if (missingCount > 0) {
            Surface(
                color = palette.warning.copy(alpha = 0.12f),
                shape = RoundedCornerShape(12.dp),
                border = androidx.compose.foundation.BorderStroke(0.5.dp, palette.warning.copy(alpha = 0.28f)),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Icon(Icons.Rounded.WarningAmber, contentDescription = null, tint = palette.warning, modifier = Modifier.size(15.dp))
                    Text(
                        "$missingCount missing asset${if (missingCount == 1) "" else "s"} in this project",
                        color = palette.textPrimary,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }
        }

        if (filtered.isEmpty()) {
            Box(
                modifier = Modifier.fillMaxSize().padding(horizontal = 24.dp),
                contentAlignment = Alignment.Center
            ) {
                Surface(
                    color = if (isDark) Color.White.copy(alpha = 0.04f) else Color(0xFFF8FAFC),
                    shape = RoundedCornerShape(20.dp),
                    border = androidx.compose.foundation.BorderStroke(0.5.dp, hairlineStrong),
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp)
                ) {
                    Column(
                        modifier = Modifier.padding(horizontal = 24.dp, vertical = 28.dp),
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        Box(
                            modifier = Modifier
                                .size(60.dp)
                                .clip(RoundedCornerShape(18.dp))
                                .background(palette.accentPrimary.copy(alpha = 0.12f))
                                .border(1.dp, palette.accentPrimary.copy(alpha = 0.22f), RoundedCornerShape(18.dp)),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(painterResource(ClypraIcons.Folder), contentDescription = null, tint = palette.accentPrimary, modifier = Modifier.size(26.dp))
                        }
                        Spacer(Modifier.height(18.dp))
                        Text(
                            if (allAssets.isEmpty()) "Project Bin is empty" else "No matching media",
                            color = palette.textPrimary,
                            fontSize = 17.5.sp,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = (-0.2).sp
                        )
                        Spacer(Modifier.height(8.dp))
                        Text(
                            if (allAssets.isEmpty()) "Import videos or photos to reuse them and cut ranges anytime."
                            else "Try a different search term.",
                            color = palette.textMuted,
                            fontSize = 13.sp,
                            lineHeight = 19.sp,
                            textAlign = TextAlign.Center
                        )
                        if (allAssets.isEmpty()) {
                            Spacer(Modifier.height(22.dp))
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(44.dp)
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(palette.accentPrimary)
                                    .clickable(onClick = onImportFromDevice),
                                contentAlignment = Alignment.Center
                            ) {
                                Text("Browse Device Recents", color = palette.accentOnPrimary, fontSize = 13.5.sp, fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                }
            }
        } else {
            LazyVerticalGrid(
                columns = GridCells.Fixed(2),
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                items(filtered, key = { it.id }) { asset ->
                    BinAssetCard(
                        asset = asset,
                        usageCount = store.assetUsageCount(asset.id),
                        onOpenRange = { store.sourceRangeAsset = asset },
                        onQuickAddFull = {
                            store.addAssetRangeToTimeline(
                                asset = asset,
                                inSec = 0.0,
                                outSec = asset.durationSec,
                                asOverlay = store.pendingImportAsOverlay
                            )
                        },
                        onAddOverlay = {
                            store.addAssetRangeToTimeline(
                                asset = asset,
                                inSec = 0.0,
                                outSec = asset.durationSec,
                                asOverlay = true
                            )
                        },
                        onRename = {
                            renameTarget = asset
                            renameText = asset.name
                        },
                        onDelete = { store.removeBinAsset(asset.id) }
                    )
                }
            }
        }
    }

    renameTarget?.let { target ->
        AlertDialog(
            onDismissRequest = { renameTarget = null },
            title = { Text("Rename Media") },
            text = {
                OutlinedTextField(
                    value = renameText,
                    onValueChange = { renameText = it },
                    singleLine = true,
                    label = { Text("Asset name") }
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    store.renameBinAsset(target.id, renameText)
                    renameTarget = null
                }) { Text("Save") }
            },
            dismissButton = {
                TextButton(onClick = { renameTarget = null }) { Text("Cancel") }
            }
        )
    }
}

@Composable
private fun BinAssetCard(
    asset: ProjectMediaAsset,
    usageCount: Int,
    onOpenRange: () -> Unit,
    onQuickAddFull: () -> Unit,
    onAddOverlay: () -> Unit,
    onRename: () -> Unit,
    onDelete: () -> Unit
) {
    val palette = LocalClypraPalette.current
    val base = Color(asset.colorSeedHex)
    var thumb by remember(asset.id) { mutableStateOf<Bitmap?>(null) }
    var menuOpen by remember { mutableStateOf(false) }

    val badgeText = when {
        asset.isMissing -> "MISSING"
        usageCount > 0 -> "IN USE · ${usageCount}×"
        else -> "UNUSED"
    }
    val badgeBg = when {
        asset.isMissing -> palette.warning
        usageCount > 0 -> palette.success.copy(alpha = 0.88f)
        else -> Color.Black.copy(alpha = 0.56f)
    }
    val badgeFg = if (asset.isMissing) Color(0xFF0B0E12) else Color.White

    LaunchedEffect(asset.id) {
        if (!asset.id.startsWith("/")) return@LaunchedEffect
        thumb = withContext(Dispatchers.IO) {
            when (asset.kind) {
                MediaKind.IMAGE -> StudioThumbnailLoader.loadDownsampledLocalImage(asset.id, 320)
                MediaKind.VIDEO -> {
                    val res = ClypraEngine().extractThumbnailRgba(asset.id, 0.0, 120) ?: return@withContext null
                    val (w, h, rgba) = res
                    runCatching {
                        Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).apply {
                            copyPixelsFromBuffer(ByteBuffer.wrap(rgba))
                        }
                    }.getOrNull()
                }
                else -> null
            }
        }
    }

    val shape = RoundedCornerShape(12.dp)
    Column(
        modifier = Modifier
            .clip(shape)
            .background(palette.surfaceRaised)
            .border(
                width = if (asset.isMissing) 1.2.dp else 0.6.dp,
                color = if (asset.isMissing) palette.warning.copy(alpha = 0.6f) else Color.White.copy(alpha = 0.06f),
                shape = shape
            )
            .clickable(onClick = onOpenRange)
    ) {
        Box(modifier = Modifier.fillMaxWidth().height(98.dp)) {
            val bmp = thumb
            if (bmp != null) {
                Image(bmp.asImageBitmap(), contentDescription = asset.name, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
            } else {
                Box(
                    Modifier.fillMaxSize().background(
                        Brush.linearGradient(listOf(lerp(base, Color.White, 0.14f), lerp(base, Color.Black, 0.45f)))
                    ),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        painterResource(if (asset.kind == MediaKind.VIDEO) ClypraIcons.ClipsTab else if (asset.kind == MediaKind.IMAGE) ClypraIcons.Layers else ClypraIcons.AudioTab),
                        contentDescription = null,
                        tint = Color.White.copy(alpha = 0.55f),
                        modifier = Modifier.size(20.dp)
                    )
                }
            }

            Box(
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .padding(6.dp)
                    .clip(RoundedCornerShape(4.dp))
                    .background(badgeBg)
                    .padding(horizontal = 5.dp, vertical = 2.dp)
            ) {
                Text(badgeText, color = badgeFg, fontSize = 8.5.sp, fontWeight = FontWeight.Bold)
            }

            Box(
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .padding(6.dp)
                    .clip(RoundedCornerShape(4.dp))
                    .background(Color.Black.copy(alpha = 0.65f))
                    .padding(horizontal = 5.dp, vertical = 2.dp)
            ) {
                val secs = max(0, asset.durationSec.roundToInt())
                Text(String.format(Locale.US, "%02d:%02d", secs / 60, secs % 60), color = Color.White, fontSize = 9.sp, fontFamily = FontFamily.Monospace)
            }

            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(6.dp)
                    .size(24.dp)
                    .clip(CircleShape)
                    .background(Color.Black.copy(alpha = 0.68f))
                    .clickable(onClick = onQuickAddFull),
                contentAlignment = Alignment.Center
            ) {
                Icon(painterResource(ClypraIcons.LaunchPlus), contentDescription = "Quick add", tint = Color.White, modifier = Modifier.size(12.dp))
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 7.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                Text(asset.name, color = palette.textPrimary, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(
                    "${asset.kind.name.lowercase().replaceFirstChar { it.uppercase() }} · ${asset.aspectLabel}",
                    color = palette.textMuted,
                    fontSize = 9.5.sp,
                    maxLines = 1
                )
            }
            Box {
                Icon(
                    painterResource(ClypraIcons.More),
                    contentDescription = "Options",
                    tint = palette.textMuted,
                    modifier = Modifier.size(24.dp).clickable { menuOpen = true }.padding(4.dp)
                )
                DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                    DropdownMenuItem(text = { Text("Cut Range") }, onClick = { menuOpen = false; onOpenRange() })
                    DropdownMenuItem(text = { Text("Add Full Clip") }, onClick = { menuOpen = false; onQuickAddFull() })
                    if (asset.kind != MediaKind.AUDIO) {
                        DropdownMenuItem(text = { Text("Add as Overlay") }, onClick = { menuOpen = false; onAddOverlay() })
                    }
                    DropdownMenuItem(text = { Text("Rename") }, onClick = { menuOpen = false; onRename() })
                    DropdownMenuItem(text = { Text("Remove from Bin", color = palette.danger) }, onClick = { menuOpen = false; onDelete() })
                }
            }
        }
    }
}

internal fun decodeSampledBitmap(path: String, maxDim: Int): Bitmap? =
    StudioThumbnailLoader.loadDownsampledLocalImage(path, maxDim)
