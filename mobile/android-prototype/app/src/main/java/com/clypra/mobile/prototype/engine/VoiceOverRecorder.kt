package com.clypra.mobile.prototype.engine

import android.content.Context
import android.media.MediaMetadataRetriever
import android.media.MediaRecorder
import android.os.Build
import com.clypra.mobile.app.ClypraEngine
import java.io.File
import java.util.Locale
import java.util.UUID

/**
 * Native Android microphone voice-over recorder outputting 48 kHz AAC `.m4a` files
 * under `files/media/vo_<id>.m4a` so recorded clips play immediately in `AudioPlaybackEngine`
 * and export cleanly in `VideoExportEngine`.
 */
object VoiceOverRecorder {
    private val devLogEngine by lazy { ClypraEngine() }
    private var recorder: MediaRecorder? = null
    private var activeFile: File? = null
    private var startTimeNs: Long = 0L

    data class RecordingResult(
        val filePath: String,
        val fileName: String,
        val durationSec: Double
    )

    val isRecording: Boolean
        get() = recorder != null

    fun start(context: Context): Boolean {
        if (recorder != null) stopAndDiscard()
        val mediaDir = File(context.filesDir, "media").apply { mkdirs() }
        val fileName = "vo_${UUID.randomUUID().toString().take(8)}.m4a"
        val outFile = File(mediaDir, fileName)

        return try {
            val mr = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                MediaRecorder(context.applicationContext)
            } else {
                @Suppress("DEPRECATION")
                MediaRecorder()
            }
            mr.setAudioSource(MediaRecorder.AudioSource.MIC)
            mr.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            mr.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            mr.setAudioSamplingRate(48_000)
            mr.setAudioChannels(1)
            mr.setAudioEncodingBitRate(96_000)
            mr.setOutputFile(outFile.absolutePath)
            mr.prepare()
            mr.start()

            recorder = mr
            activeFile = outFile
            startTimeNs = System.nanoTime()
            devLogEngine.devLog(
                "audio", "info", "voiceover_start",
                String.format(Locale.US, "{\"file\":\"%s\",\"sr\":48000,\"ch\":1}", fileName)
            )
            true
        } catch (t: Throwable) {
            runCatching { outFile.delete() }
            recorder = null
            activeFile = null
            val reason = (t.message ?: t.javaClass.simpleName).replace("\"", "'").take(140)
            devLogEngine.devLog("audio", "error", "voiceover_error", "{\"stage\":\"start\",\"reason\":\"$reason\"}")
            false
        }
    }

    /** Normalized microphone level in `0..1` for live UI waveform meter. */
    fun sampleLevel(): Float {
        val mr = recorder ?: return 0f
        return runCatching {
            val amp = mr.maxAmplitude.coerceIn(0, 32767)
            (amp / 18000f).coerceIn(0f, 1f)
        }.getOrDefault(0f)
    }

    fun elapsedSeconds(): Double {
        if (recorder == null || startTimeNs == 0L) return 0.0
        return ((System.nanoTime() - startTimeNs) / 1_000_000_000.0).coerceAtLeast(0.0)
    }

    fun stopAndSave(): RecordingResult? {
        val mr = recorder ?: return null
        val file = activeFile
        val elapsed = elapsedSeconds()
        recorder = null
        activeFile = null
        startTimeNs = 0L

        return try {
            runCatching { mr.stop() }
            runCatching { mr.reset() }
            runCatching { mr.release() }

            if (file == null || !file.exists() || file.length() < 1024L || elapsed < 0.35) {
                file?.delete()
                devLogEngine.devLog(
                    "audio", "warn", "voiceover_discarded",
                    String.format(Locale.US, "{\"reason\":\"too_short\",\"elapsed\":%.2f,\"bytes\":%d}", elapsed, file?.length() ?: 0L)
                )
                return null
            }

            val probedDur = probeDurationSec(file).let { if (it > 0.2) it else elapsed }
            devLogEngine.devLog(
                "audio", "info", "voiceover_saved",
                String.format(Locale.US, "{\"file\":\"%s\",\"dur\":%.3f,\"bytes\":%d}", file.name, probedDur, file.length())
            )
            RecordingResult(file.absolutePath, file.name, probedDur)
        } catch (t: Throwable) {
            runCatching { file?.delete() }
            val reason = (t.message ?: t.javaClass.simpleName).replace("\"", "'").take(140)
            devLogEngine.devLog("audio", "error", "voiceover_error", "{\"stage\":\"stop\",\"reason\":\"$reason\"}")
            null
        }
    }

    fun stopAndDiscard() {
        val mr = recorder
        val file = activeFile
        recorder = null
        activeFile = null
        startTimeNs = 0L
        if (mr != null) {
            runCatching { mr.stop() }
            runCatching { mr.reset() }
            runCatching { mr.release() }
        }
        if (file != null && file.exists()) {
            runCatching { file.delete() }
            devLogEngine.devLog("audio", "info", "voiceover_discarded", "{\"reason\":\"user_cancel\"}")
        }
    }

    private fun probeDurationSec(file: File): Double {
        val mmr = MediaMetadataRetriever()
        return try {
            mmr.setDataSource(file.absolutePath)
            val ms = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
            ms / 1000.0
        } catch (_: Throwable) {
            0.0
        } finally {
            runCatching { mmr.release() }
        }
    }
}
