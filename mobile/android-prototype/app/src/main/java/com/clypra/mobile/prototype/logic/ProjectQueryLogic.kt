package com.clypra.mobile.prototype.logic

import com.clypra.mobile.prototype.model.Project

enum class ProjectFilter(val label: String) {
    ALL("All"),
    VERTICAL("9:16"),
    WIDE("16:9"),
    MISSING("Missing")
}

data class ProjectQueryStats(
    val draftCount: Int,
    val totalDurationSec: Double,
    val missingClipCount: Int
)

fun filterAndSortProjects(
    projects: List<Project>,
    searchQuery: String,
    activeFilter: ProjectFilter,
    sortByName: Boolean
): List<Project> {
    val filtered = projects.filter { project ->
        val matchQuery = searchQuery.isBlank() || project.name.contains(searchQuery, ignoreCase = true)
        val matchFilter = when (activeFilter) {
            ProjectFilter.ALL -> true
            ProjectFilter.VERTICAL -> project.aspectRatio == "9:16"
            ProjectFilter.WIDE -> project.aspectRatio == "16:9"
            ProjectFilter.MISSING -> project.missingAssetCount > 0
        }
        matchQuery && matchFilter
    }
    return if (sortByName) {
        filtered.sortedBy { it.name.lowercase() }
    } else {
        filtered.sortedByDescending { it.updatedAtEpochMs ?: 0L }
    }
}

fun computeProjectStats(projects: List<Project>): ProjectQueryStats = ProjectQueryStats(
    draftCount = projects.size,
    totalDurationSec = projects.sumOf { it.totalDurationSec },
    missingClipCount = projects.sumOf { it.missingAssetCount }
)

fun formatProjectSummaryLine(stats: ProjectQueryStats, formattedDuration: String): String = buildList {
    add(if (stats.draftCount == 1) "1 draft" else "${stats.draftCount} drafts")
    add("$formattedDuration total")
    if (stats.missingClipCount > 0) {
        add(if (stats.missingClipCount == 1) "1 missing" else "${stats.missingClipCount} missing")
    }
}.joinToString(" · ")
