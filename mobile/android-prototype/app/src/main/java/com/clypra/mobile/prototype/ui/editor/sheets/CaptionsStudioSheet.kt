package com.clypra.mobile.prototype.ui.editor.sheets

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.prototype.engine.StudioTextEffectRenderer
import com.clypra.mobile.prototype.engine.WhisperModelCatalog
import com.clypra.mobile.prototype.engine.WhisperModelManager
import com.clypra.mobile.prototype.model.*
import com.clypra.mobile.prototype.state.BundledTextFonts
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.ClypraRadius
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import com.clypra.mobile.prototype.ui.ClypraIcons
import com.clypra.mobile.prototype.ui.components.StudioThumbnailLoader
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.util.Locale

private enum class CaptionStudioTab(val label: String) {
    STYLES("Styles"), IMPORT("Import"), CUES("Cues")
}

/**
 * Flagship 3-tab Captions & Subtitles Studio (exact `@clypra-studio/engine/captions` parity).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CaptionsStudioSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val glassBg = if (isDark) Color.White.copy(alpha = 0.09f) else Color.Black.copy(alpha = 0.055f)
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()

    val captionClips = store.activeProject?.clips
        ?.filter { it.kind == ClipKind.CAPTION }
        ?.sortedBy { it.startTimeSec }
        .orEmpty()
    val editingCaption = store.selectedClip?.takeIf { it.kind == ClipKind.CAPTION }
    val hasAudioOrVideo = store.activeProject?.clips?.any { it.kind == ClipKind.VIDEO || it.kind == ClipKind.AUDIO } == true

    var tab by remember {
        mutableStateOf(
            when {
                editingCaption != null -> CaptionStudioTab.STYLES
                captionClips.isEmpty() -> CaptionStudioTab.IMPORT
                else -> CaptionStudioTab.STYLES
            }
        )
    }
    var styleScope by remember { mutableStateOf("all") }
    var selectedTag by remember { mutableStateOf("all") }
    var searchQuery by remember { mutableStateOf("") }
    var cueWordsPerCue by remember { mutableStateOf(5) }
    var selectedBuiltIn by remember { mutableStateOf<BuiltInCaptionStyle?>(SubtitleTools.builtInStyles.first()) }
    var selectedApiItem by remember { mutableStateOf<CatalogItem?>(null) }
    var selectedApiRawJson by remember { mutableStateOf<String?>(null) }
    var apiItems by remember { mutableStateOf(RemoteCatalogClient.loadCache(CatalogKind.CAPTION_STYLE)) }
    var isLoadingApi by remember { mutableStateOf(false) }
    var kineticTemplateJson by remember { mutableStateOf<String?>(null) }
    var isBuildingKineticStyle by remember { mutableStateOf(false) }

    var selectedFont by remember { mutableStateOf("Outfit") }
    var activeHex by remember { mutableStateOf("#FACC15") }
    var inactiveHex by remember { mutableStateOf("#FFFFFF") }
    var bgEnabled by remember { mutableStateOf(false) }
    var isUpper by remember { mutableStateOf(true) }
    var applyToAll by remember { mutableStateOf(editingCaption == null) }

    var cueInput by remember { mutableStateOf(editingCaption?.textContent.orEmpty()) }
    var scriptInput by remember { mutableStateOf("") }
    var replaceExisting by remember { mutableStateOf(false) }
    var statusBanner by remember { mutableStateOf<String?>(null) }
    var whisperModelId by remember { mutableStateOf("tiny") }
    var whisperInstalled by remember(whisperModelId) { mutableStateOf(WhisperModelManager.isInstalled(ctx, whisperModelId)) }
    var whisperDownloading by remember { mutableStateOf(false) }
    var whisperProgress by remember { mutableStateOf(0f) }
    var whisperDlStatus by remember { mutableStateOf("") }
    var whisperTranscribing by remember { mutableStateOf(false) }
    var whisperError by remember { mutableStateOf<String?>(null) }

    val activeSwatches = listOf(
        "#FACC15" to 0xFFFACC15L, "#A3E635" to 0xFFA3E635L, "#22D3EE" to 0xFF22D3EEL,
        "#F43F5E" to 0xFFF43F5EL, "#7CC4E8" to 0xFF7CC4E8L, "#FBBF24" to 0xFFFBBF24L,
        "#C084FC" to 0xFFC084FCL, "#FFFFFF" to 0xFFFFFFFFL
    )

    val resolvedStyleJson = remember(selectedApiRawJson, selectedBuiltIn, selectedFont, inactiveHex, activeHex, bgEnabled, isUpper) {
        val base = selectedApiRawJson ?: selectedBuiltIn?.toPresetJson()
        SubtitleTools.applyOverrides(
            baseJson = base,
            fontFamily = selectedFont,
            inactiveHex = inactiveHex,
            activeHex = activeHex,
            bgEnabled = bgEnabled,
            uppercase = isUpper,
            fontSizePx = 54.0
        )
    }
    val resolvedStyleLabel = if (kineticTemplateJson != null) "Kinetic Intro Pop" else selectedApiItem?.title ?: selectedBuiltIn?.name ?: "Karaoke Pop"
    val previewSampleText = cueInput.trim().ifEmpty {
        editingCaption?.textContent?.takeIf { it.isNotBlank() }
            ?: captionClips.firstOrNull()?.textContent?.takeIf { it.isNotBlank() }
            ?: "Watch every word light up"
    }

    LaunchedEffect(editingCaption?.id) {
        val sj = editingCaption?.captionStyleJson ?: return@LaunchedEffect
        runCatching {
            val obj = JSONObject(sj)
            obj.optString("fontFamily").takeIf { it.isNotBlank() }?.let {
                selectedFont = it.replace(" Variable", "")
            }
            obj.optString("activeColor").ifBlank { obj.optString("captionActiveColor") }
                .takeIf { it.isNotBlank() }?.let { activeHex = it }
            obj.optString("inactiveColor").ifBlank { obj.optString("fillColor") }
                .takeIf { it.isNotBlank() }?.let { inactiveHex = it }
            bgEnabled = obj.optBoolean("backgroundEnabled", obj.optBoolean("panelEnabled", false))
            obj.optString("textTransform").takeIf { it.isNotBlank() }?.let { isUpper = it == "uppercase" }
        }
    }

    LaunchedEffect(Unit) {
        if (!store.scenario.isOnline) return@LaunchedEffect
        isLoadingApi = apiItems.isEmpty()
        val live = withContext(Dispatchers.IO) { RemoteCatalogClient.fetchCaptionStylesBlocking() }
        if (!live.isNullOrEmpty()) apiItems = live
        isLoadingApi = false
    }

    val srtPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        runCatching {
            ctx.contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() }
        }.getOrNull()?.let { raw ->
            val parsed = SubtitleTools.parseSubtitles(raw)
            if (parsed.isEmpty()) {
                statusBanner = "No valid SRT/VTT cues found."
            } else {
                store.importCaptionCues(
                    parsed, resolvedStyleLabel, resolvedStyleJson,
                    selectedApiItem?.revisionId, selectedApiItem?.contentHash, replaceExisting, kineticTemplateJson
                )
                statusBanner = "Imported ${parsed.size} cues."
                tab = CaptionStudioTab.CUES
            }
        } ?: run { statusBanner = "Could not read subtitle file." }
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
                .imePadding()
                .padding(horizontal = 16.dp)
                .padding(bottom = 14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            // Header
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                Text(
                    if (editingCaption != null) "Edit Caption" else "Captions Studio",
                    color = palette.textPrimary, fontSize = 18.sp, fontWeight = FontWeight.Bold,
                    modifier = Modifier.weight(1f)
                )
                Box(
                    modifier = Modifier.size(32.dp).clip(CircleShape).background(glassBg)
                        .clickable { store.activeSheet = EditorSheet.NONE },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(painterResource(ClypraIcons.Close), contentDescription = "Close", tint = palette.textPrimary, modifier = Modifier.size(15.dp))
                }
            }

            // Segmented Tabs
            Surface(
                color = if (isDark) palette.surfaceRaised else Color(0xFFF1F5F9),
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier.fillMaxWidth().height(36.dp)
            ) {
                Row(Modifier.fillMaxSize().padding(3.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                    CaptionStudioTab.entries.forEach { t ->
                        val active = tab == t
                        val title = if (t == CaptionStudioTab.CUES) "Cues (${captionClips.size})" else t.label
                        Surface(
                            color = if (active) palette.textPrimary else Color.Transparent,
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier.weight(1f).fillMaxHeight().clip(RoundedCornerShape(8.dp)).clickable { tab = t }
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Text(title, color = if (active) palette.bgCanvas else palette.textMuted, fontSize = 12.sp, fontWeight = if (active) FontWeight.Bold else FontWeight.Medium)
                            }
                        }
                    }
                }
            }

            // Always-visible Live Word-Highlight Stage
            CaptionLivePreviewStage(
                text = previewSampleText,
                styleJson = resolvedStyleJson,
                badgeLabel = resolvedStyleLabel,
                accent = palette.accentPrimary
            )

            // Scrollable Tab Body
            Column(
                modifier = Modifier.fillMaxWidth().heightIn(max = 320.dp).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                when (tab) {
                    CaptionStudioTab.STYLES -> {
                        val q = searchQuery.trim().lowercase(Locale.US)
                        val apiIds = remember(apiItems) { apiItems.map { it.id }.toSet() }
                        val totalMergedCount = remember(apiItems) {
                            SubtitleTools.builtInStyles.count { it.id !in apiIds } + apiItems.size
                        }
                        val dynamicTags = remember(apiItems) {
                            SubtitleTools.deriveFilterTags(SubtitleTools.builtInStyles, apiItems, limit = 12)
                        }

                        Surface(
                            color = palette.accentPrimary.copy(alpha = 0.12f),
                            shape = RoundedCornerShape(9.dp),
                            modifier = Modifier.fillMaxWidth().height(36.dp).clip(RoundedCornerShape(9.dp)).clickable {
                                if (!isBuildingKineticStyle) {
                                    isBuildingKineticStyle = true
                                    StudioTextEffectRenderer.exportIntroPopTemplate(ctx) { json ->
                                        kineticTemplateJson = json
                                        if (json != null) {
                                            selectedApiItem = null
                                            selectedBuiltIn = null
                                            selectedApiRawJson = null
                                        }
                                        isBuildingKineticStyle = false
                                        if (json == null) statusBanner = "Kinetic style is unavailable right now."
                                    }
                                }
                            }
                        ) {
                            Box(Modifier.fillMaxSize().padding(horizontal = 11.dp), contentAlignment = Alignment.CenterStart) {
                                Text(
                                    if (isBuildingKineticStyle) "Preparing Kinetic Intro Pop…" else if (kineticTemplateJson != null) "✓ Kinetic Intro Pop selected" else "✦ Use Kinetic Intro Pop",
                                    color = palette.accentPrimary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold
                                )
                            }
                        }

                        // Search bar (scales cleanly to 100+ API + built-in styles)
                        Row(
                            modifier = Modifier.fillMaxWidth().height(34.dp).clip(RoundedCornerShape(9.dp))
                                .background(palette.surfaceRaised).padding(horizontal = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(7.dp)
                        ) {
                            Icon(
                                painter = painterResource(ClypraIcons.Search),
                                contentDescription = null,
                                tint = palette.textMuted,
                                modifier = Modifier.size(13.dp)
                            )
                            Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                                if (searchQuery.isEmpty()) {
                                    Text("Search $totalMergedCount caption styles…", color = palette.textMuted.copy(alpha = 0.65f), fontSize = 12.sp)
                                }
                                BasicTextField(
                                    value = searchQuery,
                                    onValueChange = { searchQuery = it },
                                    singleLine = true,
                                    textStyle = TextStyle(color = palette.textPrimary, fontSize = 12.sp),
                                    cursorBrush = SolidColor(palette.accentPrimary),
                                    modifier = Modifier.fillMaxWidth()
                                )
                            }
                            if (searchQuery.isNotEmpty()) {
                                Text(
                                    "✕", color = palette.textMuted, fontSize = 11.sp, fontWeight = FontWeight.Bold,
                                    modifier = Modifier.clickable { searchQuery = "" }.padding(4.dp)
                                )
                            }
                        }

                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
                            listOf(
                                "all" to "All ($totalMergedCount)",
                                "builtin" to "Built-in (${SubtitleTools.builtInStyles.size})",
                                "studio" to "Studio (${apiItems.size})"
                            ).forEach { (id, lbl) ->
                                val on = styleScope == id
                                Surface(
                                    color = if (on) palette.accentPrimary else palette.surfaceRaised,
                                    shape = CircleShape,
                                    modifier = Modifier.height(26.dp).clip(CircleShape).clickable { styleScope = id }
                                ) {
                                    Box(Modifier.padding(horizontal = 9.dp), contentAlignment = Alignment.Center) {
                                        Text(lbl, color = if (on) palette.accentOnPrimary else palette.textMuted, fontSize = 10.5.sp, fontWeight = if (on) FontWeight.Bold else FontWeight.Medium, maxLines = 1)
                                    }
                                }
                            }
                            Spacer(Modifier.weight(1f))
                            Surface(
                                color = if (isUpper) palette.accentPrimary.copy(alpha = 0.16f) else palette.surfaceRaised,
                                shape = RoundedCornerShape(7.dp),
                                modifier = Modifier.height(26.dp).clip(RoundedCornerShape(7.dp)).clickable { isUpper = !isUpper }
                            ) {
                                Box(Modifier.padding(horizontal = 8.dp), contentAlignment = Alignment.Center) {
                                    Text(if (isUpper) "AA" else "Aa", color = if (isUpper) palette.accentPrimary else palette.textMuted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                }
                            }
                            Surface(
                                color = if (bgEnabled) palette.accentPrimary else palette.surfaceRaised,
                                shape = RoundedCornerShape(7.dp),
                                modifier = Modifier.height(26.dp).clip(RoundedCornerShape(7.dp)).clickable { bgEnabled = !bgEnabled }
                            ) {
                                Box(Modifier.padding(horizontal = 8.dp), contentAlignment = Alignment.Center) {
                                    Text("Box", color = if (bgEnabled) palette.accentOnPrimary else palette.textMuted, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                                }
                            }
                        }

                        // Dynamic tag chips auto-derived from Built-in + Live API catalog
                        Row(
                            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(5.dp)
                        ) {
                            (listOf("all") + dynamicTags).forEach { tag ->
                                val on = selectedTag == tag
                                val lbl = if (tag == "all") "All tags" else tag.replaceFirstChar { it.uppercase(Locale.US) }
                                Surface(
                                    color = if (on) palette.accentPrimary.copy(alpha = 0.16f) else palette.surfaceRaised.copy(alpha = 0.7f),
                                    shape = CircleShape,
                                    modifier = Modifier.height(23.dp).clip(CircleShape)
                                        .border(if (on) 1.dp else 0.dp, if (on) palette.accentPrimary.copy(alpha = 0.5f) else Color.Transparent, CircleShape)
                                        .clickable { selectedTag = tag }
                                ) {
                                    Box(Modifier.padding(horizontal = 9.dp), contentAlignment = Alignment.Center) {
                                        Text(lbl, color = if (on) palette.accentPrimary else palette.textMuted, fontSize = 10.sp, fontWeight = if (on) FontWeight.Bold else FontWeight.Medium)
                                    }
                                }
                            }
                        }

                        val visibleBuiltIn = SubtitleTools.builtInStyles.filter { style ->
                            style.id !in apiIds &&
                                (styleScope == "all" || styleScope == "builtin") &&
                                (selectedTag == "all" || selectedTag in style.tags) &&
                                (q.isEmpty() ||
                                    style.name.lowercase(Locale.US).contains(q) ||
                                    style.description.lowercase(Locale.US).contains(q) ||
                                    style.fontFamily.lowercase(Locale.US).contains(q) ||
                                    style.tags.any { it.contains(q) })
                        }
                        val visibleApi = apiItems.filter { item ->
                            (styleScope == "all" || styleScope == "studio") &&
                                (selectedTag == "all" || selectedTag in item.tags) &&
                                (q.isEmpty() ||
                                    item.title.lowercase(Locale.US).contains(q) ||
                                    (item.renderer?.lowercase(Locale.US)?.contains(q) == true) ||
                                    item.tags.any { it.contains(q) })
                        }
                        LazyVerticalGrid(
                            columns = GridCells.Fixed(3),
                            modifier = Modifier.fillMaxWidth().height(132.dp),
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            items(visibleBuiltIn, key = { "bi-${it.id}" }) { style ->
                                val on = selectedApiItem == null && selectedBuiltIn?.id == style.id
                                Column(
                                    modifier = Modifier.height(56.dp).clip(RoundedCornerShape(10.dp))
                                        .background(palette.surfaceRaised.copy(alpha = if (on) 0.92f else 0.55f))
                                        .border(if (on) 1.6.dp else 0.75.dp, if (on) palette.accentPrimary else palette.borderDefault.copy(alpha = 0.55f), RoundedCornerShape(10.dp))
                                        .clickable {
                                            selectedBuiltIn = style
                                            selectedApiItem = null
                                            selectedApiRawJson = null
                                            kineticTemplateJson = null
                                            selectedFont = style.fontFamily
                                            activeHex = style.activeHex
                                            inactiveHex = style.inactiveHex
                                            bgEnabled = style.bgEnabled
                                            isUpper = style.uppercase
                                        }
                                        .padding(4.dp),
                                    horizontalAlignment = Alignment.CenterHorizontally,
                                    verticalArrangement = Arrangement.Center
                                ) {
                                    Row(
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(5.dp))
                                            .background(if (style.hasPill) Color.Black.copy(alpha = 0.76f) else Color.Transparent)
                                            .padding(horizontal = if (style.hasPill) 6.dp else 1.dp, vertical = if (style.hasPill) 2.dp else 0.dp),
                                        horizontalArrangement = Arrangement.spacedBy(2.dp)
                                    ) {
                                        Text(if (style.uppercase) "HI" else "Hi", color = Color(style.previewColorHex), fontSize = 10.5.sp, fontWeight = FontWeight.Black)
                                        Text(if (style.uppercase) "POP" else "Pop", color = Color(style.activePreviewHex), fontSize = 10.5.sp, fontWeight = FontWeight.Black)
                                    }
                                    Text(style.name, color = if (on) palette.textPrimary else palette.textMuted, fontSize = 9.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                            }
                            items(visibleApi, key = { "api-${it.id}" }) { item ->
                                val on = selectedApiItem?.id == item.id
                                var thumb by remember(item.thumbnailUrl) {
                                    mutableStateOf(item.thumbnailUrl?.let { StudioThumbnailLoader.getCached(it) })
                                }
                                LaunchedEffect(item.thumbnailUrl) {
                                    val u = item.thumbnailUrl ?: return@LaunchedEffect
                                    if (thumb == null) thumb = StudioThumbnailLoader.load(u, ctx)
                                }
                                Column(
                                    modifier = Modifier.height(56.dp).clip(RoundedCornerShape(10.dp))
                                        .background(palette.surfaceRaised.copy(alpha = if (on) 0.92f else 0.55f))
                                        .border(if (on) 1.6.dp else 0.75.dp, if (on) palette.accentPrimary else palette.borderDefault.copy(alpha = 0.55f), RoundedCornerShape(10.dp))
                                        .clickable {
                                            selectedApiItem = item
                                            selectedBuiltIn = null
                                            kineticTemplateJson = null
                                            scope.launch {
                                                val raw = withContext(Dispatchers.IO) {
                                                    RemoteCatalogClient.fetchCaptionStyleSpecBlocking(item.id, item.revisionId)
                                                }
                                                if (raw != null) {
                                                    selectedApiRawJson = raw
                                                    runCatching {
                                                        val obj = JSONObject(raw)
                                                        obj.optString("fontFamily").takeIf { it.isNotBlank() }?.let { selectedFont = it.replace(" Variable", "") }
                                                        obj.optString("fillColor").takeIf { it.isNotBlank() }?.let { inactiveHex = it }
                                                        obj.optString("captionActiveColor").ifBlank { obj.optString("activeColor") }
                                                            .takeIf { it.isNotBlank() }?.let { activeHex = it }
                                                        bgEnabled = obj.optBoolean("panelEnabled", false)
                                                    }
                                                }
                                            }
                                        }
                                        .padding(4.dp),
                                    horizontalAlignment = Alignment.CenterHorizontally,
                                    verticalArrangement = Arrangement.Center
                                ) {
                                    val bmp = thumb
                                    if (bmp != null) {
                                        Image(bmp.asImageBitmap(), contentDescription = item.title, contentScale = ContentScale.Fit, modifier = Modifier.height(26.dp))
                                    } else {
                                        Text("Aa", color = palette.textPrimary, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                    }
                                    Text(item.title, color = if (on) palette.textPrimary else palette.textMuted, fontSize = 8.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                            }
                        }
                        if (isLoadingApi && apiItems.isEmpty()) {
                            Text("Loading Studio caption styles…", color = palette.textMuted, fontSize = 10.5.sp)
                        }

                        Text("ACTIVE WORD HIGHLIGHT", color = palette.textMuted, fontSize = 9.5.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.6.sp)
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            activeSwatches.forEach { (hexStr, colLong) ->
                                val on = activeHex.equals(hexStr, ignoreCase = true)
                                Box(
                                    modifier = Modifier.size(26.dp).padding(2.dp).clip(CircleShape)
                                        .background(Color(colLong))
                                        .border(if (on) 1.8.dp else 0.75.dp, if (on) palette.accentPrimary else Color.White.copy(alpha = 0.28f), CircleShape)
                                        .clickable { activeHex = hexStr }
                                )
                            }
                        }

                        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            BundledTextFonts.families.forEach { fam ->
                                val on = selectedFont.equals(fam, ignoreCase = true)
                                Surface(
                                    color = if (on) palette.accentPrimary else palette.surfaceRaised,
                                    shape = CircleShape,
                                    modifier = Modifier.height(26.dp).clip(CircleShape).clickable { selectedFont = fam }
                                ) {
                                    Box(Modifier.padding(horizontal = 10.dp), contentAlignment = Alignment.Center) {
                                        Text(fam, color = if (on) palette.accentOnPrimary else palette.textPrimary, fontSize = 10.5.sp, fontWeight = if (on) FontWeight.Bold else FontWeight.Medium)
                                    }
                                }
                            }
                        }
                    }

                    CaptionStudioTab.IMPORT -> {
                        statusBanner?.let { banner ->
                            Text(
                                banner, color = palette.accentPrimary, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold,
                                modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp))
                                    .background(palette.accentPrimary.copy(alpha = 0.12f)).padding(horizontal = 10.dp, vertical = 6.dp)
                            )
                        }
                        Text("ADD CUE AT ${SubtitleTools.formatShortTime(store.playheadSec)}", color = palette.textMuted, fontSize = 9.5.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.6.sp)
                        Box(
                            modifier = Modifier.fillMaxWidth().height(40.dp).clip(RoundedCornerShape(10.dp))
                                .background(palette.surfaceRaised).padding(horizontal = 12.dp),
                            contentAlignment = Alignment.CenterStart
                        ) {
                            if (cueInput.isEmpty()) Text("Type spoken line…", color = palette.textMuted.copy(alpha = 0.6f), fontSize = 13.sp)
                            BasicTextField(
                                value = cueInput, onValueChange = { cueInput = it }, singleLine = true,
                                textStyle = TextStyle(color = palette.textPrimary, fontSize = 13.5.sp, fontWeight = FontWeight.Medium),
                                cursorBrush = SolidColor(palette.accentPrimary), modifier = Modifier.fillMaxWidth()
                            )
                        }

                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Surface(
                                color = palette.surfaceRaised, shape = RoundedCornerShape(10.dp),
                                modifier = Modifier.weight(1f).height(38.dp).clip(RoundedCornerShape(10.dp)).clickable {
                                    srtPicker.launch(arrayOf("text/*", "application/x-subrip", "application/octet-stream"))
                                }
                            ) {
                                Box(contentAlignment = Alignment.Center) {
                                    Text("Import .SRT / .VTT", color = palette.textPrimary, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                                }
                            }
                            if (captionClips.isNotEmpty()) {
                                Surface(
                                    color = palette.accentPrimary.copy(alpha = 0.14f), shape = RoundedCornerShape(10.dp),
                                    modifier = Modifier.height(38.dp).clip(RoundedCornerShape(10.dp)).clickable {
                                        val srt = SubtitleTools.serialize(captionClips, vtt = false)
                                        val cb = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                                        cb.setPrimaryClip(ClipData.newPlainText("Clypra SRT", srt))
                                        statusBanner = "Copied ${captionClips.size} cues as SRT."
                                    }
                                ) {
                                    Box(Modifier.padding(horizontal = 12.dp), contentAlignment = Alignment.Center) {
                                        Text("Copy SRT", color = palette.accentPrimary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                                    }
                                }
                            }
                        }

                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                            Text("PASTE SCRIPT OR SRT/VTT", color = palette.textMuted, fontSize = 9.5.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.6.sp, modifier = Modifier.weight(1f))
                            listOf(3 to "3w", 5 to "5w", 8 to "8w").forEach { (w, lbl) ->
                                val on = cueWordsPerCue == w
                                Surface(
                                    color = if (on) palette.accentPrimary else palette.surfaceRaised,
                                    shape = CircleShape,
                                    modifier = Modifier.height(20.dp).clip(CircleShape).clickable { cueWordsPerCue = w }
                                ) {
                                    Box(Modifier.padding(horizontal = 6.dp), contentAlignment = Alignment.Center) {
                                        Text(lbl, color = if (on) palette.accentOnPrimary else palette.textMuted, fontSize = 9.5.sp, fontWeight = if (on) FontWeight.Bold else FontWeight.Medium)
                                    }
                                }
                            }
                            if (captionClips.isNotEmpty()) {
                                Text(
                                    if (replaceExisting) "Replace ✓" else "Append",
                                    color = if (replaceExisting) palette.warning else palette.textMuted,
                                    fontSize = 10.sp, fontWeight = FontWeight.SemiBold,
                                    modifier = Modifier.clickable { replaceExisting = !replaceExisting }
                                )
                            }
                        }
                        Box(
                            modifier = Modifier.fillMaxWidth().height(76.dp).clip(RoundedCornerShape(10.dp))
                                .background(palette.surfaceRaised).padding(10.dp)
                        ) {
                            if (scriptInput.isEmpty()) Text("Paste full voice-over script or SRT timestamps…", color = palette.textMuted.copy(alpha = 0.55f), fontSize = 12.sp)
                            BasicTextField(
                                value = scriptInput, onValueChange = { scriptInput = it },
                                textStyle = TextStyle(color = palette.textPrimary, fontSize = 12.5.sp),
                                cursorBrush = SolidColor(palette.accentPrimary), modifier = Modifier.fillMaxSize()
                            )
                        }

                        Column(
                            modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp))
                                .background(palette.surfaceRaised.copy(alpha = 0.75f))
                                .border(0.7.dp, palette.borderDefault.copy(alpha = 0.4f), RoundedCornerShape(12.dp))
                                .padding(11.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                                    Text("Auto-Transcribe (On-Device Whisper)", color = palette.textPrimary, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                                    Text(
                                        if (whisperInstalled) "Model ready locally (${WhisperModelManager.installedBytesLabel(ctx, whisperModelId) ?: "GGML"}) · works offline."
                                        else "Downloads once from Hugging Face · runs 100% on device.",
                                        color = palette.textMuted, fontSize = 10.5.sp
                                    )
                                }
                                if (whisperInstalled && !whisperTranscribing) {
                                    Text(
                                        "Delete",
                                        color = palette.textMuted,
                                        fontSize = 10.5.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        modifier = Modifier.clip(RoundedCornerShape(6.dp)).clickable {
                                            WhisperModelManager.deleteModel(ctx, whisperModelId)
                                            whisperInstalled = false
                                        }.padding(horizontal = 8.dp, vertical = 4.dp)
                                    )
                                }
                            }

                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                WhisperModelCatalog.models.forEach { spec ->
                                    val sel = whisperModelId == spec.id
                                    val ok = WhisperModelManager.isInstalled(ctx, spec.id)
                                    Surface(
                                        color = if (sel) palette.accentPrimary else glassBg,
                                        shape = CircleShape,
                                        modifier = Modifier.height(26.dp).clip(CircleShape).clickable(enabled = !whisperDownloading && !whisperTranscribing) {
                                            whisperModelId = spec.id
                                            whisperInstalled = WhisperModelManager.isInstalled(ctx, spec.id)
                                            whisperError = null
                                        }
                                    ) {
                                        Box(Modifier.padding(horizontal = 10.dp), contentAlignment = Alignment.Center) {
                                            Text(
                                                (if (ok) "✓ " else "") + "${spec.id.replaceFirstChar { it.uppercase() }} · ${spec.approxMB} MB",
                                                color = if (sel) palette.accentOnPrimary else palette.textPrimary.copy(alpha = 0.8f),
                                                fontSize = 10.5.sp,
                                                fontWeight = if (sel) FontWeight.Bold else FontWeight.Medium
                                            )
                                        }
                                    }
                                }
                            }

                            when {
                                whisperDownloading -> {
                                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                        Box(Modifier.fillMaxWidth().height(5.dp).clip(CircleShape).background(glassBg)) {
                                            Box(Modifier.fillMaxWidth(whisperProgress.coerceIn(0.02f, 1f)).height(5.dp).clip(CircleShape).background(palette.accentPrimary))
                                        }
                                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                            Text(whisperDlStatus.ifEmpty { "Downloading model…" }, color = palette.textMuted, fontSize = 10.sp, modifier = Modifier.weight(1f))
                                            Text("Cancel", color = palette.danger, fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.clickable {
                                                WhisperModelManager.cancelDownload()
                                                whisperDownloading = false
                                                whisperDlStatus = ""
                                            })
                                        }
                                    }
                                }
                                whisperTranscribing -> {
                                    Text("Transcribing audio on device…", color = palette.textPrimary.copy(alpha = 0.85f), fontSize = 11.5.sp, fontWeight = FontWeight.Medium)
                                }
                                whisperInstalled -> {
                                    Surface(
                                        color = if (hasAudioOrVideo) palette.accentPrimary else glassBg,
                                        shape = RoundedCornerShape(9.dp),
                                        modifier = Modifier.fillMaxWidth().height(36.dp).clip(RoundedCornerShape(9.dp)).clickable(enabled = hasAudioOrVideo) {
                                            val target = store.selectedClip?.takeIf { it.kind == ClipKind.VIDEO || it.kind == ClipKind.AUDIO }
                                                ?: store.activeProject?.clips?.firstOrNull { it.kind == ClipKind.VIDEO || it.kind == ClipKind.AUDIO }
                                            if (target == null) {
                                                statusBanner = "Add a video or audio clip first."
                                                return@clickable
                                            }
                                            whisperTranscribing = true
                                            whisperError = null
                                            scope.launch {
                                                val res = WhisperModelManager.transcribe(ctx, whisperModelId, target)
                                                whisperTranscribing = false
                                                res.onSuccess { cues ->
                                                    store.importCaptionCues(cues, resolvedStyleLabel, resolvedStyleJson, selectedApiItem?.revisionId, selectedApiItem?.contentHash, replaceExisting, kineticTemplateJson)
                                                    statusBanner = "Generated ${cues.size} cues from ${target.name}."
                                                    tab = CaptionStudioTab.CUES
                                                }.onFailure { err ->
                                                    whisperError = err.message ?: "Transcription failed."
                                                }
                                            }
                                        }
                                    ) {
                                        Box(contentAlignment = Alignment.Center) {
                                            Text(
                                                if (hasAudioOrVideo) "Auto-Transcribe Clip" else "Add Video or Audio First",
                                                color = if (hasAudioOrVideo) palette.accentOnPrimary else palette.textMuted,
                                                fontSize = 12.sp, fontWeight = FontWeight.Bold
                                            )
                                        }
                                    }
                                }
                                else -> {
                                    val spec = WhisperModelCatalog.spec(whisperModelId)
                                    Surface(
                                        color = palette.accentPrimary,
                                        shape = RoundedCornerShape(9.dp),
                                        modifier = Modifier.fillMaxWidth().height(36.dp).clip(RoundedCornerShape(9.dp)).clickable {
                                            whisperDownloading = true
                                            whisperProgress = 0f
                                            whisperDlStatus = "Connecting…"
                                            whisperError = null
                                            scope.launch {
                                                val res = WhisperModelManager.downloadModel(ctx, whisperModelId) { pct, lbl ->
                                                    whisperProgress = pct
                                                    whisperDlStatus = lbl
                                                }
                                                whisperDownloading = false
                                                res.onSuccess {
                                                    whisperInstalled = true
                                                    whisperDlStatus = ""
                                                }.onFailure { err ->
                                                    whisperDlStatus = ""
                                                    if (err.message != "Download cancelled") whisperError = err.message ?: "Download failed."
                                                }
                                            }
                                        }
                                    ) {
                                        Box(contentAlignment = Alignment.Center) {
                                            Text(
                                                "Download ${whisperModelId.replaceFirstChar { it.uppercase() }} Model (~${spec?.approxMB ?: 75} MB)",
                                                color = palette.accentOnPrimary, fontSize = 12.sp, fontWeight = FontWeight.Bold
                                            )
                                        }
                                    }
                                }
                            }

                            whisperError?.takeIf { it.isNotBlank() }?.let { err ->
                                Text(err, color = palette.danger, fontSize = 10.5.sp)
                            }
                        }
                    }

                    CaptionStudioTab.CUES -> {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                            Text("SYNC ALL", color = palette.textMuted, fontSize = 9.5.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.6.sp)
                            Spacer(Modifier.weight(1f))
                            listOf(-0.5 to "-0.5s", -0.1 to "-0.1s", 0.1 to "+0.1s", 0.5 to "+0.5s").forEach { (d, lbl) ->
                                Surface(
                                    color = palette.surfaceRaised, shape = RoundedCornerShape(6.dp),
                                    modifier = Modifier.height(25.dp).clip(RoundedCornerShape(6.dp)).clickable { store.shiftAllCaptions(d) }
                                ) {
                                    Box(Modifier.padding(horizontal = 8.dp), contentAlignment = Alignment.Center) {
                                        Text(lbl, color = palette.textPrimary, fontSize = 10.sp)
                                    }
                                }
                            }
                        }
                        if (captionClips.isEmpty()) {
                            Column(Modifier.fillMaxWidth().padding(vertical = 28.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                                Text("No captions yet", color = palette.textPrimary, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                                Text("Import an .SRT/.VTT file or paste a script in the Import tab.", color = palette.textMuted, fontSize = 11.5.sp, textAlign = TextAlign.Center)
                            }
                        } else {
                            captionClips.forEach { cue ->
                                val isActive = store.selectedClipId == cue.id
                                Column(
                                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp))
                                        .background(palette.surfaceRaised.copy(alpha = if (isActive) 0.95f else 0.65f))
                                        .border(if (isActive) 1.4.dp else 0.7.dp, if (isActive) palette.accentPrimary else palette.borderDefault.copy(alpha = 0.4f), RoundedCornerShape(10.dp))
                                        .padding(10.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp)
                                ) {
                                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        Box(
                                            modifier = Modifier.clip(CircleShape)
                                                .background(if (isActive) palette.accentPrimary else palette.accentPrimary.copy(alpha = 0.14f))
                                                .clickable {
                                                    store.playheadSec = cue.startTimeSec
                                                    store.selectedClipId = cue.id
                                                    cueInput = cue.textContent
                                                }
                                                .padding(horizontal = 7.dp, vertical = 3.dp)
                                        ) {
                                            Text(
                                                "${SubtitleTools.formatShortTime(cue.startTimeSec)} → ${SubtitleTools.formatShortTime(cue.startTimeSec + cue.durationSec)}",
                                                color = if (isActive) palette.accentOnPrimary else palette.accentPrimary,
                                                fontSize = 9.5.sp
                                            )
                                        }
                                        Spacer(Modifier.weight(1f))
                                        Text(
                                            "Split", color = palette.textMuted, fontSize = 10.sp, fontWeight = FontWeight.SemiBold,
                                            modifier = Modifier.clip(RoundedCornerShape(5.dp)).background(Color.White.copy(alpha = 0.06f))
                                                .clickable { store.splitCaptionCue(cue.id) }.padding(horizontal = 6.dp, vertical = 3.dp)
                                        )
                                        Text(
                                            "Merge", color = palette.textMuted, fontSize = 10.sp, fontWeight = FontWeight.SemiBold,
                                            modifier = Modifier.clip(RoundedCornerShape(5.dp)).background(Color.White.copy(alpha = 0.06f))
                                                .clickable { store.mergeCaptionWithNext(cue.id) }.padding(horizontal = 6.dp, vertical = 3.dp)
                                        )
                                        Text(
                                            "✕", color = palette.danger, fontSize = 11.sp, fontWeight = FontWeight.Bold,
                                            modifier = Modifier.clickable { store.deleteCaptionCue(cue.id) }.padding(horizontal = 4.dp)
                                        )
                                    }
                                    BasicTextField(
                                        value = cue.textContent,
                                        onValueChange = { nextVal ->
                                            store.updateCaptionCue(cue.id, nextVal, null, null, applyStyleToAll = false)
                                        },
                                        singleLine = false,
                                        textStyle = TextStyle(color = palette.textPrimary, fontSize = 12.5.sp, fontWeight = FontWeight.Medium),
                                        cursorBrush = SolidColor(palette.accentPrimary),
                                        modifier = Modifier.fillMaxWidth()
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // Footer
            Box(Modifier.fillMaxWidth().height(0.75.dp).background(palette.textMuted.copy(alpha = 0.14f)))
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "Reset", color = palette.textMuted, fontSize = 13.sp, fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.clickable {
                        selectedBuiltIn = SubtitleTools.builtInStyles.first()
                        selectedApiItem = null
                        selectedApiRawJson = null
                        selectedFont = "Outfit"
                        activeHex = "#FACC15"
                        inactiveHex = "#FFFFFF"
                        bgEnabled = false
                        isUpper = true
                    }.padding(horizontal = 10.dp, vertical = 8.dp)
                )
                Spacer(Modifier.weight(1f))
                if (captionClips.isNotEmpty() && tab == CaptionStudioTab.STYLES) {
                    Surface(
                        color = if (applyToAll) palette.accentPrimary.copy(alpha = 0.14f) else palette.surfaceRaised,
                        shape = CircleShape,
                        modifier = Modifier.height(34.dp).clip(CircleShape).clickable { applyToAll = !applyToAll }
                    ) {
                        Box(Modifier.padding(horizontal = 10.dp), contentAlignment = Alignment.Center) {
                            Text(
                                if (applyToAll) "✓ All (${captionClips.size})" else "All (${captionClips.size})",
                                color = if (applyToAll) palette.accentPrimary else palette.textMuted,
                                fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold
                            )
                        }
                    }
                }
                Button(
                    shape = RoundedCornerShape(10.dp),
                    elevation = ButtonDefaults.buttonElevation(0.dp, 0.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary),
                    modifier = Modifier.height(40.dp),
                    onClick = {
                        when {
                            tab == CaptionStudioTab.IMPORT && scriptInput.isNotBlank() -> {
                                val maxChars = if (cueWordsPerCue <= 3) 22 else if (cueWordsPerCue <= 5) 34 else 52
                                val cues = SubtitleTools.splitScriptIntoCues(
                                    scriptInput, store.playheadSec,
                                    wordsPerCue = cueWordsPerCue, maxCharsPerCue = maxChars
                                )
                                if (cues.isNotEmpty()) {
                                    store.importCaptionCues(cues, resolvedStyleLabel, resolvedStyleJson, selectedApiItem?.revisionId, selectedApiItem?.contentHash, replaceExisting, kineticTemplateJson)
                                    scriptInput = ""
                                    tab = CaptionStudioTab.CUES
                                }
                            }
                            tab == CaptionStudioTab.IMPORT -> {
                                val single = cueInput.trim()
                                if (single.isNotEmpty()) {
                                    store.importCaptionCues(listOf(SubtitleCue("m", store.playheadSec, store.playheadSec + 2.8, single)), resolvedStyleLabel, resolvedStyleJson, selectedApiItem?.revisionId, selectedApiItem?.contentHash, false, kineticTemplateJson)
                                    cueInput = ""
                                }
                                store.activeSheet = EditorSheet.NONE
                            }
                            editingCaption != null -> {
                                store.updateCaptionCue(editingCaption.id, cueInput.trim().ifEmpty { null }, resolvedStyleLabel, resolvedStyleJson, applyToAll, selectedApiItem?.revisionId, selectedApiItem?.contentHash, kineticTemplateJson)
                                store.activeSheet = EditorSheet.NONE
                            }
                            captionClips.isNotEmpty() && applyToAll -> {
                                store.updateCaptionCue(null, null, resolvedStyleLabel, resolvedStyleJson, applyStyleToAll = true, selectedApiItem?.revisionId, selectedApiItem?.contentHash, kineticTemplateJson)
                                store.activeSheet = EditorSheet.NONE
                            }
                            else -> {
                                val single = cueInput.trim()
                                if (single.isNotEmpty()) {
                                    store.importCaptionCues(listOf(SubtitleCue("m", store.playheadSec, store.playheadSec + 2.8, single)), resolvedStyleLabel, resolvedStyleJson, selectedApiItem?.revisionId, selectedApiItem?.contentHash, false, kineticTemplateJson)
                                }
                                store.activeSheet = EditorSheet.NONE
                            }
                        }
                    }
                ) {
                    val label = when {
                        tab == CaptionStudioTab.IMPORT && scriptInput.isNotBlank() -> "Generate Cues"
                        tab == CaptionStudioTab.IMPORT -> "Add Cue"
                        editingCaption != null && !applyToAll -> "Save Caption"
                        captionClips.isNotEmpty() && applyToAll -> "Apply to All"
                        cueInput.isNotBlank() -> "Add Caption"
                        else -> "Done"
                    }
                    Text(label, fontSize = 13.5.sp, fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

@Composable
private fun CaptionLivePreviewStage(
    text: String,
    styleJson: String,
    badgeLabel: String,
    accent: Color
) {
    val ctx = LocalContext.current
    val words = remember(text) { text.trim().split(Regex("\\s+")).filter { it.isNotEmpty() } }
    val key = remember(text, styleJson) { "${text.hashCode()}||${styleJson.hashCode()}" }
    var activeIdx by remember(key) { mutableIntStateOf(0) }
    var lastBmp by remember(key) {
        mutableStateOf(StudioTextEffectRenderer.getCachedCaptionFrame(ctx, text, styleJson, 0))
    }

    LaunchedEffect(key) {
        val count = words.size.coerceAtLeast(1)
        while (true) {
            val idx = activeIdx % count
            val hit = StudioTextEffectRenderer.getCachedCaptionFrame(ctx, text, styleJson, idx)
            if (hit != null) {
                lastBmp = hit
            } else {
                StudioTextEffectRenderer.renderCaptionFrame(
                    ctx, text, styleJson, idx, count * 420.0, persistToDisk = idx == minOf(1, count - 1)
                ) { bmp -> if (bmp != null) lastBmp = bmp }
            }
            delay(420L)
            activeIdx = (idx + 1) % count
        }
    }

    Box(
        modifier = Modifier.fillMaxWidth().height(122.dp)
            .clip(RoundedCornerShape(12.dp))
            .border(0.75.dp, Color.White.copy(alpha = 0.1f), RoundedCornerShape(12.dp))
    ) {
        Canvas(Modifier.fillMaxSize()) {
            val c1 = Color(0xFF0F1620)
            val c2 = Color(0xFF192330)
            drawRect(c1)
            val tile = 10.dp.toPx()
            for (r in 0..kotlin.math.ceil(size.height / tile).toInt()) {
                for (c in 0..kotlin.math.ceil(size.width / tile).toInt()) {
                    if ((r + c) % 2 == 1) drawRect(c2, Offset(c * tile, r * tile), Size(tile, tile))
                }
            }
        }
        Column(Modifier.fillMaxSize()) {
            Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 9.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("CAPTION PREVIEW", color = Color.White.copy(alpha = 0.55f), fontSize = 8.5.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.6.sp)
                Spacer(Modifier.weight(1f))
                Box(Modifier.clip(CircleShape).background(accent.copy(alpha = 0.14f)).padding(horizontal = 8.dp, vertical = 2.5.dp)) {
                    Text(badgeLabel, color = accent, fontSize = 9.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                }
            }
            Box(Modifier.fillMaxWidth().weight(1f).padding(horizontal = 12.dp, vertical = 6.dp), contentAlignment = Alignment.Center) {
                val bmp = lastBmp
                if (bmp != null) {
                    Image(bmp.asImageBitmap(), contentDescription = text, contentScale = ContentScale.Fit, modifier = Modifier.fillMaxSize())
                } else {
                    Text(text, color = Color.White.copy(alpha = 0.85f), fontSize = 14.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center, maxLines = 2)
                }
            }
        }
    }
}
