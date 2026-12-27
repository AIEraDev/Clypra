package com.clypra.mobile.prototype.platform

import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import java.io.File

/**
 * Real Android Share Sheet integration (ACTION_SEND / ACTION_CHOOSER).
 */
object PlatformShareHelper {
    fun openShareSheet(context: Context, title: String, summary: String) {
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_SUBJECT, title)
            putExtra(Intent.EXTRA_TEXT, summary)
        }
        val chooser = Intent.createChooser(send, "Share $title").apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(chooser)
    }

    fun shareVideoFile(context: Context, file: File, title: String) {
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "video/mp4"
            putExtra(Intent.EXTRA_SUBJECT, title)
            putExtra(Intent.EXTRA_STREAM, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        val chooser = Intent.createChooser(send, "Share $title").apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(chooser)
    }
}

/**
 * LocalSend v2 LAN Transfer Contract aligned with docs/phone-transfer-architecture.md.
 * Wire UDP multicast (224.0.0.167:53317) and HTTP /api/localsend/v2 endpoints in production runtime.
 */
object LocalSendProtocolContract {
    const val MULTICAST_GROUP = "224.0.0.167"
    const val DEFAULT_PORT = 53317
    const val INFO_PATH = "/api/localsend/v2/info"
    const val REGISTER_PATH = "/api/localsend/v2/register"
    const val PREPARE_UPLOAD_PATH = "/api/localsend/v2/prepare-upload"
    const val UPLOAD_PATH = "/api/localsend/v2/upload"
    const val CANCEL_PATH = "/api/localsend/v2/cancel"
    const val QR_PATH = "/qr"
}

/**
 * Background Export Service contract (Android 14/15 ForegroundService: mediaProcessing).
 */
data class ExportJobStatus(
    val jobId: String,
    val resolution: String,
    val fps: Int,
    val progress: Float,
    val stageLabel: String,
    val isForegroundActive: Boolean
)
