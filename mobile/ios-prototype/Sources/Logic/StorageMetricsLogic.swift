import Foundation

struct StorageMetrics: Equatable {
    let draftMb: Double
    let cacheMb: Double
    let proxyMb: Double
    let exportsMb: Double
    let totalMb: Double
    let draftFraction: Double
    let cacheFraction: Double
    let proxyFraction: Double
    let exportsFraction: Double
}

private let bytesPerMb = 1_048_576.0

/// Computes real storage metrics directly from measured disk bytes (zero fake multipliers).
func computeRealStorageMetrics(
    draftsAndMediaBytes: Int64,
    cacheBytes: Int64,
    proxyBytes: Int64,
    exportsBytes: Int64 = 0
) -> StorageMetrics {
    let draftMb = Double(max(0, draftsAndMediaBytes)) / bytesPerMb
    let cacheMb = Double(max(0, cacheBytes)) / bytesPerMb
    let proxyMb = Double(max(0, proxyBytes)) / bytesPerMb
    let exportsMb = Double(max(0, exportsBytes)) / bytesPerMb
    let sum = draftMb + cacheMb + proxyMb + exportsMb
    let denom = max(sum, 0.001)

    func frac(_ mb: Double) -> Double {
        mb > 0.001 ? min(max(mb / denom, 0.03), 1.0) : 0
    }

    return StorageMetrics(
        draftMb: draftMb,
        cacheMb: cacheMb,
        proxyMb: proxyMb,
        exportsMb: exportsMb,
        totalMb: sum,
        draftFraction: frac(draftMb),
        cacheFraction: frac(cacheMb),
        proxyFraction: frac(proxyMb),
        exportsFraction: frac(exportsMb)
    )
}

func formatStorageSize(_ bytes: Int64) -> String {
    let safe = max(0, bytes)
    let gb = Double(safe) / (1024.0 * 1024.0 * 1024.0)
    if gb >= 1.0 { return String(format: "%.2f GB", gb) }
    let mb = Double(safe) / bytesPerMb
    if mb >= 0.1 { return String(format: "%.1f MB", mb) }
    let kb = Double(safe) / 1024.0
    if kb >= 1.0 { return String(format: "%.0f KB", kb) }
    return "0 KB"
}
