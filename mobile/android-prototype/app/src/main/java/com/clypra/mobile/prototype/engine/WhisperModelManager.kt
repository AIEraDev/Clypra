package com.clypra.mobile.prototype.engine

import android.content.Context
import com.clypra.mobile.app.ClypraEngine
import com.clypra.mobile.prototype.model.Clip
import com.clypra.mobile.prototype.model.SubtitleCue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.max

data class WhisperModelSpec(
    val id: String,
    val fileName: String,
    val label: String,
    val subtitle: String,
    val approxMB: Int,
    val url: String,
    val sha256: String
)

object WhisperModelCatalog {
    val models: List<WhisperModelSpec> = listOf(
        WhisperModelSpec(
            id = "tiny",
            fileName = "ggml-tiny.bin",
            label = "Tiny (Fast)",
            subtitle = "Best for mobile speed · ~75 MB",
            approxMB = 75,
            url = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin",
            sha256 = "be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21"
        ),
        WhisperModelSpec(
            id = "base",
            fileName = "ggml-base.bin",
            label = "Base (Accurate)",
            subtitle = "Better punctuation · ~142 MB",
            approxMB = 142,
            url = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
            sha256 = "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe"
        )
    )

    fun spec(id: String): WhisperModelSpec? = models.firstOrNull { it.id == id }

    fun parseSegmentsJson(json: String, timelineOffsetSec: Double): List<SubtitleCue> {
        val trimmed = json.trim()
        if (!trimmed.startsWith("[")) return emptyList()
        return runCatching {
            val arr = JSONArray(trimmed)
            buildList {
                for (i in 0 until arr.length()) {
                    val o = arr.getJSONObject(i)
                    val txt = o.optString("text", "").trim()
                    if (txt.isEmpty()) continue
                    val rawStart = o.optDouble("startSec", 0.0)
                    val rawEnd = o.optDouble("endSec", rawStart + 0.5)
                    val s = max(0.0, timelineOffsetSec + rawStart)
                    val e = max(s + 0.08, timelineOffsetSec + rawEnd)
                    val wordsArr = o.optJSONArray("words")
                    val relWords = if (wordsArr != null && wordsArr.length() > 0) {
                        buildList {
                            for (wi in 0 until wordsArr.length()) {
                                val wo = wordsArr.optJSONObject(wi) ?: continue
                                val wt = wo.optString("word", "").trim()
                                if (wt.isEmpty()) continue
                                val ws = max(0.0, wo.optDouble("startSec", rawStart) - rawStart)
                                val we = max(ws + 0.04, wo.optDouble("endSec", rawStart + 0.08) - rawStart)
                                add(com.clypra.mobile.prototype.model.CaptionWordTiming(wt, ws, we))
                            }
                        }.takeIf { it.isNotEmpty() }
                    } else null
                    add(SubtitleCue("wh-$i", s, e, txt, relWords))
                }
            }
        }.getOrElse { emptyList() }
    }
}

object WhisperModelManager {
    private const val MIN_BYTES = 10L * 1024L * 1024L
    private val cancelFlag = AtomicBoolean(false)

    fun modelsDir(context: Context): File =
        File(context.filesDir, "models/whisper").apply { mkdirs() }

    fun modelFile(context: Context, spec: WhisperModelSpec): File =
        File(modelsDir(context), spec.fileName)

    fun isInstalled(context: Context, modelId: String): Boolean {
        val spec = WhisperModelCatalog.spec(modelId) ?: return false
        val f = modelFile(context, spec)
        return f.exists() && f.isFile && f.length() > MIN_BYTES
    }

    fun installedBytesLabel(context: Context, modelId: String): String? {
        val spec = WhisperModelCatalog.spec(modelId) ?: return null
        val f = modelFile(context, spec)
        if (!f.exists() || f.length() <= 0L) return null
        return String.format(Locale.US, "%.0f MB", f.length() / 1_048_576.0)
    }

    fun deleteModel(context: Context, modelId: String) {
        val spec = WhisperModelCatalog.spec(modelId) ?: return
        modelFile(context, spec).delete()
    }

    fun cancelDownload() {
        cancelFlag.set(true)
    }

    suspend fun downloadModel(
        context: Context,
        modelId: String,
        onProgress: (Float, String) -> Unit
    ): Result<File> = withContext(Dispatchers.IO) {
        val spec = WhisperModelCatalog.spec(modelId)
            ?: return@withContext Result.failure(IllegalArgumentException("Unknown model: $modelId"))
        cancelFlag.set(false)
        val dest = modelFile(context, spec)
        val part = File(modelsDir(context), "${spec.fileName}.part")
        var conn: HttpURLConnection? = null
        try {
            part.delete()
            conn = (URL(spec.url).openConnection() as HttpURLConnection).apply {
                connectTimeout = 20_000
                readTimeout = 60_000
                instanceFollowRedirects = true
            }
            if (conn.responseCode !in 200..299) {
                return@withContext Result.failure(RuntimeException("Server returned HTTP ${conn.responseCode}"))
            }
            val total = conn.contentLengthLong.coerceAtLeast(0L)
            val digest = MessageDigest.getInstance("SHA-256")
            var written = 0L
            conn.inputStream.use { inp ->
                FileOutputStream(part).use { out ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        if (cancelFlag.get()) {
                            part.delete()
                            return@withContext Result.failure(RuntimeException("Download cancelled"))
                        }
                        val n = inp.read(buf)
                        if (n <= 0) break
                        out.write(buf, 0, n)
                        digest.update(buf, 0, n)
                        written += n
                        val pct = if (total > 0L) (written.toFloat() / total.toFloat()).coerceIn(0f, 0.99f) else 0f
                        val label = if (total > 0L) {
                            String.format(Locale.US, "%.0f / %.0f MB", written / 1_048_576.0, total / 1_048_576.0)
                        } else {
                            String.format(Locale.US, "%.0f MB", written / 1_048_576.0)
                        }
                        onProgress(pct, label)
                    }
                }
            }
            val hex = digest.digest().joinToString("") { "%02x".format(it) }
            if (!hex.equals(spec.sha256, ignoreCase = true)) {
                part.delete()
                return@withContext Result.failure(RuntimeException("Download checksum mismatch — please retry."))
            }
            if (dest.exists()) dest.delete()
            if (!part.renameTo(dest)) {
                part.copyTo(dest, overwrite = true)
                part.delete()
            }
            onProgress(1f, "Ready")
            Result.success(dest)
        } catch (t: Throwable) {
            part.delete()
            Result.failure(t)
        } finally {
            conn?.disconnect()
        }
    }

    fun cancelTranscription() {
        cancelFlag.set(true)
        ClypraEngine().cancelTranscribe()
    }

    suspend fun transcribe(
        context: Context,
        modelId: String,
        clip: Clip,
        language: String? = null
    ): Result<List<SubtitleCue>> = withContext(Dispatchers.IO) {
        val spec = WhisperModelCatalog.spec(modelId)
            ?: return@withContext Result.failure(IllegalArgumentException("Unknown model"))
        val model = modelFile(context, spec)
        if (!isInstalled(context, modelId)) {
            return@withContext Result.failure(IllegalStateException("Download the Whisper model first."))
        }
        val mediaPath = clip.mediaAssetId
            ?: return@withContext Result.failure(IllegalStateException("Selected clip has no media file."))
        val raw = ClypraEngine().transcribeJson(
            modelPath = model.absolutePath,
            mediaPath = mediaPath,
            startSecs = clip.trimStartSec,
            durationSecs = clip.durationSec.coerceAtLeast(0.5),
            language = language
        ) ?: return@withContext Result.failure(IllegalStateException("Transcription engine unavailable."))
        if (!raw.trimStart().startsWith("[")) {
            return@withContext Result.failure(RuntimeException(raw))
        }
        val cues = WhisperModelCatalog.parseSegmentsJson(raw, clip.startTimeSec)
        if (cues.isEmpty()) {
            return@withContext Result.failure(IllegalStateException("No speech detected in this clip."))
        }
        Result.success(cues)
    }
}
