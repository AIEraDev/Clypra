package com.clypra.mobile.prototype.ui.editor

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.prototype.model.Project
import com.clypra.mobile.prototype.engine.ProxyManager
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import com.clypra.mobile.prototype.ui.ClypraIcons

@Composable
internal fun EditorTopBar(store: PrototypeStore, project: Project) {
    val palette = LocalClypraPalette.current
    val context = LocalContext.current
    ProxyManager.init(context)
    val glassBg = if (palette.isDark) Color.White.copy(alpha = 0.08f) else Color.Black.copy(alpha = 0.055f)

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(50.dp)
            .padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(
            modifier = Modifier
                .size(32.dp)
                .clip(CircleShape)
                .background(glassBg)
                .clickable {
                    when {
                        store.isRecordingVoiceOver -> store.showToast("Stop recording voiceover before leaving the editor")
                        store.exportStage == com.clypra.mobile.prototype.state.ExportStage.RUNNING -> store.showToast("Wait for export to finish or cancel it first")
                        else -> store.closeEditor()
                    }
                },
            contentAlignment = Alignment.Center
        ) {
            Icon(
                painter = painterResource(ClypraIcons.Close),
                contentDescription = "Close project",
                tint = palette.textPrimary,
                modifier = Modifier.size(15.dp)
            )
        }
        Spacer(Modifier.width(6.dp))
        Surface(
            color = palette.surfaceRaised,
            shape = RoundedCornerShape(999.dp),
            modifier = Modifier
                .clip(RoundedCornerShape(999.dp))
                .clickable { store.cycleProjectAspectRatio() }
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                Box(
                    Modifier
                        .size(5.dp)
                        .clip(CircleShape)
                        .background(Color(0xFF22C55E))
                )
                Text(
                    "${project.aspectRatio} · ${store.defaultFps}fps",
                    color = palette.textMuted,
                    fontSize = 10.sp,
                    fontWeight = FontWeight.Medium,
                    maxLines = 1,
                    softWrap = false
                )
            }
        }
        val proxyPct = ProxyManager.activeProgress.values.firstOrNull()
        val proxyReady = ProxyManager.revision >= 0 && ProxyManager.isProxyActiveForProject(project, store.proxyEditingEnabled)
        Spacer(Modifier.width(5.dp))
        Surface(
            color = if (store.proxyEditingEnabled) palette.accentPrimary.copy(alpha = 0.16f) else palette.surfaceRaised,
            shape = RoundedCornerShape(999.dp),
            modifier = Modifier
                .clip(RoundedCornerShape(999.dp))
                .clickable {
                    val next = !store.proxyEditingEnabled
                    store.proxyEditingEnabled = next
                    if (next) store.showToast("Proxy Editing ON — optimizing heavy clips")
                    else store.showToast("Proxy Editing OFF — full original decode")
                }
        ) {
            Text(
                text = when {
                    proxyPct != null && store.proxyEditingEnabled -> "PRX ${proxyPct}%"
                    proxyReady -> "PROXY"
                    store.proxyEditingEnabled -> "PRX ON"
                    else -> "ORIG"
                },
                color = if (store.proxyEditingEnabled) palette.accentPrimary else palette.textMuted,
                fontSize = 9.5.sp,
                fontWeight = FontWeight.Bold,
                maxLines = 1,
                softWrap = false,
                modifier = Modifier.padding(horizontal = 7.dp, vertical = 4.dp)
            )
        }
        Spacer(Modifier.weight(1f))
        Box(
            modifier = Modifier
                .size(32.dp)
                .clip(CircleShape)
                .background(glassBg)
                .clickable { store.activeSheet = EditorSheet.SEND_TO_DESKTOP },
            contentAlignment = Alignment.Center
        ) {
            Icon(
                painter = painterResource(ClypraIcons.LaunchPhoneTransfer),
                contentDescription = "Send to Desktop",
                tint = palette.textPrimary,
                modifier = Modifier.size(16.dp)
            )
        }
        Spacer(Modifier.width(5.dp))
        Box(
            modifier = Modifier
                .size(32.dp)
                .clip(RoundedCornerShape(9.dp))
                .background(palette.surfaceRaised)
                .clickable {
                    store.pendingImportAsOverlay = false
                    store.activeSheet = EditorSheet.MEDIA_PICKER
                },
            contentAlignment = Alignment.Center
        ) {
            Icon(
                painter = painterResource(ClypraIcons.LaunchPlus),
                contentDescription = "Import media",
                tint = palette.textPrimary,
                modifier = Modifier.size(16.dp)
            )
        }
        Spacer(Modifier.width(6.dp))
        Button(
            enabled = project.clips.isNotEmpty(),
            onClick = {
                store.exportStage = com.clypra.mobile.prototype.state.ExportStage.IDLE
                store.isExportPresented = true
            },
            shape = RoundedCornerShape(9.dp),
            elevation = ButtonDefaults.buttonElevation(0.dp, 0.dp),
            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 0.dp),
            modifier = Modifier.height(32.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = palette.accentPrimary,
                contentColor = palette.accentOnPrimary
            )
        ) {
            Icon(
                painter = painterResource(ClypraIcons.Export),
                contentDescription = null,
                modifier = Modifier.size(13.dp)
            )
            Spacer(Modifier.width(4.dp))
            Text(
                "Export",
                fontWeight = FontWeight.Bold,
                fontSize = 12.sp,
                maxLines = 1,
                softWrap = false
            )
        }
    }
}
