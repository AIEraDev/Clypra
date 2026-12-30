package com.clypra.mobile.prototype.logic

import java.util.Locale

data class StorageMetrics(
    val draftMb: Double,
    val cacheMb: Double,
    val proxyMb: Double,
    val exportsMb: Double,
    val totalMb: Double,
    val draftFraction: Float,
    val cacheFraction: Float,
    val proxyFraction: Float,
    val exportsFraction: Float
)

private const val BYTES_PER_MB = 1_048_576.0

/** Computes real storage metrics directly from measured disk bytes (zero fake multipliers). */
fun computeRealStorageMetrics(
    draftsAndMediaBytes: Long,
    cacheBytes: Long,
    proxyBytes: Long,
    exportsBytes: Long = 0L
): StorageMetrics {
    val draftMb = draftsAndMediaBytes.coerceAtLeast(0L) / BYTES_PER_MB
    val cacheMb = cacheBytes.coerceAtLeast(0L) / BYTES_PER_MB
    val proxyMb = proxyBytes.coerceAtLeast(0L) / BYTES_PER_MB
    val exportsMb = exportsBytes.coerceAtLeast(0L) / BYTES_PER_MB
    val sum = draftMb + cacheMb + proxyMb + exportsMb
    val denom = sum.coerceAtLeast(0.001)

    fun rawFrac(mb: Double): Float = if (mb > 0.001) (mb / denom).toFloat().coerceIn(0.03f, 1f) else 0f
    val rfDraft = rawFrac(draftMb)
    val rfCache = rawFrac(cacheMb)
    val rfProxy = rawFrac(proxyMb)
    val rfExports = rawFrac(exportsMb)
    val fracSum = rfDraft + rfCache + rfProxy + rfExports
    val norm = if (fracSum > 1f) fracSum else 1f

    return StorageMetrics(
        draftMb = draftMb,
        cacheMb = cacheMb,
        proxyMb = proxyMb,
        exportsMb = exportsMb,
        totalMb = sum,
        draftFraction = rfDraft / norm,
        cacheFraction = rfCache / norm,
        proxyFraction = rfProxy / norm,
        exportsFraction = rfExports / norm
    )
}

fun formatStorageSize(bytes: Long): String {
    val safe = bytes.coerceAtLeast(0L)
    val gb = safe / (1024.0 * 1024.0 * 1024.0)
    if (gb >= 1.0) return String.format(Locale.US, "%.2f GB", gb)
    val mb = safe / BYTES_PER_MB
    if (mb >= 0.1) return String.format(Locale.US, "%.1f MB", mb)
    val kb = safe / 1024.0
    if (kb >= 1.0) return String.format(Locale.US, "%.0f KB", kb)
    if (safe > 0L) return "< 1 KB"
    return "0 KB"
}
