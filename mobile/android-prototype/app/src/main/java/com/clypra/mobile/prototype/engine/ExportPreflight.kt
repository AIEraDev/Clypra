package com.clypra.mobile.prototype.engine

import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.model.ExportConfig
import com.clypra.mobile.prototype.model.Project
import java.io.File
import java.util.Locale
import kotlin.math.max
import kotlin.math.roundToLong

/**
 * Structured, machine-readable export failure / pre-flight codes shared across iOS & Android.
 */
enum class ExportErrorCode(val code: String, val recommendedAction: String) {
    EMPTY_TIMELINE("EXP-EMPTY-001", "Add Clips"),
    MISSING_MEDIA("EXP-MEDIA-002", "Review Missing Clips"),
    LOW_DISK_SPACE("EXP-DISK-001", "Try 720p"),
    UNSUPPORTED_CODEC("EXP-CODEC-003", "Retry at 1080p"),
    MUX_OR_INTEGRITY("EXP-MUX-004", "Retry at 1080p"),
    PERMISSION_DENIED("EXP-PERM-005", "Share MP4"),
    CANCELLED("EXP-CANCEL-006", "Export Settings"),
    UNKNOWN("EXP-UNKNOWN-007", "Retry Export");

    companion object {
        fun fromCode(raw: String): ExportErrorCode =
            entries.firstOrNull { it.code == raw } ?: UNKNOWN
    }
}

enum class ExportIssueSeverity { WARN, BLOCK }

data class ExportPreflightIssue(
    val id: String,
    val severity: ExportIssueSeverity,
    val code: ExportErrorCode,
    val title: String,
    val detail: String,
    val clipIds: List<String> = emptyList()
)

data class ExportDeviceSnapshot(
    val freeBytes: Long,
    val batteryPercent: Int, // -1 when unknown
    val isCharging: Boolean,
    val isThermalThrottled: Boolean,
    val supports4k60: Boolean,
    val supportsHevc: Boolean,
    val isOnline: Boolean,
    val osLabel: String,
    val deviceLabel: String
)

data class ExportPreflightReport(
    val blockers: List<ExportPreflightIssue>,
    val warnings: List<ExportPreflightIssue>,
    val verifiedAssetCount: Int,
    val missingClipNames: List<String>,
    val freeBytes: Long,
    val estimatedBytes: Long,
    val requiredBytes: Long
) {
    val canExport: Boolean get() = blockers.isEmpty()
    val isClean: Boolean get() = blockers.isEmpty() && warnings.isEmpty()
}

data class ExportSourceProfile(
    val maxShortSidePx: Int,
    val maxFps: Int,
    val videoCount: Int,
    val imageCount: Int
) {
    val resolutionTier: String
        get() = when {
            maxShortSidePx >= 2000 -> "4K"
            maxShortSidePx >= 950 -> "1080p"
            maxShortSidePx > 0 -> "720p"
            else -> "1080p"
        }

    val displayLabel: String
        get() = when {
            videoCount == 0 && imageCount == 0 -> "Graphics / Text"
            videoCount == 0 -> "Images ($resolutionTier)"
            else -> if (maxFps > 0) "$resolutionTier · ${maxFps}fps" else resolutionTier
        }
}

data class ExportRecommendation(
    val resolution: String,
    val fps: Int,
    val quality: String,
    val reason: String
)

/**
 * Pure, unit-testable pre-flight checker, bitrate/size estimator, orphan temp cleaner,
 * and privacy-scrubbed diagnostics builder (zero Android framework dependency).
 */
object ExportPreflight {
    const val MIN_STORAGE_HEADROOM_BYTES: Long = 100L * 1024L * 1024L // 100 MB safety margin

    /** Single source of truth for video target bitrate (Mbps) shared by UI and MediaCodec. */
    fun targetVideoBitrateMbps(config: ExportConfig): Double {
        val base = when (config.resolution) {
            "4K" -> 30.0
            "1080p" -> 11.5
            else -> 5.0
        }
        val fpsMult = when {
            config.fps >= 50 -> 1.4
            config.fps <= 25 -> 0.9
            else -> 1.0
        }
        val qMult = when (config.quality) {
            "Master" -> 1.45
            "Balanced" -> 0.72
            else -> 1.0
        }
        val codecMult = if (config.codec.lowercase(Locale.US) == "hevc") 0.68 else 1.0
        return max(1.5, base * fpsMult * qMult * codecMult)
    }

    fun estimateSizeBytes(project: Project?, config: ExportConfig): Long {
        val dur = max(0.5, project?.totalDurationSec ?: 1.0)
        val videoMbps = targetVideoBitrateMbps(config)
        val audioMbps = 0.192
        val bytes = (dur * (videoMbps + audioMbps) * 1_000_000.0) / 8.0
        return max(200_000L, bytes.roundToLong())
    }

    fun estimateSizeMb(project: Project?, config: ExportConfig): Double =
        estimateSizeBytes(project, config).toDouble() / 1_048_576.0

    fun formatBytes(bytes: Long): String {
        val gb = bytes.toDouble() / 1_073_741_824.0
        if (gb >= 1.0) return String.format(Locale.US, "%.1f GB", gb)
        val mb = max(0L, bytes).toDouble() / 1_048_576.0
        return String.format(Locale.US, "%.1f MB", mb)
    }

    fun resolutionRank(res: String): Int = when (res) {
        "4K" -> 3
        "1080p" -> 2
        else -> 1
    }

    /** Recommends the best honest export settings matched to actual source resolution/fps and device capability. */
    fun recommend(source: ExportSourceProfile?, device: ExportDeviceSnapshot): ExportRecommendation {
        if (source == null || source.maxShortSidePx <= 0) {
            return ExportRecommendation(
                resolution = "1080p",
                fps = 30,
                quality = "High",
                reason = "Best crisp balance for text, captions, and mixed timelines."
            )
        }
        var res = source.resolutionTier
        var fps = when {
            source.maxFps >= 50 -> 60
            source.maxFps in 1..25 -> 24
            else -> 30
        }
        var quality = when (res) {
            "4K" -> "Master"
            "1080p" -> "High"
            else -> "Balanced"
        }
        var note = "Matches your ${source.displayLabel} source for sharp output without wasted size."

        if (res == "4K" && fps >= 50 && !device.supports4k60) {
            fps = 30
            quality = "High"
            note = "Source is 4K 60fps; this device caps hardware encoding at 4K 30fps."
        }
        if (device.batteryPercent in 0..20 && !device.isCharging && res == "4K") {
            res = "1080p"
            fps = 30
            quality = "High"
            note = "Battery low (${device.batteryPercent}%) — 1080p saves significant power vs 4K."
        }
        return ExportRecommendation(resolution = res, fps = fps, quality = quality, reason = note)
    }

    /** Returns a human-readable upscale warning when selected output exceeds source resolution or fps. */
    fun upscaleWarning(config: ExportConfig, source: ExportSourceProfile?): String? {
        if (source == null || source.maxShortSidePx <= 0) return null
        val resUpscale = resolutionRank(config.resolution) > resolutionRank(source.resolutionTier)
        val fpsUpscale = source.maxFps > 0 && config.fps >= 50 && source.maxFps <= 35
        return when {
            resUpscale && fpsUpscale ->
                "Source is ${source.displayLabel} — exporting at ${config.resolution} · ${config.fps}fps won't add real detail or smoothness and creates a much larger file."
            resUpscale ->
                "Source is ${source.displayLabel} — exporting in ${config.resolution} won't add true ${config.resolution} detail and creates a much larger file."
            fpsUpscale ->
                "Source is ${source.displayLabel} — exporting at ${config.fps}fps duplicates frames without adding real smoothness."
            else -> null
        }
    }

    fun evaluate(
        project: Project?,
        config: ExportConfig,
        device: ExportDeviceSnapshot,
        unavailableEffects: List<String> = emptyList(),
        fileExists: (String) -> Boolean = { File(it).exists() }
    ): ExportPreflightReport {
        val blockers = mutableListOf<ExportPreflightIssue>()
        val warnings = mutableListOf<ExportPreflightIssue>()
        val missingNames = mutableListOf<String>()
        val missingIds = mutableListOf<String>()
        var verifiedCount = 0

        val estBytes = estimateSizeBytes(project, config)
        val reqBytes = estBytes * 2L + MIN_STORAGE_HEADROOM_BYTES

        if (project == null || project.clips.isEmpty()) {
            blockers.add(
                ExportPreflightIssue(
                    id = "empty-timeline",
                    severity = ExportIssueSeverity.BLOCK,
                    code = ExportErrorCode.EMPTY_TIMELINE,
                    title = "Timeline is empty",
                    detail = "Add at least one video, image, audio, or text clip before exporting."
                )
            )
            return ExportPreflightReport(
                blockers = blockers,
                warnings = warnings,
                verifiedAssetCount = 0,
                missingClipNames = emptyList(),
                freeBytes = device.freeBytes,
                estimatedBytes = estBytes,
                requiredBytes = reqBytes
            )
        }

        val mutedTrackIds = project.tracks.filter { it.muted }.map { it.id }.toSet()
        val hiddenTrackIds = project.tracks.filter { it.hidden }.map { it.id }.toSet()
        var hasOfflineEffect = false

        for (clip in project.clips) {
            val isMedia = clip.kind == ClipKind.VIDEO || clip.kind == ClipKind.IMAGE || clip.kind == ClipKind.AUDIO
            if (isMedia) {
                val trackDisabled = (clip.kind == ClipKind.AUDIO && clip.trackId in mutedTrackIds) ||
                    ((clip.kind == ClipKind.VIDEO || clip.kind == ClipKind.IMAGE) && clip.trackId in hiddenTrackIds)
                if (trackDisabled) continue

                val path = clip.mediaAssetId
                if (!path.isNullOrEmpty()) {
                    if (path.startsWith("/")) {
                        if (fileExists(path)) {
                            verifiedCount++
                        } else {
                            missingNames.add(clip.name)
                            missingIds.add(clip.id)
                        }
                    } else {
                        // Non-path demo fixture IDs (e.g. "m1") stay non-blocking
                        verifiedCount++
                    }
                } else {
                    missingNames.add(clip.name)
                    missingIds.add(clip.id)
                }
            } else {
                verifiedCount++
                if (!device.isOnline && clip.textEffectStyle.lowercase(Locale.US) == "api-spec" &&
                    clip.textEffectSpecJson.isNullOrBlank()
                ) {
                    hasOfflineEffect = true
                }
            }
        }

        if (missingNames.isNotEmpty()) {
            val preview = missingNames.take(3).joinToString(", ")
            val suffix = if (missingNames.size > 3) " +${missingNames.size - 3} more" else ""
            blockers.add(
                ExportPreflightIssue(
                    id = "missing-media",
                    severity = ExportIssueSeverity.BLOCK,
                    code = ExportErrorCode.MISSING_MEDIA,
                    title = "${missingNames.size} missing media file${if (missingNames.size == 1) "" else "s"}",
                    detail = "Missing: $preview$suffix. Restore or remove missing clips so nothing is silently skipped.",
                    clipIds = missingIds
                )
            )
        }

        if (device.freeBytes >= 0L && device.freeBytes < reqBytes) {
            blockers.add(
                ExportPreflightIssue(
                    id = "low-disk-space",
                    severity = ExportIssueSeverity.BLOCK,
                    code = ExportErrorCode.LOW_DISK_SPACE,
                    title = "Not enough free storage",
                    detail = "Available: ${formatBytes(device.freeBytes)}. Needs ~${formatBytes(reqBytes)} including temporary render space."
                )
            )
        }

        if (config.resolution == "4K" && config.fps >= 50 && !device.supports4k60) {
            blockers.add(
                ExportPreflightIssue(
                    id = "unsupported-4k60",
                    severity = ExportIssueSeverity.BLOCK,
                    code = ExportErrorCode.UNSUPPORTED_CODEC,
                    title = "4K 60fps not supported on this device",
                    detail = "Switch to 4K 30fps or 1080p 60fps for reliable hardware encoding."
                )
            )
        } else if (config.codec.lowercase(Locale.US) == "hevc" && !device.supportsHevc) {
            blockers.add(
                ExportPreflightIssue(
                    id = "unsupported-hevc",
                    severity = ExportIssueSeverity.BLOCK,
                    code = ExportErrorCode.UNSUPPORTED_CODEC,
                    title = "HEVC encoder unavailable",
                    detail = "Switch codec back to H.264 for universal playback."
                )
            )
        }

        if (device.batteryPercent in 0..20 && !device.isCharging) {
            warnings.add(
                ExportPreflightIssue(
                    id = "low-battery",
                    severity = ExportIssueSeverity.WARN,
                    code = ExportErrorCode.UNKNOWN,
                    title = "Battery low (${device.batteryPercent}%)",
                    detail = "1080p uses noticeably less power than 4K. Plug in for longer renders."
                )
            )
        }

        if (device.isThermalThrottled) {
            warnings.add(
                ExportPreflightIssue(
                    id = "thermal-throttled",
                    severity = ExportIssueSeverity.WARN,
                    code = ExportErrorCode.UNKNOWN,
                    title = "Device is warm",
                    detail = "Export speed may slow down to keep your device cool."
                )
            )
        }

        if (hasOfflineEffect) {
            warnings.add(
                ExportPreflightIssue(
                    id = "offline-effect",
                    severity = ExportIssueSeverity.WARN,
                    code = ExportErrorCode.MISSING_MEDIA,
                    title = "Offline text effect",
                    detail = "One or more Studio text effects aren't cached locally and will fall back to base typography."
                )
            )
        }

        if (unavailableEffects.isNotEmpty()) {
            val preview = unavailableEffects.take(4).joinToString(", ")
            val suffix = if (unavailableEffects.size > 4) " +${unavailableEffects.size - 4} more" else ""
            warnings.add(
                ExportPreflightIssue(
                    id = "unavailable-effects",
                    severity = ExportIssueSeverity.WARN,
                    code = ExportErrorCode.MISSING_MEDIA,
                    title = "Some effects are unavailable",
                    detail = "$preview$suffix will be skipped during export."
                )
            )
        }

        return ExportPreflightReport(
            blockers = blockers,
            warnings = warnings,
            verifiedAssetCount = verifiedCount,
            missingClipNames = missingNames,
            freeBytes = device.freeBytes,
            estimatedBytes = estBytes,
            requiredBytes = reqBytes
        )
    }

    /** Removes orphaned `*.tmp.mp4` and `.blank_*.mp4` artifacts left behind by crashes/kills. */
    fun cleanupOrphanTempFiles(directory: File, olderThanMs: Long = 3_600_000L): Int {
        val entries = directory.listFiles() ?: return 0
        val now = System.currentTimeMillis()
        var removed = 0
        for (f in entries) {
            if (!f.isFile) continue
            val name = f.name
            val isTemp = name.endsWith(".tmp.mp4") || (name.startsWith(".blank_") && name.endsWith(".mp4"))
            if (!isTemp) continue
            if (olderThanMs <= 0L || (now - f.lastModified()) >= olderThanMs) {
                if (runCatching { f.delete() }.getOrDefault(false)) removed++
            }
        }
        return removed
    }

    /** Builds a privacy-scrubbed diagnostic string (zero personal paths, per Invariant 14). */
    fun scrubbedDiagnostics(
        project: Project?,
        config: ExportConfig,
        code: ExportErrorCode,
        detail: String,
        device: ExportDeviceSnapshot
    ): String {
        val sanitized = com.clypra.mobile.prototype.persistence.DiagnosticsExporter.scrub(detail)
        val dur = String.format(Locale.US, "%.1fs", project?.totalDurationSec ?: 0.0)
        return buildString {
            appendLine("Clypra Export Diagnostics")
            appendLine("Code: ${code.code}")
            appendLine("OS: ${device.osLabel} (${device.deviceLabel})")
            appendLine("Settings: ${config.resolution} · ${config.fps}fps · ${config.quality} · ${config.codec.uppercase(Locale.US)}")
            appendLine("Project: ${project?.aspectRatio ?: "-"} · $dur · ${project?.tracks?.size ?: 0} tracks · ${project?.clips?.size ?: 0} clips")
            appendLine("Free Space: ${formatBytes(device.freeBytes)} · Battery: ${device.batteryPercent}% · Thermal: ${if (device.isThermalThrottled) "warm" else "nominal"}")
            append("Detail: $sanitized")
        }
    }

    /** Sanitizes a user-supplied export filename stem (no extension, no path separators, max 60 chars). */
    fun sanitizeExportFileName(raw: String, fallback: String = "Clypra_Export"): String {
        fun clean(input: String): String {
            var s = input.trim()
            if (s.lowercase(Locale.US).endsWith(".mp4") || s.lowercase(Locale.US).endsWith(".mov")) {
                s = s.dropLast(4)
            }
            s = s.replace(Regex("[/\\\\:*?\"<>|\\p{Cntrl}]+"), " ")
            s = s.replace(Regex("[^a-zA-Z0-9._ -]+"), "_")
            s = s.replace(Regex("\\s+"), "_")
            s = s.replace(Regex("_+"), "_")
            s = s.trim('.', '_', '-', ' ')
            if (s.length > 60) s = s.take(60).trim('.', '_', '-', ' ')
            return s
        }
        val cleaned = clean(raw)
        if (cleaned.isNotEmpty()) return cleaned
        return clean(fallback).ifEmpty { "Clypra_Export" }
    }
}
