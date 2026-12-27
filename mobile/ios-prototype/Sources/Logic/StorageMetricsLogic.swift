import Foundation

struct StorageMetrics {
    let draftMb: Double
    let cacheMb: Double
    let proxyMb: Double
    let totalMb: Double

    var draftFraction: Double { max(draftMb / totalMb, 0.08) }
    var cacheFraction: Double { cacheMb > 0.01 ? max(cacheMb / totalMb, 0.05) : 0 }
    var proxyFraction: Double { proxyMb > 0.01 ? max(proxyMb / totalMb, 0.05) : 0 }
}

func computeStorageMetrics(
    projectCount: Int,
    cachedItemCount: Int,
    proxyEditingEnabled: Bool
) -> StorageMetrics {
    let draftMb = Double(projectCount) * 4.8
    let cacheMb = Double(cachedItemCount) * 1.4
    let proxyMb = proxyEditingEnabled ? Double(projectCount) * 6.2 : 0.0
    let totalMb = max(draftMb + cacheMb + proxyMb, 0.1)
    return StorageMetrics(
        draftMb: draftMb,
        cacheMb: cacheMb,
        proxyMb: proxyMb,
        totalMb: totalMb
    )
}
