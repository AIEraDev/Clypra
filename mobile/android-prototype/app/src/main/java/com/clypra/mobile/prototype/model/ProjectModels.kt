package com.clypra.mobile.prototype.model

/**
 * Mobile prototype data models directly aligned with desktop:
 * - src/types/index.ts (Project, Track, Clip, MediaAsset)
 * - src/types/keyframes.ts (Keyframe)
 * - src/core/history/CommandJournal.ts (EditCommand)
 */
enum class TrackType { VIDEO, OVERLAY, AUDIO, TEXT, CAPTION, FILTER }
enum class MediaKind { VIDEO, IMAGE, AUDIO }
enum class ClipKind { VIDEO, IMAGE, AUDIO, TEXT, CAPTION, FILTER }

data class Keyframe(
    val id: String,
    val timeOffsetSec: Double,
    val property: String, // "scale", "opacity", "x", "y", "volume"
    val value: Float
)

data class MediaAsset(
    val id: String,
    val name: String,
    val kind: MediaKind,
    val durationSec: Double,
    val aspectLabel: String, // "9:16", "16:9", "1:1", "Audio"
    val colorSeedHex: Long,
    val isCorrupt: Boolean = false
)

/**
 * Persistent per-project media bin entry mirroring desktop `MediaAsset` (`MediaTab.tsx`).
 */
data class ProjectMediaAsset(
    val id: String,
    val name: String,
    val kind: MediaKind,
    val durationSec: Double,
    val aspectLabel: String = "9:16",
    val colorSeedHex: Long = 0xFF28477F,
    val isMissing: Boolean = false
)

data class Track(
    val id: String,
    val type: TrackType,
    val name: String,
    val index: Int,
    val muted: Boolean = false,
    val locked: Boolean = false,
    val hidden: Boolean = false
)

data class Clip(
    val id: String,
    val trackId: String,
    val mediaAssetId: String?,
    val kind: ClipKind,
    val name: String,
    val startTimeSec: Double,
    val durationSec: Double,
    val trimStartSec: Double = 0.0,
    val mediaDurationSec: Double = durationSec,
    val speed: Float = 1.0f,
    val volume: Float = 1.0f,
    val opacity: Float = 1.0f,
    val scale: Float = 1.0f,
    val offsetX: Float = 0.0f,
    val offsetY: Float = 0.0f,
    val rotationDeg: Float = 0.0f,
    val flipX: Boolean = false,
    val flipY: Boolean = false,
    val blendMode: String = "Normal",
    val fitMode: String = "Fit",
    val colorSeedHex: Long = 0xFF28477F,
    val aspectLabel: String = "9:16",
    val textContent: String = "",
    val textStyle: String = "Plain",
    val textColorHex: Long = 0xFFFFFFFF,
    val textBgEnabled: Boolean = false,
    val textFontSize: Float = 22f,
    val textAlign: String = "center",
    val textEffectStyle: String = "none",
    val textSubtitle: String = "",
    val textTemplateId: String? = null,
    val textTemplateSpecJson: String? = null,
    val textTemplateControlsJson: String? = null,
    val textEffectSpecJson: String? = null,
    val captionStyleJson: String? = null,
    val captionWordsJson: String? = null,
    val textValign: String = "center",
    val textLetterSpacing: Float = 0f,
    val textStrokeWidth: Float = 0f,
    val textStrokeColorHex: Long = 0xFF000000,
    val textBgOpacity: Float = 0.78f,
    val textBgRadius: Float = 8f,
    val animInId: String? = null,
    val animInDuration: Float? = null,
    val animOutId: String? = null,
    val animOutDuration: Float? = null,
    val animLoopId: String? = null,
    val animLoopSpeed: Float? = null,
    val fadeInSec: Float = 0f,
    val fadeOutSec: Float = 0f,
    val pan: Float = 0f,
    val filterPreset: String = "None",
    val filterIntensity: Float = 1.0f,
    val exposure: Float = 0f,
    val contrast: Float = 1f,
    val saturation: Float = 1f,
    val temperature: Float = 0f,
    val tint: Float = 0f,
    val brightness: Float = 0f,
    val vignette: Float = 0f,
    val grainIntensity: Float = 0f,
    val effectKind: String = "None",
    val bodyEffectKind: String? = null,
    val transitionAfter: String? = null,
    val transitionDurationSec: Double? = null,
    val catalogRevisionId: String? = null,
    val catalogContentHash: String? = null,
    val keyframes: List<Keyframe> = emptyList(),
    val isMissing: Boolean = false,
    /** Raw JSON object preserving unknown desktop/future keys (`words`, `resolvedChoreography`, etc.) across save/load. */
    val extraFieldsJson: String? = null
)

/**
 * Formats persisted project edit timestamps into concise human-readable relative labels
 * with clock-skew, invalid-epoch, midnight-boundary, and multi-year validation.
 */
object ProjectTimestampFormatter {
    const val MINUTE_MS = 60_000L
    const val HOUR_MS = 3_600_000L
    const val SIX_HOURS_MS = 6 * 3_600_000L

    fun nowEpochMs(): Long = System.currentTimeMillis()

    fun relativeLabel(
        updatedAtEpochMs: Long?,
        nowEpochMs: Long = nowEpochMs(),
        fallbackLabel: String = "Saved",
        timeZone: java.util.TimeZone = java.util.TimeZone.getDefault(),
        locale: java.util.Locale = java.util.Locale.US
    ): String {
        if (updatedAtEpochMs == null || updatedAtEpochMs <= 0L) {
            val trimmed = fallbackLabel.trim()
            return if (trimmed.isEmpty()) "Saved" else trimmed
        }
        val deltaMs = nowEpochMs - updatedAtEpochMs
        if (deltaMs < 0L) return "Just now"
        if (deltaMs < MINUTE_MS) return "Just now"
        if (deltaMs < HOUR_MS) return "${deltaMs / MINUTE_MS}m ago"
        if (deltaMs < SIX_HOURS_MS) return "${deltaMs / HOUR_MS}h ago"

        val updatedCal = java.util.Calendar.getInstance(timeZone, locale).apply {
            timeInMillis = updatedAtEpochMs
        }
        val nowCal = java.util.Calendar.getInstance(timeZone, locale).apply {
            timeInMillis = nowEpochMs
        }
        val updatedDayStart = java.util.Calendar.getInstance(timeZone, locale).apply {
            clear()
            set(updatedCal.get(java.util.Calendar.YEAR), updatedCal.get(java.util.Calendar.MONTH), updatedCal.get(java.util.Calendar.DAY_OF_MONTH))
        }
        val nowDayStart = java.util.Calendar.getInstance(timeZone, locale).apply {
            clear()
            set(nowCal.get(java.util.Calendar.YEAR), nowCal.get(java.util.Calendar.MONTH), nowCal.get(java.util.Calendar.DAY_OF_MONTH))
        }
        val dayDiff = Math.round((nowDayStart.timeInMillis - updatedDayStart.timeInMillis) / 86_400_000.0).toInt()
        if (dayDiff <= 0) {
            return "${(deltaMs / HOUR_MS).coerceAtLeast(1L)}h ago"
        }
        if (dayDiff == 1) {
            return "Yesterday"
        }
        if (dayDiff < 7) {
            return "${dayDiff}d ago"
        }
        val sameYear = updatedCal.get(java.util.Calendar.YEAR) == nowCal.get(java.util.Calendar.YEAR)
        val pattern = if (sameYear) "MMM d" else "MMM d, yyyy"
        return java.text.SimpleDateFormat(pattern, locale).apply {
            this.timeZone = timeZone
        }.format(java.util.Date(updatedAtEpochMs))
    }
}

data class Project(
    val id: String,
    val name: String,
    val aspectRatio: String, // "9:16", "16:9", "1:1", "21:9"
    val width: Int,
    val height: Int,
    val fps: Int = 30,
    val tracks: List<Track>,
    val clips: List<Clip>,
    val updatedAtLabel: String,
    /** Real Unix epoch milliseconds of the last user mutation; nullable for legacy JSON migration. */
    val updatedAtEpochMs: Long? = null,
    val hasCrashDraft: Boolean = false,
    val mediaAssets: List<ProjectMediaAsset> = emptyList()
) {
    fun displayUpdatedAt(nowEpochMs: Long = ProjectTimestampFormatter.nowEpochMs()): String =
        ProjectTimestampFormatter.relativeLabel(
            updatedAtEpochMs = updatedAtEpochMs,
            nowEpochMs = nowEpochMs,
            fallbackLabel = updatedAtLabel
        )
    val totalDurationSec: Double
        get() = clips.maxOfOrNull { it.startTimeSec + it.durationSec } ?: 0.0

    val missingAssetCount: Int
        get() = clips.count { it.isMissing }

    /** Unified project bin combining explicit bin entries with any legacy clips' source media. */
    val resolvedBinAssets: List<ProjectMediaAsset>
        get() {
            val out = mediaAssets.toMutableList()
            val seen = out.map { it.id }.toMutableSet()
            clips.forEach { clip ->
                val id = clip.mediaAssetId?.takeIf { it.isNotEmpty() } ?: return@forEach
                if (id in seen) return@forEach
                if (clip.kind != ClipKind.VIDEO && clip.kind != ClipKind.IMAGE && clip.kind != ClipKind.AUDIO) return@forEach
                seen.add(id)
                val mKind = when (clip.kind) {
                    ClipKind.AUDIO -> MediaKind.AUDIO
                    ClipKind.IMAGE -> MediaKind.IMAGE
                    else -> MediaKind.VIDEO
                }
                out.add(
                    ProjectMediaAsset(
                        id = id,
                        name = clip.name,
                        kind = mKind,
                        durationSec = clip.mediaDurationSec.coerceAtLeast(0.3),
                        aspectLabel = clip.aspectLabel,
                        colorSeedHex = clip.colorSeedHex,
                        isMissing = clip.isMissing
                    )
                )
            }
            return out
        }
}

data class EditCommand(
    val id: String,
    val label: String,
    val timestampLabel: String,
    val beforeTracks: List<Track>,
    val beforeClips: List<Clip>,
    val afterTracks: List<Track>,
    val afterClips: List<Clip>
)

data class ExportConfig(
    val resolution: String = "1080p",
    val fps: Int = 30,
    val quality: String = "High",
    val codec: String = "h264",
    val customFileName: String = ""
) {
    val estimatedSizeMb: Int
        get() {
            val base = when (resolution) {
                "4K" -> 186
                "1080p" -> 64
                else -> 28
            } * (if (fps == 60) 2 else 1)
            val mult = if (codec.lowercase() == "hevc") 0.68 else 1.0
            return (base * mult).toInt().coerceAtLeast(1)
        }
}

data class DebugScenario(
    val exportShouldFail: Boolean = false,
    val permissionsGranted: Boolean = true,
    val limitedPhotoAccess: Boolean = false,
    val isOnline: Boolean = true,
    val lowBattery: Boolean = false,
    val slowLoad: Boolean = false,
    val showFrameHud: Boolean = false,
    val reduceMotion: Boolean = false,
    val hapticsEnabled: Boolean = true,
    val magneticSnapEnabled: Boolean = true
)

object DummyFixtures {
    val mediaLibrary: List<MediaAsset> = listOf(
        MediaAsset("m1", "Morning_Espresso_9x16.mp4", MediaKind.VIDEO, 8.0, "9:16", 0xFF335B8E),
        MediaAsset("m2", "City_Walk_Drone_16x9.mp4", MediaKind.VIDEO, 12.0, "16:9", 0xFF2E6E65),
        MediaAsset("m3", "Portrait_Studio_Photo.jpg", MediaKind.IMAGE, 3.0, "9:16", 0xFF7A4B7E),
        MediaAsset("m4", "Product_Unboxing_9x16.mp4", MediaKind.VIDEO, 10.0, "9:16", 0xFF3C6E91),
        MediaAsset("m5", "Studio_Broll_Overlay.mp4", MediaKind.VIDEO, 6.0, "16:9", 0xFF56428A),
        MediaAsset("m6", "Logo_Badge_Transparent.png", MediaKind.IMAGE, 4.0, "1:1", 0xFF2B6F84),
        MediaAsset("m7", "LoFi_Warm_Beat.mp3", MediaKind.AUDIO, 45.0, "Audio", 0xFF1F6A59),
        MediaAsset("m8", "Upbeat_Synth_Intro.wav", MediaKind.AUDIO, 28.0, "Audio", 0xFF235C4F),
        MediaAsset("m9", "Whoosh_Transition_SFX.mp3", MediaKind.AUDIO, 2.0, "Audio", 0xFF194D42),
        MediaAsset("m10", "Corrupted_Camera_Clip.mov", MediaKind.VIDEO, 0.0, "9:16", 0xFF7A2E2E, isCorrupt = true)
    )

    fun emptyProject(): Project = Project(
        id = "proj-empty",
        name = "Untitled Draft",
        aspectRatio = "9:16",
        width = 1080,
        height = 1920,
        fps = 30,
        tracks = listOf(Track("t-v0", TrackType.VIDEO, "Main Video", 0)),
        clips = emptyList(),
        updatedAtLabel = "Just now"
    )

    fun shortProject(): Project = Project(
        id = "proj-short",
        name = "Weekend Coffee Vlog",
        aspectRatio = "9:16",
        width = 1080,
        height = 1920,
        fps = 30,
        tracks = listOf(
            Track("t-v0", TrackType.VIDEO, "Main Video", 0),
            Track("t-txt", TrackType.TEXT, "Text", 1),
            Track("t-aud", TrackType.AUDIO, "Audio", 2)
        ),
        clips = listOf(
            Clip("c1", "t-v0", "m1", ClipKind.VIDEO, "Morning_Espresso_9x16.mp4", 0.0, 6.5, 0.0, 8.0, colorSeedHex = 0xFF335B8E, aspectLabel = "9:16"),
            Clip("c2", "t-v0", "m3", ClipKind.IMAGE, "Portrait_Studio_Photo.jpg", 6.5, 3.5, 0.0, 3.5, colorSeedHex = 0xFF7A4B7E, aspectLabel = "9:16"),
            Clip("c3", "t-txt", null, ClipKind.TEXT, "Sunday Ritual", 1.0, 4.0, textContent = "Sunday Ritual", textStyle = "Bold Title", colorSeedHex = 0xFF5C3D1E),
            Clip("c4", "t-aud", "m7", ClipKind.AUDIO, "LoFi_Warm_Beat.mp3", 0.0, 10.0, 0.0, 45.0, volume = 0.7f, colorSeedHex = 0xFF194D42)
        ),
        updatedAtLabel = "12m ago",
        hasCrashDraft = false
    )

    fun longMultitrackProject(): Project = Project(
        id = "proj-long",
        name = "Product Launch Cut (Multi-Track)",
        aspectRatio = "16:9",
        width = 1920,
        height = 1080,
        fps = 30,
        tracks = listOf(
            Track("t-v0", TrackType.VIDEO, "Main Video", 0),
            Track("t-ov1", TrackType.OVERLAY, "Overlay 1", 1),
            Track("t-txt", TrackType.TEXT, "Titles", 2),
            Track("t-cap", TrackType.CAPTION, "Captions", 3),
            Track("t-aud", TrackType.AUDIO, "Music & VO", 4)
        ),
        clips = listOf(
            Clip("l1", "t-v0", "m2", ClipKind.VIDEO, "City_Walk_Drone_16x9.mp4", 0.0, 12.0, 0.0, 12.0, filterPreset = "Cinematic", colorSeedHex = 0xFF2E6E65, aspectLabel = "16:9"),
            Clip("l2", "t-v0", "m4", ClipKind.VIDEO, "Product_Unboxing_9x16.mp4", 12.0, 10.0, 0.0, 10.0, colorSeedHex = 0xFF3C6E91, aspectLabel = "9:16"),
            Clip("l3", "t-v0", "m1", ClipKind.VIDEO, "Morning_Espresso_9x16.mp4", 22.0, 8.0, 0.0, 8.0, colorSeedHex = 0xFF335B8E, aspectLabel = "9:16"),
            Clip("l4", "t-v0", "m3", ClipKind.IMAGE, "Portrait_Studio_Photo.jpg", 30.0, 5.0, 0.0, 5.0, colorSeedHex = 0xFF7A4B7E, aspectLabel = "9:16"),
            Clip("l5", "t-ov1", "m5", ClipKind.VIDEO, "Studio_Broll_Overlay.mp4", 3.0, 6.0, 0.0, 6.0, scale = 0.55f, colorSeedHex = 0xFF56428A, aspectLabel = "16:9", keyframes = listOf(Keyframe("kf1", 0.0, "scale", 0.45f), Keyframe("kf2", 2.0, "scale", 0.6f))),
            Clip("l6", "t-ov1", "m6", ClipKind.IMAGE, "Logo_Badge_Transparent.png", 14.0, 6.0, 0.0, 6.0, scale = 0.4f, colorSeedHex = 0xFF2B6F84, aspectLabel = "1:1"),
            Clip("l7", "t-txt", null, ClipKind.TEXT, "Meet Clypra Mobile", 0.5, 4.5, textContent = "Meet Clypra Mobile", textStyle = "Bold Title", colorSeedHex = 0xFF5C3D1E),
            Clip("l8", "t-txt", null, ClipKind.TEXT, "Edit anywhere. Finish on Desktop.", 13.0, 5.0, textContent = "Edit anywhere. Finish on Desktop.", textStyle = "Lower Third", colorSeedHex = 0xFF5C3D1E),
            Clip("l9", "t-cap", null, ClipKind.CAPTION, "Welcome to the launch.", 1.0, 3.5, textContent = "Welcome to the launch.", colorSeedHex = 0xFF4B2E4D),
            Clip("l10", "t-cap", null, ClipKind.CAPTION, "Multi-track timelines on mobile.", 5.0, 4.0, textContent = "Multi-track timelines on mobile.", colorSeedHex = 0xFF4B2E4D),
            Clip("l11", "t-cap", null, ClipKind.CAPTION, "Send straight to desktop over Wi-Fi.", 15.0, 4.5, textContent = "Send straight to desktop over Wi-Fi.", colorSeedHex = 0xFF4B2E4D),
            Clip("l12", "t-aud", "m8", ClipKind.AUDIO, "Upbeat_Synth_Intro.wav", 0.0, 28.0, 0.0, 28.0, volume = 0.8f, colorSeedHex = 0xFF194D42),
            Clip("l13", "t-aud", "m9", ClipKind.AUDIO, "Whoosh_Transition_SFX.mp3", 11.5, 2.0, 0.0, 2.0, colorSeedHex = 0xFF194D42),
            Clip("l14", "t-v0", "m10", ClipKind.VIDEO, "Missing_External_Card.mov", 35.0, 4.0, 0.0, 4.0, isMissing = true, colorSeedHex = 0xFF7A2E2E)
        ),
        updatedAtLabel = "Yesterday"
    )

    fun initialProjects(): List<Project> = listOf(shortProject(), longMultitrackProject(), emptyProject())
}
