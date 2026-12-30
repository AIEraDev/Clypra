import Foundation

enum ProjectFilterOption: String, CaseIterable {
    case all = "All"
    case vertical = "9:16"
    case wide = "16:9"
    case missing = "Missing"
}

struct ProjectQueryStats {
    let draftCount: Int
    let totalDurationSec: Double
    let missingClipCount: Int
}

func filterAndSortProjects(
    _ projects: [Project],
    filter: ProjectFilterOption,
    sortByName: Bool,
    searchQuery: String = ""
) -> [Project] {
    let q = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let filtered = projects.filter { pr in
        let matchesFilter: Bool = switch filter {
        case .all: true
        case .vertical: pr.aspectRatio == "9:16"
        case .wide: pr.aspectRatio == "16:9"
        case .missing: pr.missingAssetCount > 0
        }
        if !matchesFilter { return false }
        if q.isEmpty { return true }
        return pr.name.lowercased().contains(q) || pr.aspectRatio.lowercased().contains(q)
    }
    if sortByName {
        return filtered.sorted { $0.name.lowercased() < $1.name.lowercased() }
    }
    return filtered.sorted { a, b in
        let ta = a.updatedAtEpochMs ?? 0
        let tb = b.updatedAtEpochMs ?? 0
        if ta != tb { return ta > tb }
        return false
    }
}

func computeProjectStats(_ projects: [Project]) -> ProjectQueryStats {
    ProjectQueryStats(
        draftCount: projects.count,
        totalDurationSec: projects.reduce(0.0) { $0 + $1.totalDurationSec },
        missingClipCount: projects.reduce(0) { $0 + $1.missingAssetCount }
    )
}

func formatProjectSummaryLine(_ stats: ProjectQueryStats, formattedDuration: String) -> String {
    let draftsPart = stats.draftCount == 1 ? "1 draft" : "\(stats.draftCount) drafts"
    let missingPart = stats.missingClipCount > 0 ? " · \(stats.missingClipCount) missing" : ""
    return "\(draftsPart) · \(formattedDuration) total\(missingPart)"
}
