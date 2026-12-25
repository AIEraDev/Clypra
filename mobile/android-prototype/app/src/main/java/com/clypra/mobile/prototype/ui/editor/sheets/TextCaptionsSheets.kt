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
fun TextTemplatesSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    var text by remember { mutableStateOf("") }
    var style by remember { mutableStateOf("Bold Title") }
    val styles = listOf("Plain", "Bold Title", "Lower Third", "Neon Glow", "Outline", "Caption Box")

    ModalBottomSheet(onDismissRequest = { store.activeSheet = EditorSheet.NONE }, containerColor = palette.surfaceCard) {
        Column(Modifier.padding(ClypraSpacing.lg), verticalArrangement = Arrangement.spacedBy(ClypraSpacing.md)) {
            Text("Add Text & Templates", color = palette.textPrimary, fontWeight = FontWeight.Bold)
            OutlinedTextField(
                value = text,
                onValueChange = { text = it },
                placeholder = { Text("Enter title or lower-third text") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.xs)) {
                styles.take(3).forEach { s ->
                    StyleChip(s, style == s, Modifier.weight(1f)) { style = s }
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.xs)) {
                styles.drop(3).forEach { s ->
                    StyleChip(s, style == s, Modifier.weight(1f)) { style = s }
                }
            }
            Button(
                enabled = text.trim().isNotEmpty(),
                onClick = { store.addTextOrCaption(text, style, isCaption = false) },
                modifier = Modifier.fillMaxWidth().height(48.dp),
                colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
            ) { Text("Add to Timeline") }
            Spacer(Modifier.height(ClypraSpacing.md))
        }
    }
}

@Composable
internal fun StyleChip(label: String, selected: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val palette = LocalClypraPalette.current
    Surface(
        color = if (selected) palette.accentPrimary.copy(alpha = 0.18f) else palette.surfaceRaised,
        shape = RoundedCornerShape(ClypraRadius.sm),
        border = BorderStroke(1.dp, if (selected) palette.accentPrimary else palette.borderDefault),
        modifier = modifier.height(44.dp).clip(RoundedCornerShape(ClypraRadius.sm)).clickable(onClick = onClick)
    ) {
        Box(contentAlignment = Alignment.Center) {
            Text(label, color = if (selected) palette.accentPrimary else palette.textPrimary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CaptionsSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    var manualCaption by remember { mutableStateOf("") }

    ModalBottomSheet(onDismissRequest = { store.activeSheet = EditorSheet.NONE }, containerColor = palette.surfaceCard) {
        Column(Modifier.padding(ClypraSpacing.lg), verticalArrangement = Arrangement.spacedBy(ClypraSpacing.md)) {
            Text("Captions", color = palette.textPrimary, fontWeight = FontWeight.Bold)
            if (!store.scenario.isOnline) {
                Surface(color = palette.surfaceRaised, shape = RoundedCornerShape(ClypraRadius.sm), border = BorderStroke(1.dp, palette.warning)) {
                    Row(Modifier.padding(ClypraSpacing.md), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Outlined.WifiOff, contentDescription = null, tint = palette.warning)
                        Spacer(Modifier.width(ClypraSpacing.sm))
                        Text("Offline — Auto Captions unavailable. Add manual captions below.", color = palette.textPrimary, fontSize = 12.sp)
                    }
                }
            } else {
                Button(
                    onClick = {
                        store.addTextOrCaption("Auto-transcribed subtitle line", "Caption Box", isCaption = true)
                    },
                    modifier = Modifier.fillMaxWidth().height(48.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
                ) { Text("Generate Auto Captions") }
            }
            OutlinedTextField(
                value = manualCaption,
                onValueChange = { manualCaption = it },
                placeholder = { Text("Or type manual subtitle…") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            OutlinedButton(
                enabled = manualCaption.trim().isNotEmpty(),
                onClick = { store.addTextOrCaption(manualCaption, "Caption Box", isCaption = true) },
                modifier = Modifier.fillMaxWidth().height(48.dp)
            ) { Text("Add Manual Caption") }
            Spacer(Modifier.height(ClypraSpacing.md))
        }
    }
}
