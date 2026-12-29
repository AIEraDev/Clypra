package com.clypra.mobile.prototype.platform

import android.content.Context
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import android.webkit.MimeTypeMap
import com.clypra.mobile.prototype.model.MediaAsset
import com.clypra.mobile.prototype.model.MediaKind
import java.io.File
import java.util.UUID
import kotlin.math.abs

/**
 * Copies picked `content://` or shared `file://` device media into app-private storage
 * so Rust FFmpeg receives a real POSIX path, and probes real duration/dimensions/aspect ratio.
 */
object RealMediaImporter {
    private const val TAG = "RealMediaImporter"
    private val HEX_HASH_REGEX = Regex("^[a-fA-F0-9]{16,}$")
    private val NUMERIC_ID_REGEX = Regex("^\\d{6,}$")

    fun suggestProjectName(rawName: String?, kind: MediaKind): String {
        val fallback = when (kind) {
            MediaKind.VIDEO -> "Shared Video"
            MediaKind.IMAGE -> "Shared Photo"
            MediaKind.AUDIO -> "Shared Audio"
        }
        val stem = rawName
            ?.substringBeforeLast('.')
            ?.replace(Regex("[_\\-]+"), " ")
            ?.replace(Regex("\\s+"), " ")
            ?.trim()
            .orEmpty()
        if (stem.isEmpty()) return fallback
        val compact = stem.replace(" ", "")
        if (HEX_HASH_REGEX.matches(compact) || NUMERIC_ID_REGEX.matches(compact)) {
            return fallback
        }
        if (stem.startsWith("Imported ", ignoreCase = true) && stem.length <= 16) {
            return fallback
        }
        return if (stem.length > 32) stem.take(32).trimEnd() else stem
    }

    fun importUris(context: Context, uris: List<Uri>): List<MediaAsset> {
        val mediaDir = File(context.filesDir, "media").apply { mkdirs() }
        val results = mutableListOf<MediaAsset>()
        val uniqueUris = uris.distinct()

        for (uri in uniqueUris) {
            val scheme = uri.scheme?.lowercase().orEmpty()
            if (scheme != "content" && scheme != "file") {
                Log.w(TAG, "Skipping unsupported URI scheme: $scheme")
                continue
            }
            var outFile: File? = null
            runCatching {
                val resolver = context.contentResolver
                val mime = resolver.getType(uri).orEmpty()
                val displayName = queryDisplayName(context, uri)
                    ?: uri.lastPathSegment?.substringAfterLast('/')?.takeIf { it.isNotBlank() }
                    ?: "Imported_${UUID.randomUUID().toString().take(6)}"
                val extFromMime = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
                val ext = (extFromMime ?: displayName.substringAfterLast('.', missingDelimiterValue = "mp4"))
                    .lowercase()
                    .filter { it.isLetterOrDigit() }
                    .ifBlank { "mp4" }

                val kind = when {
                    mime.startsWith("image/") || ext in setOf("jpg", "jpeg", "png", "webp", "heic", "heif") -> MediaKind.IMAGE
                    mime.startsWith("audio/") || ext in setOf("mp3", "wav", "m4a", "aac", "ogg", "flac") -> MediaKind.AUDIO
                    mime.startsWith("video/") || ext in setOf("mp4", "mov", "m4v", "webm", "mkv", "avi", "3gp") -> MediaKind.VIDEO
                    else -> {
                        Log.w(TAG, "Skipping unsupported media MIME='$mime' ext='$ext' for $uri")
                        return@runCatching
                    }
                }

                val safeBase = UUID.randomUUID().toString().replace("-", "").take(12)
                val dest = File(mediaDir, "${safeBase}.$ext")
                outFile = dest
                val inputStream = resolver.openInputStream(uri)
                    ?: run {
                        Log.w(TAG, "openInputStream returned null for $uri")
                        return@runCatching
                    }
                inputStream.use { input ->
                    dest.outputStream().use { output ->
                        input.copyTo(output)
                    }
                }
                if (!dest.exists() || dest.length() <= 0L) {
                    dest.delete()
                    Log.w(TAG, "Copied file was empty for $uri")
                    return@runCatching
                }

                val (durationSec, aspectLabel) = when (kind) {
                    MediaKind.IMAGE -> {
                        val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                        BitmapFactory.decodeFile(dest.absolutePath, opts)
                        3.0 to classifyAspect(opts.outWidth, opts.outHeight)
                    }
                    MediaKind.VIDEO -> probeVideo(dest)
                    MediaKind.AUDIO -> probeAudioDuration(dest) to "Audio"
                }

                val seed = when (kind) {
                    MediaKind.VIDEO -> 0xFF28557A
                    MediaKind.IMAGE -> 0xFF5D4B7A
                    MediaKind.AUDIO -> 0xFF2A6B5C
                }

                results.add(
                    MediaAsset(
                        id = dest.absolutePath,
                        name = displayName,
                        kind = kind,
                        durationSec = durationSec.coerceAtLeast(0.5),
                        aspectLabel = aspectLabel,
                        colorSeedHex = seed,
                        isCorrupt = false
                    )
                )
            }.onFailure { err ->
                // Always delete incomplete/partial copies on failure so corrupt media never leaks in filesDir/media.
                outFile?.let { if (it.exists()) it.delete() }
                Log.w(TAG, "Failed to import URI $uri: ${err.message}")
            }
        }
        return results
    }

    private fun probeVideo(file: File): Pair<Double, String> {
        val retriever = MediaMetadataRetriever()
        return try {
            retriever.setDataSource(file.absolutePath)
            val durMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 5000L
            val w = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 1080
            val h = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 1920
            val rot = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
            val effW = if (rot == 90 || rot == 270) h else w
            val effH = if (rot == 90 || rot == 270) w else h
            (durMs / 1000.0) to classifyAspect(effW, effH)
        } catch (_: Exception) {
            5.0 to "9:16"
        } finally {
            runCatching { retriever.release() }
        }
    }

    private fun probeAudioDuration(file: File): Double {
        val retriever = MediaMetadataRetriever()
        return try {
            retriever.setDataSource(file.absolutePath)
            val durMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 10000L
            durMs / 1000.0
        } catch (_: Exception) {
            10.0
        } finally {
            runCatching { retriever.release() }
        }
    }

    private fun classifyAspect(w: Int, h: Int): String {
        if (w <= 0 || h <= 0) return "9:16"
        val r = w.toDouble() / h.toDouble()
        return when {
            abs(r - 16.0 / 9.0) < 0.25 -> "16:9"
            abs(r - 9.0 / 16.0) < 0.2 -> "9:16"
            abs(r - 1.0) < 0.2 -> "1:1"
            r > 2.0 -> "21:9"
            r > 1.15 -> "16:9"
            else -> "9:16"
        }
    }

    private fun queryDisplayName(context: Context, uri: Uri): String? {
        return runCatching {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) c.getString(0) else null
            }
        }.getOrNull()
    }
}
