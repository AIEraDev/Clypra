package com.clypra.mobile.prototype.platform

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import com.clypra.mobile.prototype.MainActivity
import com.clypra.mobile.prototype.engine.VideoExportEngine

/**
 * Android 14/15 `mediaProcessing` ForegroundService keeping active MP4 exports alive
 * when the user locks the screen or briefly switches apps.
 */
class ExportForegroundService : Service() {
    private var wakeLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_CANCEL -> {
                isServiceActive = false
                VideoExportEngine.cancel()
                stopSelfSafe()
                return START_NOT_STICKY
            }
            ACTION_STOP -> {
                isServiceActive = false
                stopSelfSafe()
                return START_NOT_STICKY
            }
            ACTION_UPDATE -> {
                if (!isServiceActive) {
                    stopSelfSafe()
                    return START_NOT_STICKY
                }
                val pct = intent.getIntExtra(EXTRA_PROGRESS, 0).coerceIn(0, 100)
                val label = intent.getStringExtra(EXTRA_LABEL) ?: "Exporting video…"
                val title = intent.getStringExtra(EXTRA_TITLE) ?: "Clypra Export"
                val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                nm.notify(NOTIFICATION_ID, buildNotification(title, label, pct))
                return START_NOT_STICKY
            }
            else -> {
                isServiceActive = true
                val title = intent?.getStringExtra(EXTRA_TITLE) ?: "Clypra Export"
                val label = intent?.getStringExtra(EXTRA_LABEL) ?: "Preparing export…"
                val pct = intent?.getIntExtra(EXTRA_PROGRESS, 0)?.coerceIn(0, 100) ?: 0
                acquireWakeLock()
                runCatching {
                    val notif = buildNotification(title, label, pct)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        startForeground(
                            NOTIFICATION_ID,
                            notif,
                            ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                        )
                    } else {
                        startForeground(NOTIFICATION_ID, notif)
                    }
                }
                return START_NOT_STICKY
            }
        }
    }

    override fun onDestroy() {
        releaseWakeLock()
        super.onDestroy()
    }

    private fun stopSelfSafe() {
        releaseWakeLock()
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(true)
            }
        }
        stopSelf()
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        runCatching {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
            wakeLock = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Clypra:ExportWakeLock")?.apply {
                setReferenceCounted(false)
                acquire(30L * 60L * 1000L) // Safety ceiling: 30 minutes
            }
        }
    }

    private fun releaseWakeLock() {
        runCatching {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        }
        wakeLock = null
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val ch = NotificationChannel(
                CHANNEL_ID,
                "Video Exports",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Shows progress while Clypra renders an exported MP4."
                setShowBadge(false)
            }
            nm.createNotificationChannel(ch)
        }
    }

    private fun buildNotification(title: String, label: String, pct: Int): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPending = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val cancelIntent = Intent(this, ExportForegroundService::class.java).apply {
            action = ACTION_CANCEL
        }
        val cancelPending = PendingIntent.getService(
            this,
            1,
            cancelIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_upload)
            .setContentTitle(title)
            .setContentText("$label ($pct%)")
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setProgress(100, pct, pct <= 2)
            .setContentIntent(openPending)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Cancel", cancelPending)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .build()
    }

    companion object {
        @Volatile private var isServiceActive = false
        private const val CHANNEL_ID = "clypra_export_channel"
        private const val NOTIFICATION_ID = 4201
        const val ACTION_START = "com.clypra.mobile.action.EXPORT_START"
        const val ACTION_UPDATE = "com.clypra.mobile.action.EXPORT_UPDATE"
        const val ACTION_STOP = "com.clypra.mobile.action.EXPORT_STOP"
        const val ACTION_CANCEL = "com.clypra.mobile.action.EXPORT_CANCEL"
        const val EXTRA_TITLE = "extra_title"
        const val EXTRA_LABEL = "extra_label"
        const val EXTRA_PROGRESS = "extra_progress"

        fun start(context: Context, title: String, label: String = "Preparing export…") {
            val intent = Intent(context, ExportForegroundService::class.java).apply {
                action = ACTION_START
                putExtra(EXTRA_TITLE, title)
                putExtra(EXTRA_LABEL, label)
                putExtra(EXTRA_PROGRESS, 0)
            }
            runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
            }
        }

        fun update(context: Context, title: String, label: String, progressPct: Int) {
            if (!isServiceActive) return
            val intent = Intent(context, ExportForegroundService::class.java).apply {
                action = ACTION_UPDATE
                putExtra(EXTRA_TITLE, title)
                putExtra(EXTRA_LABEL, label)
                putExtra(EXTRA_PROGRESS, progressPct.coerceIn(0, 100))
            }
            runCatching { context.startService(intent) }
        }

        fun stop(context: Context) {
            isServiceActive = false
            val intent = Intent(context, ExportForegroundService::class.java).apply {
                action = ACTION_STOP
            }
            runCatching { context.startService(intent) }
        }
    }
}
