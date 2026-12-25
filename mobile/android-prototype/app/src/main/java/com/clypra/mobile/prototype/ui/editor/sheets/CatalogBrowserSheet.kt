package com.clypra.mobile.prototype.ui.editor.sheets

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Devices
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Mic
import androidx.compose.material.icons.outlined.QrCodeScanner
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material.icons.outlined.WifiOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.prototype.model.DummyFixtures
import com.clypra.mobile.prototype.model.MediaAsset
import com.clypra.mobile.prototype.model.MediaKind
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.ExportStage
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.state.TransferStage
import com.clypra.mobile.prototype.theme.ClypraRadius
import com.clypra.mobile.prototype.theme.ClypraSpacing
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import kotlinx.coroutines.delay


import com.clypra.mobile.prototype.ui.ClypraIcons

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CatalogBrowserModalSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val kind = store.activeCatalogKind
    val result = remember(kind, store.scenario.isOnline) { store.fetchCatalog(kind) }
    var selectedCategory by remember(kind) { mutableStateOf("All") }
    val categories = remember(result.items) { listOf("All") + result.items.map { it.category }.distinct() }
    val filtered = result.items.filter { selectedCategory == "All" || it.category == selectedCategory }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = false)

    ModalBottomSheet(
        onDismissRequest = { store.activeSheet = EditorSheet.NONE },
        sheetState = sheetState,
        containerColor = palette.surfaceCard,
        modifier = Modifier
            .statusBarsPadding()
            .fillMaxHeight(0.96f)
    ) {
        Column(
            Modifier
                .fillMaxSize()
                .navigationBarsPadding()
                .padding(horizontal = ClypraSpacing.lg, vertical = ClypraSpacing.sm),
            verticalArrangement = Arrangement.spacedBy(ClypraSpacing.md)
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(kind.displayName, color = palette.textPrimary, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                Text(
                    if (result.isFromOfflineCache) "Offline Cache" else "Live Catalog",
                    color = if (result.isFromOfflineCache) palette.warning else palette.success,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }

            // Switch between all remote catalogs quickly
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.xs)
            ) {
                listOf(
                    com.clypra.mobile.prototype.model.CatalogKind.FILTER to "Filters",
                    com.clypra.mobile.prototype.model.CatalogKind.VIDEO_EFFECT to "FX",
                    com.clypra.mobile.prototype.model.CatalogKind.TRANSITION to "Trans",
                    com.clypra.mobile.prototype.model.CatalogKind.STICKER to "Stick",
                    com.clypra.mobile.prototype.model.CatalogKind.TEXT_TEMPLATE to "Tmpl"
                ).forEach { (k, lbl) ->
                    StyleChip(lbl, kind == k, Modifier.weight(1f)) { store.activeCatalogKind = k }
                }
            }

            if (result.isFromOfflineCache && result.message != null) {
                Surface(
                    color = palette.surfaceRaised,
                    shape = RoundedCornerShape(ClypraRadius.sm),
                    border = BorderStroke(1.dp, palette.warning)
                ) {
                    Row(Modifier.padding(ClypraSpacing.sm), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Outlined.WifiOff, contentDescription = null, tint = palette.warning, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(ClypraSpacing.xs))
                        Text(result.message, color = palette.textPrimary, fontSize = 12.sp)
                    }
                }
            }

            Row(horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.xs)) {
                categories.forEach { cat ->
                    StyleChip(cat, selectedCategory == cat, Modifier.weight(1f)) { selectedCategory = cat }
                }
            }

            LazyVerticalGrid(
                columns = GridCells.Fixed(2),
                modifier = Modifier.fillMaxWidth().weight(1f),
                horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.sm),
                verticalArrangement = Arrangement.spacedBy(ClypraSpacing.sm)
            ) {
                items(filtered, key = { it.id }) { item ->
                    val cached = store.catalogRepo.isCached(item.id)
                    Surface(
                        color = Color(item.colorSeedHex),
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(0.75.dp, Color.White.copy(alpha = 0.14f)),
                        modifier = Modifier
                            .height(84.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .clickable {
                                store.applyCatalogItem(item)
                                store.activeSheet = EditorSheet.NONE
                            }
                    ) {
                        Box(Modifier.padding(10.dp)) {
                            Box(
                                modifier = Modifier
                                    .align(Alignment.TopStart)
                                    .background(Color.Black.copy(alpha = 0.45f), RoundedCornerShape(4.dp))
                                    .padding(horizontal = 6.dp, vertical = 2.dp)
                            ) {
                                Text(
                                    if (item.isBuiltIn) "Built-in" else if (cached) "Cached · ${item.revisionId}" else "Cloud · ${item.revisionId}",
                                    color = Color.White.copy(alpha = 0.92f),
                                    fontSize = 9.5.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                            Text(
                                item.title,
                                color = Color.White,
                                fontWeight = FontWeight.Bold,
                                fontSize = 13.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.align(Alignment.BottomStart)
                            )
                        }
                    }
                }
            }
            Spacer(Modifier.height(ClypraSpacing.md))
        }
    }
}
