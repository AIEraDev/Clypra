package com.clypra.mobile.prototype.platform

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.FileProvider
import com.clypra.mobile.prototype.BuildConfig
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.Executors

data class MobileUpdateInfo(
    val version: String,
    val notes: String = "",
    val apkUrl: String? = null,
    val sha256: String? = null,
    val storeUrl: String? = null
)

enum class MobileUpdateStatus {
    IDLE,
    CHECKING,
    UP_TO_DATE,
    AVAILABLE,
    DOWNLOADING,
    DOWNLOADED,
    ERROR
}

/**
 * Real Android auto-updater with background APK download, optional SHA-256 verification,
 * atomic temp->rename writes, and user-triggered install via FileProvider.
 *
 * Strictly ignores desktop-only manifests (requires an explicit `android` entry or matching
 * flat `apkUrl`/`storeUrl`) and enforces HTTPS-only URLs.
 */
object AppUpdateManager {
    private const val PRIMARY_URL = "https://github.com/AIEraDev/clypra/releases/latest/download/mobile-latest.json"
    private const val FALLBACK_URL = "https://github.com/AIEraDev/clypra/releases/latest/download/latest.json"
    private const val UPDATES_SUBDIR = "updates"
    private const val MAX_APK_BYTES = 350L * 1024L * 1024L

    private val mainHandler = Handler(Looper.getMainLooper())
    private val executor = Executors.newSingleThreadExecutor()

    var status by mutableStateOf(MobileUpdateStatus.IDLE)
        private set
    var updateInfo by mutableStateOf<MobileUpdateInfo?>(null)
        private set
    var downloadProgress by mutableIntStateOf(0)
        private set
    var downloadedApkFile by mutableStateOf<File?>(null)
        private set
    var errorMessage by mutableStateOf<String?>(null)
        private set

    @Volatile private var checkRunning = false
    @Volatile private var downloadRunning = false
    private var startupChecked = false

    fun currentVersion(): String = BuildConfig.VERSION_NAME

    /** Compares dotted semantic versions (e.g. "0.2.0" vs "0.1.9"). Returns >0 if remote is newer. */
    fun compareSemver(remote: String, local: String): Int {
        val rParts = remote.trim().removePrefix("v").removePrefix("V")
            .substringBefore("-").split(".").map { it.toIntOrNull() ?: 0 }
        val lParts = local.trim().removePrefix("v").removePrefix("V")
            .substringBefore("-").split(".").map { it.toIntOrNull() ?: 0 }
        val count = maxOf(rParts.size, lParts.size, 3)
        for (i in 0 until count) {
            val r = rParts.getOrElse(i) { 0 }
            val l = lParts.getOrElse(i) { 0 }
            if (r != l) return r.compareTo(l)
        }
        return 0
    }

    /** Parses a mobile update manifest JSON strictly for the given platform. Returns null if no newer build. */
    fun parseManifest(rawJson: String, platform: String = "android", localVersion: String = currentVersion()): MobileUpdateInfo? {
        val root = runCatching { JSONObject(rawJson) }.getOrNull() ?: return null
        val platformObj = root.optJSONObject("platforms")?.optJSONObject(platform)

        // Never treat a desktop-only latest.json (missing platform entry) as a mobile update.
        val source = when {
            platformObj != null -> platformObj
            root.optString("platform").equals(platform, ignoreCase = true) -> root
            root.has("apkUrl") && platform == "android" -> root
            else -> return null
        }

        val version = source.optString("version").ifBlank { root.optString("version") }.trim()
        if (version.isEmpty() || compareSemver(version, localVersion) <= 0) return null

        fun httpsOrNull(v: String): String? {
            val t = v.trim()
            return if (t.startsWith("https://", ignoreCase = true)) t else null
        }

        val apkUrl = httpsOrNull(source.optString("apkUrl").ifBlank { source.optString("url") })
        val storeUrl = httpsOrNull(source.optString("storeUrl").ifBlank { root.optString("storeUrl") })
        if (apkUrl == null && storeUrl == null) return null

        val sha256 = source.optString("sha256").trim().lowercase(Locale.US).ifBlank { null }
        val notes = source.optString("notes").ifBlank {
            source.optString("releaseNotes").ifBlank { root.optString("notes") }
        }.trim()

        return MobileUpdateInfo(
            version = version.removePrefix("v").removePrefix("V"),
            notes = notes,
            apkUrl = apkUrl,
            sha256 = sha256,
            storeUrl = storeUrl
        )
    }

    fun checkOnStartup(context: Context) {
        if (startupChecked) return
        startupChecked = true
        check(context.applicationContext, silent = true, autoDownload = true)
    }

    fun check(context: Context, silent: Boolean = false, autoDownload: Boolean = true) {
        val appCtx = context.applicationContext
        if (checkRunning || downloadRunning || status == MobileUpdateStatus.DOWNLOADED) return
        checkRunning = true
        mainHandler.post {
            if (!silent) status = MobileUpdateStatus.CHECKING
            errorMessage = null
        }

        executor.execute {
            try {
                val version = currentVersion()
                val rawJson = fetchTextIfOk(PRIMARY_URL) ?: fetchTextIfOk(FALLBACK_URL)
                if (rawJson == null) {
                    mainHandler.post {
                        if (!silent) {
                            status = MobileUpdateStatus.ERROR
                            errorMessage = "Could not check for updates — check your connection."
                        }
                    }
                    return@execute
                }

                val parsed = parseManifest(rawJson, platform = "android", localVersion = version)
                if (parsed == null) {
                    cleanupStaleDownloads(appCtx, keepVersion = null)
                    mainHandler.post {
                        status = MobileUpdateStatus.UP_TO_DATE
                        updateInfo = null
                        downloadedApkFile = null
                        errorMessage = null
                    }
                    return@execute
                }

                val cached = if (BuildConfig.SELF_UPDATE_ENABLED) existingValidApk(appCtx, parsed) else null
                if (cached != null) {
                    mainHandler.post {
                        updateInfo = parsed
                        downloadedApkFile = cached
                        downloadProgress = 100
                        status = MobileUpdateStatus.DOWNLOADED
                        errorMessage = null
                    }
                    return@execute
                }

                mainHandler.post {
                    updateInfo = parsed
                    downloadProgress = 0
                    status = MobileUpdateStatus.AVAILABLE
                    errorMessage = null
                }

                if (BuildConfig.SELF_UPDATE_ENABLED && autoDownload && parsed.apkUrl != null) {
                    startDownload(appCtx, parsed)
                }
            } catch (t: Throwable) {
                mainHandler.post {
                    if (silent) {
                        status = MobileUpdateStatus.IDLE
                    } else {
                        status = MobileUpdateStatus.ERROR
                        errorMessage = t.message ?: "Unable to check for updates"
                    }
                }
            } finally {
                checkRunning = false
            }
        }
    }

    fun retryDownload(context: Context) {
        val info = updateInfo ?: return
        if (!BuildConfig.SELF_UPDATE_ENABLED || info.apkUrl == null) {
            openStoreOrInstall(context)
            return
        }
        startDownload(context.applicationContext, info)
    }

    private fun startDownload(appCtx: Context, info: MobileUpdateInfo) {
        if (!BuildConfig.SELF_UPDATE_ENABLED) return
        val apkUrl = info.apkUrl ?: return
        if (downloadRunning) return
        downloadRunning = true
        mainHandler.post {
            status = MobileUpdateStatus.DOWNLOADING
            downloadProgress = 0
            errorMessage = null
        }

        executor.execute {
            val dir = File(appCtx.cacheDir, UPDATES_SUBDIR).apply { mkdirs() }
            val safeVer = info.version.replace(Regex("[^a-zA-Z0-9._-]"), "_")
            val target = File(dir, "clypra-$safeVer.apk")
            val tmp = File(dir, "clypra-$safeVer.apk.tmp")
            var conn: HttpURLConnection? = null
            try {
                val expectedSha = info.sha256?.trim()?.lowercase()?.takeIf { it.length == 64 && it.all { c -> c in '0'..'9' || c in 'a'..'f' } }
                    ?: error("Update manifest is missing a valid SHA-256 checksum")
                if (tmp.exists()) tmp.delete()
                conn = (URL(apkUrl).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 15_000
                    readTimeout = 30_000
                    instanceFollowRedirects = true
                    setRequestProperty("X-Clypra-Client", "clypra-android")
                }
                if (conn.responseCode !in 200..299) {
                    error("Download failed (HTTP ${conn.responseCode})")
                }
                val totalBytes = conn.contentLengthLong
                if (totalBytes > MAX_APK_BYTES) {
                    error("Update package exceeds maximum allowed size")
                }
                val digest = MessageDigest.getInstance("SHA-256")
                var downloaded = 0L
                var lastPct = -1
                conn.inputStream.use { inp ->
                    tmp.outputStream().use { out ->
                        val buf = ByteArray(16 * 1024)
                        while (true) {
                            val n = inp.read(buf)
                            if (n <= 0) break
                            downloaded += n
                            if (downloaded > MAX_APK_BYTES) error("Update package exceeds maximum allowed size")
                            out.write(buf, 0, n)
                            digest.update(buf, 0, n)
                            if (totalBytes > 0L) {
                                val pct = ((downloaded * 100L) / totalBytes).toInt().coerceIn(0, 99)
                                if (pct != lastPct) {
                                    lastPct = pct
                                    mainHandler.post { downloadProgress = pct }
                                }
                            }
                        }
                    }
                }

                val actual = digest.digest().joinToString("") { "%02x".format(it) }
                if (!actual.equals(expectedSha, ignoreCase = true)) {
                    error("Update checksum verification failed")
                }

                verifyApkSigningCertificate(appCtx, tmp)

                if (target.exists()) target.delete()
                if (!tmp.renameTo(target)) {
                    tmp.copyTo(target, overwrite = true)
                    tmp.delete()
                }
                cleanupStaleDownloads(appCtx, keepVersion = safeVer)

                mainHandler.post {
                    downloadedApkFile = target
                    downloadProgress = 100
                    status = MobileUpdateStatus.DOWNLOADED
                    errorMessage = null
                }
            } catch (t: Throwable) {
                runCatching { tmp.delete() }
                mainHandler.post {
                    status = MobileUpdateStatus.ERROR
                    errorMessage = t.message ?: "Failed to download update"
                }
            } finally {
                runCatching { conn?.disconnect() }
                downloadRunning = false
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun verifyApkSigningCertificate(context: Context, apkFile: File) {
        val pm = context.packageManager
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            android.content.pm.PackageManager.GET_SIGNING_CERTIFICATES
        } else {
            android.content.pm.PackageManager.GET_SIGNATURES
        }
        val installedInfo = pm.getPackageInfo(context.packageName, flags)
        val archiveInfo = pm.getPackageArchiveInfo(apkFile.absolutePath, flags)
            ?: error("Downloaded update package is invalid")
        fun certDigests(info: android.content.pm.PackageInfo): Set<String> {
            val sigs = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                val si = info.signingInfo ?: return emptySet()
                if (si.hasMultipleSigners()) si.apkContentsSigners else si.signingCertificateHistory
            } else {
                info.signatures
            } ?: return emptySet()
            return sigs.map { sig ->
                MessageDigest.getInstance("SHA-256").digest(sig.toByteArray()).joinToString("") { "%02x".format(it) }
            }.toSet()
        }
        val installedCerts = certDigests(installedInfo)
        val archiveCerts = certDigests(archiveInfo)
        if (installedCerts.isEmpty() || archiveCerts.isEmpty() || installedCerts.intersect(archiveCerts).isEmpty()) {
            error("Update package signing certificate does not match installed app")
        }
    }

    /** Requires explicit user action. Launches system package installer or Play Store URL. */
    fun openStoreOrInstall(context: Context): String? {
        val info = updateInfo ?: return null
        val apk = downloadedApkFile
        if (BuildConfig.SELF_UPDATE_ENABLED && status == MobileUpdateStatus.DOWNLOADED && apk != null && apk.exists()) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
                val permIntent = Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:${context.packageName}")
                ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                runCatching { context.startActivity(permIntent) }
                return "Allow \"Install unknown apps\" for Clypra, then tap Update again"
            }
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", apk)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            runCatching { context.startActivity(intent) }
                .onFailure { return it.message ?: "Could not open installer" }
            return null
        }

        val storeUrl = info.storeUrl
        if (storeUrl != null) {
            runCatching {
                context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(storeUrl)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }.onFailure { return it.message ?: "Could not open update link" }
            return null
        }
        return "Update package is not ready yet"
    }

    private fun fetchTextIfOk(urlStr: String): String? = runCatching {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            connectTimeout = 8_000
            readTimeout = 8_000
            instanceFollowRedirects = true
            setRequestProperty("X-Clypra-Client", "clypra-android")
            setRequestProperty("Accept", "application/json")
        }
        try {
            if (conn.responseCode in 200..299) {
                conn.inputStream.bufferedReader().use { it.readText() }
            } else {
                null
            }
        } finally {
            conn.disconnect()
        }
    }.getOrNull()

    private fun existingValidApk(appCtx: Context, info: MobileUpdateInfo): File? {
        val safeVer = info.version.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val file = File(File(appCtx.cacheDir, UPDATES_SUBDIR), "clypra-$safeVer.apk")
        if (!file.exists() || file.length() < 1024L) return null
        if (info.sha256 != null) {
            val md = MessageDigest.getInstance("SHA-256")
            file.inputStream().use { inp ->
                val buf = ByteArray(16 * 1024)
                while (true) {
                    val n = inp.read(buf)
                    if (n <= 0) break
                    md.update(buf, 0, n)
                }
            }
            val actual = md.digest().joinToString("") { "%02x".format(it) }
            if (!actual.equals(info.sha256, ignoreCase = true)) {
                runCatching { file.delete() }
                return null
            }
        }
        return file
    }

    private fun cleanupStaleDownloads(appCtx: Context, keepVersion: String?) {
        val dir = File(appCtx.cacheDir, UPDATES_SUBDIR)
        if (!dir.exists()) return
        val keepName = keepVersion?.let { "clypra-$it.apk" }
        dir.listFiles()?.forEach { f ->
            if (f.name != keepName) runCatching { f.delete() }
        }
    }
}
