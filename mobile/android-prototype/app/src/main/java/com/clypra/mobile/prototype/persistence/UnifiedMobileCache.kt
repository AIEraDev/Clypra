package com.clypra.mobile.prototype.persistence

import android.content.Context
import java.io.File
import java.util.concurrent.Executors

data class RealStorageSnapshot(
    val draftsAndMediaBytes: Long,
    val exportsBytes: Long,
    val cacheBytes: Long,
    val cacheFileCount: Int,
    val proxyBytes: Long
) {
    val totalBytes: Long get() = draftsAndMediaBytes + exportsBytes + cacheBytes + proxyBytes
}

data class CacheClearResult(
    val clearedFiles: Int,
    val freedBytes: Long
)

/**
 * Unified mobile disk cache manager matching Desktop's Two-Pillar discipline:
 * - Real byte accounting across all user & regenerable directories (zero fake multipliers).
 * - Per-namespace LRU eviction (oldest mtime first) with strict byte budgets.
 * - Quarantine cleanup of stale `.tmp` / zero-byte corrupt files.
 * - `clearRegenerableCaches()` wipes every regenerable cache while strictly preserving
 *   user media, exports, project JSON state, and thumbnails.
 */
object UnifiedMobileCache {
    private const val MB = 1024L * 1024L

    private data class CacheBucket(val name: String, val inCacheDir: Boolean, val budgetBytes: Long)

    private val regenerableBuckets = listOf(
        CacheBucket("image_rgba_cache", inCacheDir = false, budgetBytes = 128L * MB),
        CacheBucket("text_fx_cache", inCacheDir = false, budgetBytes = 64L * MB),
        CacheBucket("catalog_cache", inCacheDir = false, budgetBytes = 32L * MB),
        CacheBucket("stickers_cache", inCacheDir = false, budgetBytes = 32L * MB),
        CacheBucket("thumb_cache", inCacheDir = true, budgetBytes = 64L * MB)
    )

    private val executor = Executors.newSingleThreadExecutor()

    private fun dirFor(context: Context, bucket: CacheBucket): File =
        File(if (bucket.inCacheDir) context.cacheDir else context.filesDir, bucket.name)

    fun scan(context: Context): RealStorageSnapshot {
        val filesDir = context.filesDir
        val draftsAndMediaBytes =
            fileSize(File(filesDir, "clypra_state.json")) +
                fileSize(File(filesDir, "clypra_state.json.bak")) +
                fileSize(File(filesDir, "clypra_text_library.json")) +
                fileSize(File(filesDir, "clypra_text_library.json.bak")) +
                dirBytes(File(filesDir, "media")) +
                dirBytes(File(filesDir, "luts")) +
                dirBytes(File(filesDir, "models/whisper")) +
                dirBytes(File(filesDir, "project_thumbs"))
        val exportsBytes = dirBytes(File(filesDir, "exports"))
        val proxyBytes = dirBytes(File(filesDir, "proxies"))

        var cacheBytes = dirBytes(File(filesDir, "dev_logs"))
        var cacheFiles = dirStats(File(filesDir, "dev_logs")).second
        for (bucket in regenerableBuckets) {
            val (b, n) = dirStats(dirFor(context, bucket))
            cacheBytes += b
            cacheFiles += n
        }

        return RealStorageSnapshot(
            draftsAndMediaBytes = draftsAndMediaBytes,
            exportsBytes = exportsBytes,
            cacheBytes = cacheBytes,
            cacheFileCount = cacheFiles,
            proxyBytes = proxyBytes
        )
    }

    /** Runs non-blocking LRU eviction & orphan `.tmp`/0-byte quarantine on app startup. */
    fun enforceBudgetsAsync(context: Context) {
        val appCtx = context.applicationContext
        executor.execute {
            val nowMs = System.currentTimeMillis()
            val staleCutoffMs = nowMs - 3_600_000L
            for (bucket in regenerableBuckets) {
                evictDirectoryLru(
                    dir = dirFor(appCtx, bucket),
                    budgetBytes = bucket.budgetBytes,
                    staleTempCutoffMs = staleCutoffMs
                )
            }
            // Cap preview-only proxies (observed growing past 1.9 GB on device) and clean orphan .tmp.mp4 files.
            evictDirectoryLru(
                dir = File(appCtx.filesDir, "proxies"),
                budgetBytes = 512L * MB,
                staleTempCutoffMs = staleCutoffMs
            )
            // Sweep stale LocalSend handoff manifests older than 1 hour from cacheDir.
            appCtx.cacheDir.listFiles { f ->
                f.isFile && f.name.endsWith(".clypra.json") && f.lastModified() < staleCutoffMs
            }?.forEach { stale -> runCatching { stale.delete() } }
            // Sweep orphan export temp files off the main UI thread (moved from MainActivity.onCreate).
            runCatching {
                com.clypra.mobile.prototype.engine.VideoExportEngine.cleanupOrphans(appCtx, olderThanMs = 3_600_000L)
            }
        }
    }

    /**
     * Pure, unit-testable LRU eviction: removes zero-byte / stale `.tmp` files first,
     * then deletes oldest-modified files until total size <= `budgetBytes`.
     */
    fun evictDirectoryLru(dir: File, budgetBytes: Long, staleTempCutoffMs: Long): Int {
        if (!dir.exists() || !dir.isDirectory) return 0
        var removed = 0
        val kept = mutableListOf<File>()
        dir.walkTopDown().filter { it.isFile }.forEach { f ->
            val len = f.length()
            val isStale = f.lastModified() < staleTempCutoffMs
            val isStaleZeroByte = len == 0L && isStale
            val isStaleTmp = (f.name.endsWith(".tmp") || f.name.contains(".tmp.")) && isStale
            if (isStaleZeroByte || isStaleTmp) {
                if (runCatching { f.delete() }.getOrDefault(false)) removed++
            } else {
                kept.add(f)
            }
        }
        var total = kept.sumOf { it.length() }
        if (total <= budgetBytes) return removed

        kept.sortBy { it.lastModified() }
        for (f in kept) {
            if (total <= budgetBytes) break
            val len = f.length()
            if (runCatching { f.delete() }.getOrDefault(false)) {
                total -= len
                removed++
            }
        }
        return removed
    }

    /** Wipes all regenerable cache buckets (and proxies when requested), preserving user data. */
    fun clearRegenerableCaches(context: Context, includeProxies: Boolean = true): CacheClearResult {
        var cleared = 0
        var freed = 0L
        for (bucket in regenerableBuckets) {
            val dir = dirFor(context, bucket)
            dir.walkBottomUp().filter { it.isFile }.forEach { f ->
                val len = f.length()
                if (runCatching { f.delete() }.getOrDefault(false)) {
                    cleared++
                    freed += len
                }
            }
        }
        if (includeProxies) {
            val res = clearProxies(context)
            cleared += res.clearedFiles
            freed += res.freedBytes
        }
        // Clear matching in-memory bitmap caches so stale frames are not served after disk wipe.
        runCatching { com.clypra.mobile.prototype.engine.StudioTextEffectRenderer.clearAllRamCaches() }
        runCatching { com.clypra.mobile.prototype.engine.ImageRgbaCache.clearAll(context) }
        runCatching { com.clypra.mobile.prototype.ui.components.ProjectThumbnailService.clearMemoryCache() }
        runCatching { com.clypra.mobile.prototype.ui.components.StudioThumbnailLoader.clearCache() }
        return CacheClearResult(clearedFiles = cleared, freedBytes = freed)
    }

    /** Wipes only generated proxy files (preserving caches, media, and exports). */
    fun clearProxies(context: Context): CacheClearResult =
        wipeDirectory(File(context.filesDir, "proxies"))

    /** Wipes only internal app export copies (videos already saved to Movies/Clypra stay untouched). */
    fun clearExports(context: Context): CacheClearResult =
        wipeDirectory(File(context.filesDir, "exports"))

    private fun wipeDirectory(dir: File): CacheClearResult {
        var cleared = 0
        var freed = 0L
        dir.walkBottomUp().filter { it.isFile }.forEach { f ->
            val len = f.length()
            if (runCatching { f.delete() }.getOrDefault(false)) {
                cleared++
                freed += len
            }
        }
        return CacheClearResult(clearedFiles = cleared, freedBytes = freed)
    }

    private fun fileSize(file: File): Long = if (file.exists() && file.isFile) file.length() else 0L

    private fun dirBytes(dir: File): Long = dirStats(dir).first

    private fun dirStats(dir: File): Pair<Long, Int> {
        if (!dir.exists() || !dir.isDirectory) return 0L to 0
        var bytes = 0L
        var count = 0
        dir.walkTopDown().filter { it.isFile }.forEach { f ->
            bytes += f.length()
            count++
        }
        return bytes to count
    }
}
