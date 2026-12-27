package com.clypra.mobile.prototype.ui.editor

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.prototype.model.Project
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import com.clypra.mobile.prototype.ui.ClypraIcons

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun TransportBar(
    store: PrototypeStore,
    project: Project,
    triggerHaptic: (HapticFeedbackType) -> Unit
) {
    val palette = LocalClypraPalette.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(46.dp)
            .padding(horizontal = 10.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(
            modifier = Modifier
                .size(36.dp)
                .clip(CircleShape)
                .clickable { store.isFullscreen = !store.isFullscreen },
            contentAlignment = Alignment.Center
        ) {
            Icon(
                painter = painterResource(if (store.isFullscreen) ClypraIcons.ExitFullscreen else ClypraIcons.Fullscreen),
                contentDescription = "Fullscreen preview",
                tint = palette.textPrimary,
                modifier = Modifier.size(18.dp)
            )
        }
        Spacer(Modifier.width(6.dp))
        Text(
            text = "${store.formatTimecode(store.playheadSec)} / ${store.formatTimecode(project.totalDurationSec)}",
            color = palette.textMuted,
            style = TextStyle(
                fontFamily = FontFamily.Monospace,
                fontSize = 11.sp,
                fontWeight = FontWeight.Medium,
                fontFeatureSettings = "tnum"
            )
        )
        Spacer(Modifier.weight(1f))
        Box(
            modifier = Modifier
                .size(36.dp)
                .clip(CircleShape)
                .background(if (project.clips.isEmpty()) palette.surfaceRaised.copy(alpha = 0.5f) else palette.surfaceRaised)
                .clickable(enabled = project.clips.isNotEmpty()) {
                    if (!store.isPlaying && store.playheadSec >= project.totalDurationSec - 0.05) {
                        store.playheadSec = 0.0
                    }
                    store.isPlaying = !store.isPlaying
                    triggerHaptic(HapticFeedbackType.TextHandleMove)
                },
            contentAlignment = Alignment.Center
        ) {
            Icon(
                painter = painterResource(if (store.isPlaying) ClypraIcons.Pause else ClypraIcons.Play),
                contentDescription = if (store.isPlaying) "Pause preview" else "Play preview",
                tint = if (project.clips.isEmpty()) palette.textMuted else palette.textPrimary,
                modifier = Modifier.size(17.dp)
            )
        }
        Spacer(Modifier.weight(1f))
        Row(horizontalArrangement = Arrangement.spacedBy(2.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier = Modifier
                    .size(36.dp)
                    .clip(CircleShape)
                    .combinedClickable(
                        enabled = store.canUndo || store.history.isNotEmpty(),
                        onClick = { if (store.canUndo) { store.undo(); triggerHaptic(HapticFeedbackType.TextHandleMove) } },
                        onLongClick = { store.activeSheet = EditorSheet.HISTORY }
                    ),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    painter = painterResource(ClypraIcons.ToolbarUndo),
                    contentDescription = "Undo (long-press for history)",
                    tint = if (store.canUndo) palette.textPrimary else palette.textMuted.copy(alpha = 0.55f),
                    modifier = Modifier.size(18.dp)
                )
            }
            Box(
                modifier = Modifier
                    .size(36.dp)
                    .clip(CircleShape)
                    .combinedClickable(
                        enabled = store.canRedo || store.history.isNotEmpty(),
                        onClick = { if (store.canRedo) { store.redo(); triggerHaptic(HapticFeedbackType.TextHandleMove) } },
                        onLongClick = { store.activeSheet = EditorSheet.HISTORY }
                    ),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    painter = painterResource(ClypraIcons.ToolbarRedo),
                    contentDescription = "Redo (long-press for history)",
                    tint = if (store.canRedo) palette.textPrimary else palette.textMuted.copy(alpha = 0.55f),
                    modifier = Modifier.size(18.dp)
                )
            }
        }
    }
}
