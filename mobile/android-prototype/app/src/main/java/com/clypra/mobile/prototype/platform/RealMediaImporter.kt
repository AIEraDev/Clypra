package com.clypra.mobile.prototype.platform

import android.content.Context
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import com.clypra.mobile.prototype.model.MediaAsset
import com.clypra.mobile.prototype.model.MediaKind
import java.io.File
import java.util.UUID
import kotlin.math.abs

/**
 * Copies picked `content://` device media into app-private storage so Rust FFmpeg
 * receives a real POSIX path, and probes real duration/dimensions/aspect ratio.
 */
object RealMediaImporter {
    fun importUris(context: Context, uris: List<Uri>): List<MediaAsset> {
        val mediaDir = File(context.filesDir, "media").apply { mkdirs() }
        val results = mutableListOf<MediaAsset>()

        for (uri in uris) {
            runCatching {
                val resolver = context.contentResolver
                val mime = resolver.getType(uri).orEmpty()
                val displayName = queryDisplayName(context, uri) ?: "Imported_${UUID.randomUUID().toString().take(6)}"
                val extFromMime = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
                val ext = extFromMime ?: displayName.substringAfterLast('.', missingDelimiterValue = "mp4").lowercase()

                val kind = when {
                    mime.startsWith("image/") || ext in setOf("jpg", "jpeg", "png", "webp", "heic") -> MediaKind.IMAGE
                    mime.startsWith("audio/") || ext in setOf("mp3", "wav", "m4a", "aac", "ogg", "flac") -> MediaKind.AUDIO
                    else -> MediaKind.VIDEO
                }

                val safeBase = UUID.randomUUID().toString().replace("-", "").take(12)
                val outFile = File(mediaDir, "${safeBase}.$ext")
                resolver.openInputStream(uri)?.use { input ->
                    outFile.outputStream().use { output ->
                        input.copyTo(output)
                    }
                } ?: return@runCatching

                val (durationSec, aspectLabel) = when (kind) {
                    MediaKind.IMAGE -> {
                        val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                        BitmapFactory.decodeFile(outFile.absolutePath, opts)
                        3.0 to classifyAspect(opts.outWidth, opts.outHeight)
                    }
                    MediaKind.VIDEO -> probeVideo(outFile)
                    MediaKind.AUDIO -> probeAudioDuration(outFile) to "Audio"
                }

                val seed = when (kind) {
                    MediaKind.VIDEO -> 0xFF28557A
                    MediaKind.IMAGE -> 0xFF5D4B7A
                    MediaKind.AUDIO -> 0xFF2A6B5C
                }

                results.add(
                    MediaAsset(
                        id = outFile.absolutePath,
                        name = displayName,
                        kind = kind,
                        durationSec = durationSec.coerceAtLeast(0.5),
                        aspectLabel = aspectLabel,
                        colorSeedHex = seed,
                        isCorrupt = false
                    )
                )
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
