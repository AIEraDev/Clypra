package com.clypra.mobile.prototype.ui.editor.sheets

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.FormatAlignLeft
import androidx.compose.material.icons.automirrored.rounded.FormatAlignRight
import androidx.compose.material.icons.rounded.FormatAlignCenter
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.prototype.model.CatalogItem
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.model.RemoteCatalogClient
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.ClypraRadius
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import com.clypra.mobile.prototype.ui.ClypraIcons
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private enum class TextStudioTab(val label: String) {
    TEXT("Text"), EFFECTS("Effects"), TEMPLATES("Templates")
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

private object TextThumbCache {
    private val cache = object : LruCache<String, Bitmap>(16 * 1024) {
        override fun sizeOf(key: String, value: Bitmap): Int = (value.byteCount / 1024).coerceAtLeast(1)
    }

    fun get(url: String): Bitmap? = cache.get(url)

    suspend fun load(url: String): Bitmap? {
        cache.get(url)?.let { return it }
        return withContext(Dispatchers.IO) {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(url).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 6000
                    readTimeout = 6000
                    setRequestProperty("User-Agent", "ClypraMobile/0.1 (Android)")
                }
                if (conn.responseCode in 200..299) {
                    conn.inputStream.use { BitmapFactory.decodeStream(it)?.also { bmp -> cache.put(url, bmp) } }
                } else null
            } catch (_: Throwable) {
                null
            } finally {
                conn?.disconnect()
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TextTemplatesSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val glassBg = if (isDark) Color.White.copy(alpha = 0.09f) else Color.Black.copy(alpha = 0.055f)
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = false)
    val editingClip = store.selectedClip?.takeIf { it.kind == ClipKind.TEXT }

    var tab by remember { mutableStateOf(TextStudioTab.TEXT) }
    var text by remember { mutableStateOf(editingClip?.textContent.orEmpty()) }
    var subtitle by remember { mutableStateOf(editingClip?.textSubtitle.orEmpty()) }
    var colorHex by remember { mutableLongStateOf(editingClip?.textColorHex ?: 0xFFFFFFFF) }
    var bgEnabled by remember { mutableStateOf(editingClip?.textBgEnabled ?: false) }
    var fontSize by remember { mutableFloatStateOf(editingClip?.textFontSize ?: 22f) }
    var align by remember { mutableStateOf(editingClip?.textAlign ?: "center") }
    var effectStyle by remember { mutableStateOf(editingClip?.textEffectStyle ?: "none") }
    var selectedEffectItem by remember { mutableStateOf<CatalogItem?>(null) }
    var selectedTemplateItem by remember { mutableStateOf<CatalogItem?>(null) }

    var fxCategory by remember { mutableStateOf("neon") }
    var tplCategory by remember { mutableStateOf("lower-third") }
    var fxItems by remember { mutableStateOf<List<CatalogItem>>(emptyList()) }
    var tplItems by remember { mutableStateOf<List<CatalogItem>>(emptyList()) }
    var isLoadingApi by remember { mutableStateOf(false) }

    val swatches = listOf(0xFFFFFFFF, 0xFF7CC4E8, 0xFFFBBF24, 0xFFF43F5E, 0xFF34D399, 0xFFC084FC, 0xFF0B0E12)
    val quickFx = listOf("none" to "Clean", "neon" to "Neon", "gold" to "Gold", "outline" to "Outline", "retro" to "Retro", "glitch" to "Glitch", "cinema" to "Cinema")

    LaunchedEffect(tab, fxCategory, tplCategory, store.scenario.isOnline) {
        if (tab == TextStudioTab.EFFECTS) {
            val cached = RemoteCatalogClient.loadTextCache(isTemplate = false, category = fxCategory)
            if (cached.isNotEmpty()) fxItems = cached
            if (!store.scenario.isOnline) return@LaunchedEffect
            isLoadingApi = fxItems.isEmpty()
            val live = withContext(Dispatchers.IO) { RemoteCatalogClient.fetchTextCatalogBlocking(false, fxCategory) }
            if (!live.isNullOrEmpty()) fxItems = live
            isLoadingApi = false
        } else if (tab == TextStudioTab.TEMPLATES) {
            val cached = RemoteCatalogClient.loadTextCache(isTemplate = true, category = tplCategory)
            if (cached.isNotEmpty()) tplItems = cached
            if (!store.scenario.isOnline) return@LaunchedEffect
            isLoadingApi = tplItems.isEmpty()
            val live = withContext(Dispatchers.IO) { RemoteCatalogClient.fetchTextCatalogBlocking(true, tplCategory) }
            if (!live.isNullOrEmpty()) tplItems = live
            isLoadingApi = false
        }
    }

    ModalBottomSheet(
        onDismissRequest = { store.activeSheet = EditorSheet.NONE },
        sheetState = sheetState,
        containerColor = if (isDark) palette.surfaceCard else Color.White,
        shape = RoundedCornerShape(topStart = ClypraRadius.sheet, topEnd = ClypraRadius.sheet),
        dragHandle = { SheetDragHandlePill() }
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 16.dp)
                .padding(bottom = 12.dp),
            verticalArrangement = Arrangement.spacedBy(11.dp)
        ) {
            // Header
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    if (editingClip != null) "Edit Text" else "Text Studio",
                    color = palette.textPrimary,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.weight(1f)
                )
                Box(
                    modifier = Modifier
                        .size(32.dp)
                        .clip(CircleShape)
                        .background(glassBg)
                        .clickable { store.activeSheet = EditorSheet.NONE },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(painterResource(ClypraIcons.Close), contentDescription = "Close", tint = palette.textPrimary, modifier = Modifier.size(15.dp))
                }
            }

            // Segmented Tabs: Text | Effects | Templates
            Surface(
                color = if (isDark) palette.surfaceRaised else Color(0xFFF1F5F9),
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier.fillMaxWidth().height(36.dp)
            ) {
                Row(Modifier.fillMaxSize().padding(3.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                    TextStudioTab.entries.forEach { t ->
                        val active = tab == t
                        Surface(
                            color = if (active) palette.textPrimary else Color.Transparent,
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier
                                .weight(1f)
                                .fillMaxHeight()
                                .clip(RoundedCornerShape(8.dp))
                                .clickable { tab = t }
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Text(
                                    t.label,
                                    color = if (active) palette.bgCanvas else palette.textMuted,
                                    fontSize = 12.5.sp,
                                    fontWeight = if (active) FontWeight.Bold else FontWeight.Medium
                                )
                            }
                        }
                    }
                }
            }

            // Always-visible Live Preview Stage across Text | Effects | Templates
            LiveTextPreviewStage(
                text = text,
                subtitle = subtitle,
                colorHex = colorHex,
                bgEnabled = bgEnabled,
                fontSize = fontSize,
                align = align,
                effectStyle = effectStyle,
                isTemplate = selectedTemplateItem != null,
                stageLabel = when (tab) {
                    TextStudioTab.EFFECTS -> "EFFECT PREVIEW"
                    TextStudioTab.TEMPLATES -> "TEMPLATE PREVIEW"
                    TextStudioTab.TEXT -> "LIVE PREVIEW"
                },
                remoteItem = when (tab) {
                    TextStudioTab.EFFECTS -> selectedEffectItem
                    TextStudioTab.TEMPLATES -> selectedTemplateItem
                    TextStudioTab.TEXT -> null
                },
                showTemplateTextBeside = (tab == TextStudioTab.TEMPLATES),
                badgeLabel = (if (tab == TextStudioTab.TEMPLATES) selectedTemplateItem?.title else null)
                    ?: (if (tab == TextStudioTab.EFFECTS) selectedEffectItem?.title else null)
                    ?: selectedTemplateItem?.title
                    ?: selectedEffectItem?.title
                    ?: (quickFx.firstOrNull { it.first == effectStyle.lowercase() }?.second ?: "Clean")
            )

            when (tab) {
                TextStudioTab.TEXT -> {
                    // Text input
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(40.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(palette.surfaceRaised)
                            .padding(horizontal = 12.dp),
                        contentAlignment = Alignment.CenterStart
                    ) {
                        if (text.isEmpty()) Text("Type title or label…", color = palette.textMuted, fontSize = 13.5.sp)
                        BasicTextField(
                            value = text,
                            onValueChange = { text = it },
                            singleLine = true,
                            textStyle = TextStyle(color = palette.textPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold),
                            cursorBrush = SolidColor(palette.accentPrimary),
                            modifier = Modifier.fillMaxWidth()
                        )
                    }

                    if (selectedTemplateItem != null || subtitle.isNotEmpty()) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(36.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .background(palette.surfaceRaised)
                                .padding(horizontal = 12.dp),
                            contentAlignment = Alignment.CenterStart
                        ) {
                            if (subtitle.isEmpty()) Text("Subtitle (for lower third / card)", color = palette.textMuted, fontSize = 12.5.sp)
                            BasicTextField(
                                value = subtitle,
                                onValueChange = { subtitle = it },
                                singleLine = true,
                                textStyle = TextStyle(color = palette.textPrimary, fontSize = 13.sp),
                                cursorBrush = SolidColor(palette.accentPrimary),
                                modifier = Modifier.fillMaxWidth()
                            )
                        }
                    }

                    // Color swatches + Pill BG toggle
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Row(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                            swatches.forEach { hex ->
                                val active = colorHex == hex
                                Box(
                                    modifier = Modifier
                                        .size(24.dp)
                                        .scale(if (active) 1.1f else 1f)
                                        .clip(CircleShape)
                                        .background(Color(hex))
                                        .border(if (active) 2.5.dp else 1.dp, if (active) palette.accentPrimary else Color.White.copy(alpha = 0.28f), CircleShape)
                                        .clickable { colorHex = hex }
                                )
                            }
                        }
                        Spacer(Modifier.weight(1f))
                        Box(
                            modifier = Modifier
                                .height(28.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(if (bgEnabled) palette.accentPrimary else palette.surfaceRaised)
                                .clickable { bgEnabled = !bgEnabled }
                                .padding(horizontal = 10.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Text("Pill BG", color = if (bgEnabled) palette.accentOnPrimary else palette.textPrimary, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }

                    // Size slider + align
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Size", color = palette.textMuted, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                        Slider(
                            value = fontSize,
                            onValueChange = { fontSize = it },
                            valueRange = 14f..40f,
                            colors = SliderDefaults.colors(thumbColor = palette.accentPrimary, activeTrackColor = palette.accentPrimary),
                            modifier = Modifier.weight(1f).height(26.dp)
                        )
                        Text("${fontSize.toInt()}pt", color = palette.textMuted, fontSize = 11.sp, modifier = Modifier.width(34.dp))
                        Row(
                            modifier = Modifier.clip(RoundedCornerShape(8.dp)).background(palette.surfaceRaised).padding(2.dp),
                            horizontalArrangement = Arrangement.spacedBy(2.dp)
                        ) {
                            listOf("left" to Icons.AutoMirrored.Rounded.FormatAlignLeft, "center" to Icons.Rounded.FormatAlignCenter, "right" to Icons.AutoMirrored.Rounded.FormatAlignRight).forEach { (id, icon) ->
                                val on = align == id
                                Box(
                                    modifier = Modifier
                                        .size(26.dp)
                                        .clip(RoundedCornerShape(6.dp))
                                        .background(if (on) palette.accentPrimary.copy(alpha = 0.16f) else Color.Transparent)
                                        .clickable { align = id },
                                    contentAlignment = Alignment.Center
                                ) {
                                    Icon(icon, contentDescription = id, tint = if (on) palette.accentPrimary else palette.textMuted, modifier = Modifier.size(14.dp))
                                }
                            }
                        }
                    }

                    // Quick style presets
                    Row(
                        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(7.dp)
                    ) {
                        quickFx.forEach { (id, lbl) ->
                            val active = effectStyle == id && selectedTemplateItem == null
                            Surface(
                                color = if (active) palette.accentPrimary else palette.surfaceRaised,
                                shape = RoundedCornerShape(999.dp),
                                modifier = Modifier
                                    .height(30.dp)
                                    .clip(RoundedCornerShape(999.dp))
                                    .clickable {
                                        selectedTemplateItem = null
                                        effectStyle = id
                                    }
                            ) {
                                Box(Modifier.padding(horizontal = 12.dp), contentAlignment = Alignment.Center) {
                                    Text(lbl, color = if (active) palette.accentOnPrimary else palette.textPrimary, fontSize = 11.5.sp, fontWeight = if (active) FontWeight.Bold else FontWeight.Medium)
                                }
                            }
                        }
                    }
                }

                TextStudioTab.EFFECTS -> {
                    TextApiStatusRow(store.scenario.isOnline, "Live Studio Effects", isLoadingApi)
                    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        RemoteCatalogClient.textEffectCategories.forEach { (id, lbl) ->
                            val active = fxCategory == id
                            Surface(
                                color = if (active) palette.accentPrimary.copy(alpha = 0.16f) else palette.surfaceRaised,
                                shape = RoundedCornerShape(999.dp),
                                modifier = Modifier.height(28.dp).clip(RoundedCornerShape(999.dp)).clickable { fxCategory = id }
                            ) {
                                Box(Modifier.padding(horizontal = 11.dp), contentAlignment = Alignment.Center) {
                                    Text(lbl, color = if (active) palette.accentPrimary else palette.textMuted, fontSize = 11.5.sp, fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium)
                                }
                            }
                        }
                    }
                    LazyVerticalGrid(
                        columns = GridCells.Fixed(3),
                        modifier = Modifier.fillMaxWidth().height(156.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        items(fxItems, key = { it.id }) { item ->
                            val on = selectedEffectItem?.id == item.id
                            RemoteTextCard(item = item, heightDp = 58, selected = on, isTemplate = false) {
                                selectedEffectItem = item
                                selectedTemplateItem = null
                                effectStyle = mapCategoryToLocalEffect(fxCategory)
                                if (text.isBlank()) text = item.title
                            }
                        }
                    }
                }

                TextStudioTab.TEMPLATES -> {
                    TextApiStatusRow(store.scenario.isOnline, "Live Studio Templates", isLoadingApi)
                    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        RemoteCatalogClient.textTemplateCategories.forEach { (id, lbl) ->
                            val active = tplCategory == id
                            Surface(
                                color = if (active) palette.accentPrimary.copy(alpha = 0.16f) else palette.surfaceRaised,
                                shape = RoundedCornerShape(999.dp),
                                modifier = Modifier.height(28.dp).clip(RoundedCornerShape(999.dp)).clickable { tplCategory = id }
                            ) {
                                Box(Modifier.padding(horizontal = 11.dp), contentAlignment = Alignment.Center) {
                                    Text(lbl, color = if (active) palette.accentPrimary else palette.textMuted, fontSize = 11.5.sp, fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium)
                                }
                            }
                        }
                    }
                    LazyVerticalGrid(
                        columns = GridCells.Fixed(2),
                        modifier = Modifier.fillMaxWidth().height(156.dp),
                        horizontalArrangement = Arrangement.spacedBy(9.dp),
                        verticalArrangement = Arrangement.spacedBy(9.dp)
                    ) {
                        items(tplItems, key = { it.id }) { item ->
                            val on = selectedTemplateItem?.id == item.id
                            RemoteTextCard(item = item, heightDp = 76, selected = on, isTemplate = true) {
                                selectedTemplateItem = item
                                selectedEffectItem = null
                                effectStyle = "none"
                                if (text.isBlank()) text = item.title
                                if (subtitle.isBlank()) subtitle = item.category
                            }
                        }
                    }
                }
            }

            // Footer
            Box(Modifier.fillMaxWidth().height(0.75.dp).background(palette.textMuted.opacity(0.14f)))
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "Reset",
                    color = palette.textMuted,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.clickable {
                        effectStyle = "none"
                        colorHex = 0xFFFFFFFF
                        bgEnabled = false
                        fontSize = 22f
                        align = "center"
                        selectedEffectItem = null
                        selectedTemplateItem = null
                    }.padding(horizontal = 10.dp, vertical = 8.dp)
                )
                Spacer(Modifier.weight(1f))
                Button(
                    shape = RoundedCornerShape(10.dp),
                    elevation = ButtonDefaults.buttonElevation(0.dp, 0.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary),
                    modifier = Modifier.height(40.dp),
                    onClick = {
                        val finalText = text.trim().ifEmpty { selectedTemplateItem?.title ?: "Your Title" }
                        val styleLbl = selectedTemplateItem?.title ?: selectedEffectItem?.title
                            ?: if (effectStyle == "none") "Plain" else effectStyle.replaceFirstChar { it.uppercase() }
                        store.upsertStyledTextClip(
                            editingClipId = editingClip?.id,
                            text = finalText,
                            subtitle = if (selectedTemplateItem != null) subtitle else "",
                            styleLabel = styleLbl,
                            colorHex = colorHex,
                            bgEnabled = bgEnabled,
                            fontSize = fontSize,
                            align = align,
                            effectStyle = effectStyle,
                            templateId = selectedTemplateItem?.id,
                            revisionId = selectedTemplateItem?.revisionId ?: selectedEffectItem?.revisionId,
                            contentHash = selectedTemplateItem?.contentHash ?: selectedEffectItem?.contentHash
                        )
                    }
                ) {
                    Text(
                        if (editingClip != null) "Save Changes" else if (selectedTemplateItem != null) "Add Template" else "Add to Timeline",
                        fontSize = 13.5.sp,
                        fontWeight = FontWeight.Bold
                    )
                }
            }
        }
    }
}

private fun Color.opacity(alpha: Float): Color = this.copy(alpha = alpha)

@Composable
private fun LiveTextPreviewStage(
    text: String,
    subtitle: String,
    colorHex: Long,
    bgEnabled: Boolean,
    fontSize: Float,
    align: String,
    effectStyle: String,
    isTemplate: Boolean,
    stageLabel: String,
    remoteItem: CatalogItem?,
    showTemplateTextBeside: Boolean,
    badgeLabel: String
) {
    val palette = LocalClypraPalette.current
    val styleId = effectStyle.lowercase()
    val isPlaceholder = text.isBlank()
    val displayText = if (isPlaceholder) "Your Title" else text
    val fgColor = if (styleId == "gold") Color(0xFFFCD34D) else Color(colorHex).copy(alpha = if (isPlaceholder) 0.55f else 1f)
    val fontSp = (fontSize * 0.8f).coerceIn(12f, 32f).sp
    val trackingSp = if (styleId == "cinema") 2.4.sp else 0.sp
    val textAlign = when (align) {
        "left" -> TextAlign.Start
        "right" -> TextAlign.End
        else -> TextAlign.Center
    }
    val horizAlign = when (align) {
        "left" -> Alignment.Start
        "right" -> Alignment.End
        else -> Alignment.CenterHorizontally
    }
    val boxAlign = when (align) {
        "left" -> Alignment.CenterStart
        "right" -> Alignment.CenterEnd
        else -> Alignment.Center
    }
    val useLightBackdrop = (colorHex == 0xFF0B0E12L && !bgEnabled && !isTemplate && styleId != "gold" && remoteItem == null)
    var remoteBmp by remember(remoteItem?.thumbnailUrl) { mutableStateOf(remoteItem?.thumbnailUrl?.let { TextThumbCache.get(it) }) }
    LaunchedEffect(remoteItem?.thumbnailUrl) {
        val url = remoteItem?.thumbnailUrl ?: return@LaunchedEffect
        if (remoteBmp == null) remoteBmp = TextThumbCache.load(url)
    }
    val shadow = when (styleId) {
        "neon" -> Shadow(color = Color(0xFF7CC4E8), offset = Offset.Zero, blurRadius = 14f)
        "gold" -> Shadow(color = Color(0xFFF59E0B).copy(alpha = 0.75f), offset = Offset(0f, 3f), blurRadius = 8f)
        "retro" -> Shadow(color = Color(0xFFE11D48), offset = Offset(3f, 3f), blurRadius = 0f)
        "outline" -> Shadow(color = Color.Black, offset = Offset(1.5f, 1.5f), blurRadius = 2f)
        else -> Shadow(color = Color.Black.copy(alpha = if (useLightBackdrop) 0.16f else 0.55f), offset = Offset(0f, 2f), blurRadius = 4f)
    }

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(84.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(
                Brush.linearGradient(
                    if (useLightBackdrop) listOf(Color(0xFFCBD5E1), Color(0xFF94A3B8))
                    else listOf(Color(0xFF0B1220), Color(0xFF162234))
                )
            )
            .border(0.75.dp, Color.White.copy(alpha = 0.1f), RoundedCornerShape(12.dp))
    ) {
        // Subtle guide crosshair
        Box(
            Modifier
                .fillMaxWidth()
                .height(0.75.dp)
                .align(Alignment.Center)
                .background((if (useLightBackdrop) Color.Black else Color.White).copy(alpha = 0.06f))
        )
        Box(
            Modifier
                .fillMaxHeight()
                .width(0.75.dp)
                .align(Alignment.Center)
                .background((if (useLightBackdrop) Color.Black else Color.White).copy(alpha = 0.06f))
        )

        // Corner badges
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .align(Alignment.TopCenter)
                .padding(horizontal = 10.dp, vertical = 7.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                stageLabel,
                color = (if (useLightBackdrop) Color.Black else Color.White).copy(alpha = 0.55f),
                fontSize = 8.5.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 0.6.sp
            )
            Spacer(Modifier.weight(1f))
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background((if (useLightBackdrop) Color.Black else palette.accentPrimary).copy(alpha = 0.14f))
                    .padding(horizontal = 7.dp, vertical = 2.dp)
            ) {
                Text(
                    badgeLabel,
                    color = if (useLightBackdrop) Color.Black.copy(alpha = 0.8f) else palette.accentPrimary,
                    fontSize = 9.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }

        val remoteUrl = remoteItem?.thumbnailUrl
        if (remoteItem != null && !remoteUrl.isNullOrBlank()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .align(Alignment.Center)
                    .padding(start = 12.dp, end = 12.dp, top = 16.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Box(modifier = Modifier.weight(1f).height(52.dp), contentAlignment = Alignment.Center) {
                    val bmp = remoteBmp
                    if (bmp != null) {
                        Image(
                            bitmap = bmp.asImageBitmap(),
                            contentDescription = remoteItem.title,
                            contentScale = ContentScale.Fit,
                            modifier = Modifier.height(50.dp).clip(RoundedCornerShape(6.dp))
                        )
                    } else {
                        CircularProgressIndicator(strokeWidth = 2.dp, color = palette.accentPrimary, modifier = Modifier.size(18.dp))
                    }
                }
                if (showTemplateTextBeside && (subtitle.isNotBlank() || text.isNotBlank())) {
                    Column(
                        modifier = Modifier
                            .widthIn(max = 124.dp)
                            .clip(RoundedCornerShape(6.dp))
                            .background(Color.Black.copy(alpha = 0.45f))
                            .padding(horizontal = 8.dp, vertical = 5.dp)
                    ) {
                        Text(displayText, color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        if (subtitle.isNotBlank()) {
                            Text(subtitle, color = Color.White.copy(alpha = 0.72f), fontSize = 10.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
        } else {
            // Styled preview content
            val textBlock: @Composable () -> Unit = {
                Column(horizontalAlignment = horizAlign) {
                    if (styleId == "glitch") {
                        Box {
                            Text(
                                displayText,
                                color = Color(0xFF22D3EE).copy(alpha = 0.85f),
                                fontWeight = FontWeight.ExtraBold,
                                fontSize = fontSp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                textAlign = textAlign,
                                modifier = Modifier.offset(x = (-2).dp, y = (-0.5).dp)
                            )
                            Text(
                                displayText,
                                color = Color(0xFFF43F5E).copy(alpha = 0.85f),
                                fontWeight = FontWeight.ExtraBold,
                                fontSize = fontSp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                textAlign = textAlign,
                                modifier = Modifier.offset(x = 2.dp, y = 0.5.dp)
                            )
                            Text(
                                displayText,
                                color = fgColor,
                                fontWeight = FontWeight.ExtraBold,
                                fontSize = fontSp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                textAlign = textAlign
                            )
                        }
                    } else {
                        Text(
                            displayText,
                            color = fgColor,
                            fontWeight = if (styleId == "outline") FontWeight.ExtraBold else FontWeight.Bold,
                            fontSize = fontSp,
                            letterSpacing = trackingSp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            textAlign = textAlign,
                            style = TextStyle(shadow = shadow)
                        )
                    }
                    if (subtitle.isNotBlank()) {
                        Text(
                            subtitle,
                            color = if (useLightBackdrop) Color.Black.copy(alpha = 0.68f) else Color.White.copy(alpha = 0.8f),
                            fontSize = 10.5.sp,
                            fontWeight = FontWeight.Medium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            textAlign = textAlign
                        )
                    }
                }
            }

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .align(boxAlign)
                    .padding(start = 14.dp, end = 14.dp, top = 14.dp),
                contentAlignment = boxAlign
            ) {
                if (isTemplate) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .widthIn(max = 280.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(Color.Black.copy(alpha = 0.72f))
                            .border(0.75.dp, Color.White.copy(alpha = 0.16f), RoundedCornerShape(8.dp))
                            .padding(horizontal = 10.dp, vertical = 6.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .width(3.5.dp)
                                .height(if (subtitle.isNotBlank()) 32.dp else 20.dp)
                                .clip(RoundedCornerShape(2.dp))
                                .background(if (styleId == "gold") Color(0xFFFBBF24) else palette.accentPrimary)
                        )
                        Spacer(Modifier.width(8.dp))
                        textBlock()
                    }
                } else if (bgEnabled) {
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(7.dp))
                            .background(Color.Black.copy(alpha = 0.68f))
                            .padding(horizontal = 10.dp, vertical = 5.dp)
                    ) { textBlock() }
                } else {
                    textBlock()
                }
            }
        }
    }
}

@Composable
private fun TextApiStatusRow(isOnline: Boolean, label: String, isLoading: Boolean) {
    val palette = LocalClypraPalette.current
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(6.dp).clip(CircleShape).background(if (isOnline) palette.success else palette.warning))
        Spacer(Modifier.width(5.dp))
        Text(
            if (isOnline) label else "Offline Cache",
            color = if (isOnline) palette.success else palette.warning,
            fontSize = 11.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.weight(1f)
        )
        if (isLoading) CircularProgressIndicator(color = palette.accentPrimary, strokeWidth = 2.dp, modifier = Modifier.size(14.dp))
    }
}

@Composable
private fun RemoteTextCard(
    item: CatalogItem,
    heightDp: Int,
    selected: Boolean,
    isTemplate: Boolean,
    onClick: () -> Unit
) {
    val palette = LocalClypraPalette.current
    var bmp by remember(item.thumbnailUrl) { mutableStateOf(item.thumbnailUrl?.let { TextThumbCache.get(it) }) }
    LaunchedEffect(item.thumbnailUrl) {
        val url = item.thumbnailUrl ?: return@LaunchedEffect
        if (bmp == null) bmp = TextThumbCache.load(url)
    }

    Column(
        modifier = Modifier.clickable(onClick = onClick),
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        val shape = RoundedCornerShape(10.dp)
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(heightDp.dp)
                .clip(shape)
                .background(Color(item.colorSeedHex).copy(alpha = if (isTemplate) 0.55f else 0.45f))
                .border(if (selected) 2.2.dp else 0.75.dp, if (selected) palette.accentPrimary else Color.White.copy(alpha = 0.1f), shape),
            contentAlignment = Alignment.Center
        ) {
            val loaded = bmp
            if (loaded != null) {
                Image(loaded.asImageBitmap(), contentDescription = item.title, contentScale = ContentScale.Fit, modifier = Modifier.fillMaxSize().padding(4.dp))
            } else if (isTemplate) {
                Icon(painterResource(ClypraIcons.LaunchTemplates), contentDescription = null, tint = Color.White.copy(alpha = 0.75f), modifier = Modifier.size(18.dp))
            } else {
                Text("Aa", color = Color.White.copy(alpha = 0.85f), fontSize = 16.sp, fontWeight = FontWeight.Bold)
            }
        }
        Text(
            item.title,
            color = if (selected) palette.accentPrimary else palette.textPrimary,
            fontSize = if (isTemplate) 10.5.sp else 9.5.sp,
            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

private fun mapCategoryToLocalEffect(cat: String): String = when (cat) {
    "neon" -> "neon"
    "glitch" -> "glitch"
    "retro" -> "retro"
    "outline" -> "outline"
    "metallic", "gradient", "3d" -> "gold"
    "cinematic" -> "cinema"
    else -> "none"
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CaptionsSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    var text by remember { mutableStateOf("") }
    ModalBottomSheet(
        onDismissRequest = { store.activeSheet = EditorSheet.NONE },
        containerColor = palette.surfaceCard,
        shape = RoundedCornerShape(topStart = ClypraRadius.sheet, topEnd = ClypraRadius.sheet)
    ) {
        Column(Modifier.padding(16.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Captions", fontWeight = FontWeight.Bold, fontSize = 17.sp, color = palette.textPrimary)
            if (!store.scenario.isOnline) {
                Text("Offline — Auto Captions unavailable. Add manual captions below.", color = palette.warning, fontSize = 12.sp)
            } else {
                Button(
                    onClick = { store.addTextOrCaption("Auto-transcribed subtitle", "Caption Box", isCaption = true) },
                    modifier = Modifier.fillMaxWidth().height(48.dp)
                ) { Text("Generate Auto Captions") }
            }
            Box(
                modifier = Modifier.fillMaxWidth().height(40.dp).clip(RoundedCornerShape(10.dp)).background(palette.surfaceRaised).padding(horizontal = 12.dp),
                contentAlignment = Alignment.CenterStart
            ) {
                if (text.isEmpty()) Text("Manual caption…", color = palette.textMuted, fontSize = 13.sp)
                BasicTextField(value = text, onValueChange = { text = it }, singleLine = true, textStyle = TextStyle(color = palette.textPrimary, fontSize = 13.5.sp), modifier = Modifier.fillMaxWidth())
            }
            Button(
                onClick = { store.addTextOrCaption(text, "Caption Box", isCaption = true) },
                enabled = text.trim().isNotEmpty(),
                modifier = Modifier.fillMaxWidth().height(48.dp)
            ) { Text("Add Manual Caption") }
            Spacer(Modifier.height(16.dp))
        }
    }
}
