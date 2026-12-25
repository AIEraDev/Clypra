package com.clypra.mobile.prototype.platform

import android.Manifest
import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.util.LruCache
import android.util.Size
import androidx.core.content.ContextCompat
import kotlin.math.abs

enum class GalleryAccessLevel { FULL, PARTIAL, DENIED }

data class DeviceGalleryItem(
    val id: String,
    val uri: Uri,
    val displayName: String,
    val isVideo: Boolean,
    val durationSec: Double,
    val width: Int,
    val height: Int,
    val dateAddedSec: Long
) {
    val formatTag: String
        get() = when {
            isVideo && maxOf(width, height) >= 3800 -> "4K"
            isVideo && maxOf(width, height) >= 1900 -> "HD"
            isVideo -> "VID"
            displayName.endsWith(".png", ignoreCase = true) -> "PNG"
            displayName.endsWith(".webp", ignoreCase = true) -> "WEBP"
            else -> "JPG"
        }

    val aspectLabel: String
        get() {
            if (width <= 0 || height <= 0) return "9:16"
            val r = width.toDouble() / height.toDouble()
            return when {
                abs(r - 16.0 / 9.0) < 0.25 -> "16:9"
                abs(r - 9.0 / 16.0) < 0.2 -> "9:16"
                abs(r - 1.0) < 0.2 -> "1:1"
                r > 2.0 -> "21:9"
                r > 1.15 -> "16:9"
                else -> "9:16"
            }
        }
}

/**
 * Real device MediaStore gallery loader with in-memory thumbnail caching
 * and Android 13 / Android 14+ partial access handling.
 */
object DeviceGalleryRepository {
    private val thumbCache = object : LruCache<String, Bitmap>(96) {}

    fun requiredPermissions(): Array<String> = when {
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE -> arrayOf(
            Manifest.permission.READ_MEDIA_VIDEO,
            Manifest.permission.READ_MEDIA_IMAGES,
            Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED
        )
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU -> arrayOf(
            Manifest.permission.READ_MEDIA_VIDEO,
            Manifest.permission.READ_MEDIA_IMAGES
        )
        else -> arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
    }

    fun checkAccess(context: Context): GalleryAccessLevel {
        val hasVideo = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.READ_MEDIA_VIDEO) == PackageManager.PERMISSION_GRANTED
        val hasImages = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED
        val hasLegacy = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED

        if ((hasVideo && hasImages) || hasLegacy) return GalleryAccessLevel.FULL
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED) == PackageManager.PERMISSION_GRANTED
        ) {
            return GalleryAccessLevel.PARTIAL
        }
        return if (hasVideo || hasImages) GalleryAccessLevel.PARTIAL else GalleryAccessLevel.DENIED
    }

    fun queryRecent(context: Context, limit: Int = 180): List<DeviceGalleryItem> {
        val items = mutableListOf<DeviceGalleryItem>()
        items += queryVideos(context, limit)
        items += queryImages(context, limit)
        return items.sortedByDescending { it.dateAddedSec }.take(limit)
    }

    private fun queryVideos(context: Context, limit: Int): List<DeviceGalleryItem> {
        val out = mutableListOf<DeviceGalleryItem>()
        val projection = arrayOf(
            MediaStore.Video.Media._ID,
            MediaStore.Video.Media.DISPLAY_NAME,
            MediaStore.Video.Media.DURATION,
            MediaStore.Video.Media.WIDTH,
            MediaStore.Video.Media.HEIGHT,
            MediaStore.Video.Media.DATE_ADDED
        )
        runCatching {
            context.contentResolver.query(
                MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                projection,
                null,
                null,
                "${MediaStore.Video.Media.DATE_ADDED} DESC"
            )?.use { cursor ->
                val idCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media._ID)
                val nameCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.DISPLAY_NAME)
                val durCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.DURATION)
                val wCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.WIDTH)
                val hCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.HEIGHT)
                val dateCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.DATE_ADDED)
                while (cursor.moveToNext() && out.size < limit) {
                    val rowId = cursor.getLong(idCol)
                    val uri = ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, rowId)
                    out.add(
                        DeviceGalleryItem(
                            id = "v-$rowId",
                            uri = uri,
                            displayName = cursor.getString(nameCol) ?: "Video_$rowId.mp4",
                            isVideo = true,
                            durationSec = (cursor.getLong(durCol) / 1000.0).coerceAtLeast(0.1),
                            width = cursor.getInt(wCol),
                            height = cursor.getInt(hCol),
                            dateAddedSec = cursor.getLong(dateCol)
                        )
                    )
                }
            }
        }
        return out
    }

    private fun queryImages(context: Context, limit: Int): List<DeviceGalleryItem> {
        val out = mutableListOf<DeviceGalleryItem>()
        val projection = arrayOf(
            MediaStore.Images.Media._ID,
            MediaStore.Images.Media.DISPLAY_NAME,
            MediaStore.Images.Media.WIDTH,
            MediaStore.Images.Media.HEIGHT,
            MediaStore.Images.Media.DATE_ADDED
        )
        runCatching {
            context.contentResolver.query(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                projection,
                null,
                null,
                "${MediaStore.Images.Media.DATE_ADDED} DESC"
            )?.use { cursor ->
                val idCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID)
                val nameCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DISPLAY_NAME)
                val wCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.WIDTH)
                val hCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.HEIGHT)
                val dateCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DATE_ADDED)
                while (cursor.moveToNext() && out.size < limit) {
                    val rowId = cursor.getLong(idCol)
                    val uri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, rowId)
                    out.add(
                        DeviceGalleryItem(
                            id = "i-$rowId",
                            uri = uri,
                            displayName = cursor.getString(nameCol) ?: "Photo_$rowId.jpg",
                            isVideo = false,
                            durationSec = 3.0,
                            width = cursor.getInt(wCol),
                            height = cursor.getInt(hCol),
                            dateAddedSec = cursor.getLong(dateCol)
                        )
                    )
                }
            }
        }
        return out
    }

    fun loadThumbnail(context: Context, item: DeviceGalleryItem): Bitmap? {
        thumbCache.get(item.id)?.let { return it }
        val bmp = runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                context.contentResolver.loadThumbnail(item.uri, Size(240, 240), null)
            } else {
                val rawId = item.id.substringAfter('-').toLongOrNull() ?: return@runCatching null
                @Suppress("DEPRECATION")
                if (item.isVideo) {
                    MediaStore.Video.Thumbnails.getThumbnail(
                        context.contentResolver,
                        rawId,
                        MediaStore.Video.Thumbnails.MINI_KIND,
                        null
                    )
                } else {
                    MediaStore.Images.Thumbnails.getThumbnail(
                        context.contentResolver,
                        rawId,
                        MediaStore.Images.Thumbnails.MINI_KIND,
                        null
                    )
                }
            }
        }.getOrNull()
        if (bmp != null) thumbCache.put(item.id, bmp)
        return bmp
    }

    fun formatDuration(sec: Double): String {
        val total = sec.toInt().coerceAtLeast(0)
        val m = total / 60
        val s = total % 60
        return String.format("%d:%02d", m, s)
    }
}
