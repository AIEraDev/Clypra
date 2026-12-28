package com.clypra.mobile.prototype.ui.settings

import android.os.Build
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Send
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.ClypraRadius
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import com.clypra.mobile.prototype.ui.ClypraIcons
import com.clypra.mobile.prototype.ui.editor.sheets.SheetDragHandlePill
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale

enum class FeedbackType(val apiValue: String, val label: String, val placeholder: String) {
    BUG("bug", "Bug Report", "Describe what went wrong and what you expected to happen…"),
    FEATURE("feature", "Feature Request", "Tell us what feature or workflow would help your edits…"),
    PERFORMANCE("performance", "Performance Issue", "Describe the stutter, freeze, or slow export you noticed…"),
    GENERAL("general", "General Feedback", "Share any thoughts about Clypra Mobile…")
}

data class SubmitFeedbackResult(val id: String, val createdAt: String)

object FeedbackService {
    const val ENDPOINT = "https://clypra-worker-api.abdulkabirmusa.com/api/v1/feedback"
    const val MIN_DESCRIPTION = 5
    const val MAX_DESCRIPTION = 5000

    suspend fun submit(
        type: FeedbackType,
        description: String,
        stepsToReproduce: String?,
        contactEmail: String?,
        includeDiagnostics: Boolean,
        projectCount: Int,
        engineStatus: String
    ): Result<SubmitFeedbackResult> = withContext(Dispatchers.IO) {
        val trimmed = description.trim()
        if (trimmed.length < MIN_DESCRIPTION) {
            return@withContext Result.failure(IllegalArgumentException("Please enter at least 5 characters in the description."))
        }
        runCatching {
            val body = JSONObject().apply {
                put("type", type.apiValue)
                put("description", trimmed)
                put("includeDiagnostics", includeDiagnostics)
                put("appVersion", com.clypra.mobile.prototype.BuildConfig.VERSION_NAME)
                put("osFamily", "Android")
                put("platform", "android-native")
                put("locale", Locale.getDefault().toLanguageTag())
                stepsToReproduce?.trim()?.takeIf { it.isNotEmpty() }?.let { put("stepsToReproduce", it) }
                contactEmail?.trim()?.takeIf { it.isNotEmpty() }?.let { put("contactEmail", it) }
                if (includeDiagnostics) {
                    put("diagnosticReport", JSONObject().apply {
                        put("client", "clypra-mobile-android")
                        put("appVersion", com.clypra.mobile.prototype.BuildConfig.VERSION_NAME)
                        put("deviceModel", "${Build.MANUFACTURER} ${Build.MODEL}")
                        put("osVersion", "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})")
                        put("projectCount", projectCount)
                        put("engineStatus", engineStatus)
                    })
                }
            }
            val conn = (URL(ENDPOINT).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 10_000
                readTimeout = 15_000
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("Accept", "application/json")
                setRequestProperty("X-Clypra-Client", "clypra-mobile-v1")
                setRequestProperty("User-Agent", "ClypraMobile/0.1 (Android)")
            }
            conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val raw = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            val json = runCatching { JSONObject(raw) }.getOrNull()
            if (code !in 200..299) {
                val serverErr = json?.optString("error")?.takeIf { it.isNotBlank() }
                val fallback = if (code == 429) "Too many feedback submissions. Please try again later."
                else "Feedback submission failed (HTTP $code)."
                throw IllegalStateException(serverErr ?: fallback)
            }
            SubmitFeedbackResult(
                id = json?.optString("id").orEmpty(),
                createdAt = json?.optString("createdAt").orEmpty()
            )
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun FeedbackModalSheet(store: PrototypeStore, onDismiss: () -> Unit) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    val cardBg = if (isDark) palette.surfaceRaised else Color(0xFFF1F5F9)

    var feedbackType by remember { mutableStateOf(FeedbackType.BUG) }
    var description by remember { mutableStateOf("") }
    var stepsToReproduce by remember { mutableStateOf("") }
    var contactEmail by remember { mutableStateOf("") }
    var includeDiagnostics by remember { mutableStateOf(true) }
    var isSubmitting by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<String?>(null) }
    var submittedResult by remember { mutableStateOf<SubmitFeedbackResult?>(null) }

    val trimmedLen = description.trim().length
    val canSubmit = trimmedLen >= FeedbackService.MIN_DESCRIPTION &&
        description.length <= FeedbackService.MAX_DESCRIPTION &&
        !isSubmitting

    ModalBottomSheet(
        onDismissRequest = onDismiss,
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
                .padding(horizontal = 18.dp)
                .padding(bottom = 20.dp)
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("Send Feedback", color = palette.textPrimary, fontSize = 18.sp, fontWeight = FontWeight.Bold)
                    Text("Help shape Clypra Mobile", color = palette.textMuted, fontSize = 11.5.sp)
                }
                Box(
                    modifier = Modifier
                        .size(32.dp)
                        .clip(CircleShape)
                        .background(if (isDark) Color.White.copy(alpha = 0.09f) else Color.Black.copy(alpha = 0.055f))
                        .clickable(onClick = onDismiss),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(painterResource(ClypraIcons.Close), contentDescription = "Close", tint = palette.textPrimary, modifier = Modifier.size(15.dp))
                }
            }
            Spacer(Modifier.height(14.dp))

            val res = submittedResult
            if (res != null) {
                Column(
                    modifier = Modifier.fillMaxWidth().padding(vertical = 28.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Box(
                        modifier = Modifier.size(60.dp).clip(CircleShape).background(Color(0xFF22C55E).copy(alpha = 0.15f)),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(Icons.Rounded.CheckCircle, contentDescription = null, tint = Color(0xFF22C55E), modifier = Modifier.size(32.dp))
                    }
                    Text("Feedback Sent", color = palette.textPrimary, fontSize = 19.sp, fontWeight = FontWeight.Bold)
                    Text(
                        "Thanks for helping improve Clypra Mobile. Our team reviews every submission.",
                        color = palette.textMuted,
                        fontSize = 13.sp,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.padding(horizontal = 20.dp)
                    )
                    if (res.id.isNotEmpty()) {
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .background(palette.surfaceRaised)
                                .padding(horizontal = 12.dp, vertical = 6.dp)
                        ) {
                            Text("Ref: ${res.id}", color = palette.textMuted, fontSize = 11.5.sp, fontFamily = FontFamily.Monospace)
                        }
                    }
                    Spacer(Modifier.height(6.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Surface(
                            color = palette.surfaceRaised,
                            shape = RoundedCornerShape(10.dp),
                            modifier = Modifier.height(40.dp).clip(RoundedCornerShape(10.dp)).clickable {
                                submittedResult = null
                                description = ""
                                stepsToReproduce = ""
                                errorMessage = null
                            }
                        ) {
                            Box(Modifier.padding(horizontal = 18.dp), contentAlignment = Alignment.Center) {
                                Text("Send Another", color = palette.textPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                            }
                        }
                        Button(
                            onClick = onDismiss,
                            colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary),
                            shape = RoundedCornerShape(10.dp),
                            modifier = Modifier.height(40.dp)
                        ) {
                            Text("Done", fontSize = 13.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            } else {
                val fieldColors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = palette.accentPrimary,
                    unfocusedBorderColor = palette.borderDefault.copy(alpha = 0.7f),
                    focusedContainerColor = cardBg,
                    unfocusedContainerColor = cardBg,
                    focusedTextColor = palette.textPrimary,
                    unfocusedTextColor = palette.textPrimary,
                    cursorColor = palette.accentPrimary
                )
                Column(
                    modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(14.dp)
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
                        Text("FEEDBACK TYPE", color = palette.textMuted, fontSize = 10.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.8.sp)
                        FeedbackType.entries.chunked(2).forEach { pair ->
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                                pair.forEach { t ->
                                    val active = feedbackType == t
                                    Surface(
                                        color = if (active) palette.accentPrimary else cardBg,
                                        shape = RoundedCornerShape(10.dp),
                                        modifier = Modifier.weight(1f).height(36.dp).clip(RoundedCornerShape(10.dp)).clickable { feedbackType = t }
                                    ) {
                                        Box(contentAlignment = Alignment.Center) {
                                            Text(
                                                t.label,
                                                color = if (active) palette.accentOnPrimary else palette.textPrimary,
                                                fontSize = 12.sp,
                                                fontWeight = if (active) FontWeight.Bold else FontWeight.Medium
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }

                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Text("DESCRIPTION", color = palette.textMuted, fontSize = 10.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.8.sp, modifier = Modifier.weight(1f))
                            Text(
                                "${description.length}/${FeedbackService.MAX_DESCRIPTION}",
                                color = if (trimmedLen in 1 until FeedbackService.MIN_DESCRIPTION) palette.warning else palette.textMuted,
                                fontSize = 10.5.sp,
                                fontFamily = FontFamily.Monospace
                            )
                        }
                        OutlinedTextField(
                            value = description,
                            onValueChange = { if (it.length <= FeedbackService.MAX_DESCRIPTION) description = it },
                            placeholder = { Text(feedbackType.placeholder, color = palette.textMuted.copy(alpha = 0.7f), fontSize = 13.sp) },
                            minLines = 4,
                            maxLines = 6,
                            shape = RoundedCornerShape(12.dp),
                            colors = fieldColors,
                            modifier = Modifier.fillMaxWidth()
                        )
                        if (trimmedLen in 1 until FeedbackService.MIN_DESCRIPTION) {
                            Text("Please enter at least 5 characters.", color = palette.warning, fontSize = 11.sp)
                        }
                    }

                    if (feedbackType == FeedbackType.BUG || feedbackType == FeedbackType.PERFORMANCE) {
                        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text("STEPS TO REPRODUCE (OPTIONAL)", color = palette.textMuted, fontSize = 10.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.8.sp)
                            OutlinedTextField(
                                value = stepsToReproduce,
                                onValueChange = { stepsToReproduce = it },
                                placeholder = { Text("1. Open editor  2. Tap export…", color = palette.textMuted.copy(alpha = 0.7f), fontSize = 13.sp) },
                                minLines = 2,
                                maxLines = 4,
                                shape = RoundedCornerShape(12.dp),
                                colors = fieldColors,
                                modifier = Modifier.fillMaxWidth()
                            )
                        }
                    }

                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("CONTACT EMAIL (OPTIONAL)", color = palette.textMuted, fontSize = 10.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.8.sp)
                        OutlinedTextField(
                            value = contactEmail,
                            onValueChange = { contactEmail = it },
                            placeholder = { Text("you@example.com", color = palette.textMuted.copy(alpha = 0.7f), fontSize = 13.sp) },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                            shape = RoundedCornerShape(12.dp),
                            colors = fieldColors,
                            modifier = Modifier.fillMaxWidth()
                        )
                    }

                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(cardBg)
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text("Include anonymous diagnostics", color = palette.textPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                            Text("App version, OS, device model & engine status", color = palette.textMuted, fontSize = 11.sp)
                        }
                        Spacer(Modifier.width(8.dp))
                        Switch(checked = includeDiagnostics, onCheckedChange = { includeDiagnostics = it })
                    }

                    errorMessage?.let { err ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .background(Color(0xFFEF4444).copy(alpha = 0.12f))
                                .border(0.75.dp, Color(0xFFEF4444).copy(alpha = 0.35f), RoundedCornerShape(10.dp))
                                .padding(11.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.Top
                        ) {
                            Icon(Icons.Rounded.ErrorOutline, contentDescription = null, tint = Color(0xFFEF4444), modifier = Modifier.size(16.dp))
                            Text(err, color = Color(0xFFEF4444), fontSize = 12.sp)
                        }
                    }

                    Button(
                        onClick = {
                            if (!canSubmit) return@Button
                            isSubmitting = true
                            errorMessage = null
                            scope.launch {
                                val r = FeedbackService.submit(
                                    type = feedbackType,
                                    description = description,
                                    stepsToReproduce = stepsToReproduce,
                                    contactEmail = contactEmail,
                                    includeDiagnostics = includeDiagnostics,
                                    projectCount = store.projects.size,
                                    engineStatus = store.engineSession.statusMessage
                                )
                                isSubmitting = false
                                r.onSuccess { submittedResult = it }
                                    .onFailure { errorMessage = it.message ?: "Feedback submission failed." }
                            }
                        },
                        enabled = canSubmit,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = palette.accentPrimary,
                            contentColor = palette.accentOnPrimary,
                            disabledContainerColor = palette.accentPrimary.copy(alpha = 0.45f),
                            disabledContentColor = palette.accentOnPrimary.copy(alpha = 0.7f)
                        ),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth().height(46.dp)
                    ) {
                        if (isSubmitting) {
                            CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = palette.accentOnPrimary)
                        } else {
                            Icon(Icons.AutoMirrored.Rounded.Send, contentDescription = null, modifier = Modifier.size(16.dp))
                        }
                        Spacer(Modifier.width(8.dp))
                        Text(if (isSubmitting) "Sending…" else "Send Feedback", fontSize = 14.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
    }
}
