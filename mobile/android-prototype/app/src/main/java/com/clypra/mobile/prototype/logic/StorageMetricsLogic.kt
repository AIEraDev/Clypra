package com.clypra.mobile.prototype.logic

data class StorageMetrics(
    val draftMb: Double,
    val cacheMb: Double,
    val proxyMb: Double,
    val totalMb: Double,
    val draftFraction: Float,
    val cacheFraction: Float,
    val proxyFraction: Float
)

fun computeStorageMetrics(
    projectCount: Int,
    cachedItemCount: Int,
    proxyEditingEnabled: Boolean
): StorageMetrics {
    val draftMb = projectCount * 4.8
    val cacheMb = cachedItemCount * 1.4
    val proxyMb = if (proxyEditingEnabled) projectCount * 6.2 else 0.0
    val totalMb = (draftMb + cacheMb + proxyMb).coerceAtLeast(0.1)
    return StorageMetrics(
        draftMb = draftMb,
        cacheMb = cacheMb,
        proxyMb = proxyMb,
        totalMb = totalMb,
        draftFraction = (draftMb / totalMb).toFloat().coerceAtLeast(0.08f),
        cacheFraction = if (cacheMb > 0.01) (cacheMb / totalMb).toFloat().coerceAtLeast(0.05f) else 0f,
        proxyFraction = if (proxyMb > 0.01) (proxyMb / totalMb).toFloat().coerceAtLeast(0.05f) else 0f
    )
}
