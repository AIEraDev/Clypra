package com.clypra.mobile.prototype.engine

import android.content.Context
import com.clypra.mobile.prototype.model.Project
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.URL
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

data class LocalSendPeer(
    val alias: String,
    val deviceModel: String?,
    val deviceType: String?,
    val fingerprint: String,
    val ip: String,
    val port: Int
) {
    val id: String get() = "$ip:$port"
}

data class LocalSendFileSpec(
    val id: String,
    val fileName: String,
    val file: File,
    val sizeBytes: Long,
    val mimeType: String
)

object LocalSendHelpers {
    val defaultPorts = listOf(53317, 53318, 53319)

    fun mimeTypeForFileName(fileName: String): String {
        return when (fileName.substringAfterLast('.', "").lowercase()) {
            "mp4", "m4v" -> "video/mp4"
            "mov" -> "video/quicktime"
            "mkv" -> "video/x-matroska"
            "webm" -> "video/webm"
            "jpg", "jpeg" -> "image/jpeg"
            "png" -> "image/png"
            "webp" -> "image/webp"
            "gif" -> "image/gif"
            "mp3" -> "audio/mpeg"
            "m4a", "aac" -> "audio/mp4"
            "wav" -> "audio/wav"
            "pdf" -> "application/pdf"
            "zip" -> "application/zip"
            "json" -> "application/json"
            "srt", "vtt", "txt" -> "text/plain"
            else -> "application/octet-stream"
        }
    }

    fun parseEndpoint(raw: String): Pair<String, Int>? {
        var s = raw.trim()
        if (s.isEmpty()) return null
        if (s.lowercase().startsWith("http://")) s = s.substring(7)
        val slash = s.indexOf('/')
        if (slash >= 0) s = s.substring(0, slash)
        val parts = s.split(":", limit = 2)
        val host = parts[0].trim()
        if (host.isEmpty() || !isAllowedLanHost(host)) return null
        return if (parts.size == 2) {
            val port = parts[1].toIntOrNull() ?: return null
            if (port !in 1..65535) null else host to port
        } else {
            host to defaultPorts[0]
        }
    }

    fun isAllowedLanHost(host: String): Boolean {
        val lower = host.lowercase()
        if (lower == "localhost" || lower == "127.0.0.1" || lower.endsWith(".local")) return true
        val octets = lower.split(".").mapNotNull { it.toIntOrNull() }
        if (octets.size != 4 || octets.any { it !in 0..255 }) return false
        val (a, b) = octets[0] to octets[1]
        return a == 10 || a == 127 || (a == 192 && b == 168) || (a == 172 && b in 16..31)
    }

    fun sanitizeFileName(raw: String): String =
        raw.replace('/', '_').replace('\\', '_').trim().ifEmpty { "clypra_file" }

    fun mimeTypeFor(file: File): String = when (file.extension.lowercase()) {
        "mp4", "m4v" -> "video/mp4"
        "mov" -> "video/quicktime"
        "mkv" -> "video/x-matroska"
        "m4a", "aac" -> "audio/mp4"
        "mp3" -> "audio/mpeg"
        "wav" -> "audio/wav"
        "jpg", "jpeg" -> "image/jpeg"
        "png" -> "image/png"
        "json" -> "application/json"
        else -> "application/octet-stream"
    }

    fun buildPrepareUploadJson(alias: String, fingerprint: String, files: List<LocalSendFileSpec>): String {
        val filesObj = JSONObject()
        for (f in files) {
            filesObj.put(
                f.id,
                JSONObject()
                    .put("id", f.id)
                    .put("fileName", sanitizeFileName(f.fileName))
                    .put("size", f.sizeBytes)
                    .put("fileType", f.mimeType)
            )
        }
        return JSONObject()
            .put(
                "info",
                JSONObject()
                    .put("alias", alias)
                    .put("deviceType", "mobile")
                    .put("fingerprint", fingerprint)
            )
            .put("files", filesObj)
            .toString()
    }

    fun localLanPrefix(): String? = runCatching {
        val interfaces = NetworkInterface.getNetworkInterfaces() ?: return null
        for (nif in interfaces) {
            if (!nif.isUp || nif.isLoopback) continue
            for (addr in nif.inetAddresses) {
                if (addr is Inet4Address && !addr.isLoopbackAddress) {
                    val ip = addr.hostAddress ?: continue
                    val parts = ip.split(".")
                    if (parts.size == 4 && isAllowedLanHost(ip)) {
                        return parts.take(3).joinToString(".")
                    }
                }
            }
        }
        null
    }.getOrNull()
}

/**
 * Real LocalSend v2 HTTP client matching desktop `src-tauri/src/transfer/server/routes.rs`.
 */
object LocalSendClient {
    private const val ALIAS = "Clypra Android"
    private val cancelFlag = AtomicBoolean(false)
    @Volatile private var activeSessionId: String? = null
    @Volatile private var activePeer: LocalSendPeer? = null

    fun fingerprint(context: Context): String {
        val prefs = context.getSharedPreferences("clypra_localsend", Context.MODE_PRIVATE)
        prefs.getString("fingerprint", null)?.takeIf { it.isNotBlank() }?.let { return it }
        val fresh = UUID.randomUUID().toString().lowercase()
        prefs.edit().putString("fingerprint", fresh).apply()
        return fresh
    }

    fun cancel() {
        cancelFlag.set(true)
        val sid = activeSessionId
        val peer = activePeer
        activeSessionId = null
        if (sid != null && peer != null) {
            Thread {
                runCatching {
                    val conn = (URL("http://${peer.ip}:${peer.port}/api/localsend/v2/cancel?sessionId=$sid").openConnection() as HttpURLConnection).apply {
                        requestMethod = "POST"
                        connectTimeout = 2_000
                        readTimeout = 2_000
                    }
                    conn.responseCode
                    conn.disconnect()
                }
            }.start()
        }
    }

    suspend fun discoverPeers(): List<LocalSendPeer> = withContext(Dispatchers.IO) {
        cancelFlag.set(false)
        val found = mutableListOf<LocalSendPeer>()
        val seenFp = mutableSetOf<String>()
        for (port in LocalSendHelpers.defaultPorts) {
            probe("127.0.0.1", port, 350)?.let { p ->
                if (seenFp.add(p.fingerprint)) found.add(p)
            }
        }
        val prefix = LocalSendHelpers.localLanPrefix() ?: return@withContext found
        val candidates = (1..254).map { "$prefix.$it" }
        for (chunk in candidates.chunked(32)) {
            if (cancelFlag.get()) break
            val results = coroutineScope {
                chunk.map { ip -> async { probe(ip, LocalSendHelpers.defaultPorts[0], 450) } }.awaitAll()
            }
            for (p in results) {
                if (p != null && seenFp.add(p.fingerprint)) found.add(p)
            }
        }
        found
    }

    suspend fun probeManual(raw: String): Result<LocalSendPeer> = withContext(Dispatchers.IO) {
        val (host, port) = LocalSendHelpers.parseEndpoint(raw)
            ?: return@withContext Result.failure(IllegalArgumentException("Enter a valid LAN IP (e.g. 192.168.1.25:53317)."))
        val peer = probe(host, port, 1_800)
            ?: return@withContext Result.failure(RuntimeException("No Clypra Desktop found at $host:$port."))
        Result.success(peer)
    }

    suspend fun sendFiles(
        context: Context,
        files: List<LocalSendFileSpec>,
        peer: LocalSendPeer,
        onStatus: (String) -> Unit,
        onProgress: (Float, String) -> Unit
    ): Result<Int> = withContext(Dispatchers.IO) {
        if (files.isEmpty()) return@withContext Result.failure(IllegalStateException("No files ready to send."))
        cancelFlag.set(false)
        activePeer = peer
        val fp = fingerprint(context)

        // 1. Register (best effort)
        runCatching {
            val reg = JSONObject()
                .put("alias", ALIAS)
                .put("version", "2.0")
                .put("deviceType", "mobile")
                .put("fingerprint", fp)
                .put("port", LocalSendHelpers.defaultPorts[0])
                .put("protocol", "http")
                .toString()
            val conn = (URL("http://${peer.ip}:${peer.port}/api/localsend/v2/register").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                connectTimeout = 3_000
                readTimeout = 3_000
                setRequestProperty("Content-Type", "application/json")
            }
            conn.outputStream.use { it.write(reg.toByteArray()) }
            conn.responseCode
            conn.disconnect()
        }
        if (cancelFlag.get()) return@withContext Result.failure(RuntimeException("Cancelled"))

        // 2. prepare-upload
        onStatus("Waiting for approval on ${peer.alias}…")
        val prepBody = LocalSendHelpers.buildPrepareUploadJson(ALIAS, fp, files)
        val prepConn = try {
            (URL("http://${peer.ip}:${peer.port}/api/localsend/v2/prepare-upload").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                connectTimeout = 5_000
                readTimeout = 65_000
                setRequestProperty("Content-Type", "application/json")
            }
        } catch (t: Throwable) {
            return@withContext Result.failure(t)
        }
        val (sessionId, tokenMap) = try {
            prepConn.outputStream.use { it.write(prepBody.toByteArray()) }
            val code = prepConn.responseCode
            when (code) {
                403 -> return@withContext Result.failure(RuntimeException("Declined on Clypra Desktop."))
                429 -> return@withContext Result.failure(RuntimeException("Desktop has too many pending requests."))
                in 200..299 -> {
                    val text = prepConn.inputStream.bufferedReader().readText()
                    val obj = JSONObject(text)
                    val sid = obj.getString("sessionId")
                    val filesObj = obj.getJSONObject("files")
                    val map = mutableMapOf<String, String>()
                    for (k in filesObj.keys()) map[k] = filesObj.getString(k)
                    sid to map
                }
                else -> return@withContext Result.failure(RuntimeException("Desktop rejected transfer (HTTP $code)."))
            }
        } catch (t: Throwable) {
            return@withContext Result.failure(RuntimeException("Could not reach ${peer.alias}: ${t.message}"))
        } finally {
            prepConn.disconnect()
        }

        activeSessionId = sessionId

        // 3. Stream uploads with live byte progress
        val totalBytes = files.sumOf { it.sizeBytes }.coerceAtLeast(1L)
        var sentBytes = 0L
        for (file in files) {
            if (cancelFlag.get()) return@withContext Result.failure(RuntimeException("Cancelled"))
            val token = tokenMap[file.id] ?: continue
            val url = URL("http://${peer.ip}:${peer.port}/api/localsend/v2/upload?sessionId=$sessionId&fileId=${file.id}&token=$token&offset=0")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                connectTimeout = 5_000
                readTimeout = 300_000
                setFixedLengthStreamingMode(file.sizeBytes)
                setRequestProperty("Content-Type", file.mimeType)
            }
            try {
                FileInputStream(file.file).use { inp ->
                    conn.outputStream.use { out ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            if (cancelFlag.get()) return@withContext Result.failure(RuntimeException("Cancelled"))
                            val n = inp.read(buf)
                            if (n <= 0) break
                            out.write(buf, 0, n)
                            sentBytes += n
                            onProgress((sentBytes.toFloat() / totalBytes.toFloat()).coerceIn(0f, 1f), file.fileName)
                        }
                    }
                }
                val code = conn.responseCode
                if (code !in 200..299) {
                    return@withContext Result.failure(RuntimeException("Upload failed for ${file.fileName} (HTTP $code)."))
                }
            } finally {
                conn.disconnect()
            }
        }

        activeSessionId = null
        Result.success(files.size)
    }

    private fun probe(ip: String, port: Int, timeoutMs: Int): LocalSendPeer? = runCatching {
        val conn = (URL("http://$ip:$port/api/localsend/v2/info").openConnection() as HttpURLConnection).apply {
            connectTimeout = timeoutMs
            readTimeout = timeoutMs
        }
        try {
            if (conn.responseCode != 200) return@runCatching null
            val obj = JSONObject(conn.inputStream.bufferedReader().readText())
            val alias = obj.optString("alias", "").ifBlank { return@runCatching null }
            val fp = obj.optString("fingerprint", "").ifBlank { return@runCatching null }
            LocalSendPeer(
                alias = alias,
                deviceModel = obj.optString("deviceModel").ifBlank { null },
                deviceType = obj.optString("deviceType").ifBlank { null },
                fingerprint = fp,
                ip = ip,
                port = obj.optInt("port", port)
            )
        } finally {
            conn.disconnect()
        }
    }.getOrNull()

    fun collectProjectFiles(context: Context, project: Project): List<LocalSendFileSpec> {
        val specs = mutableListOf<LocalSendFileSpec>()
        val seen = mutableSetOf<String>()
        for (c in project.clips) {
            val path = c.mediaAssetId ?: continue
            val f = File(path)
            if (!seen.add(path) || !f.exists() || f.length() <= 0L) continue
            specs.add(
                LocalSendFileSpec(
                    id = "f-${specs.size + 1}",
                    fileName = LocalSendHelpers.sanitizeFileName(f.name),
                    file = f,
                    sizeBytes = f.length(),
                    mimeType = LocalSendHelpers.mimeTypeFor(f)
                )
            )
        }
        val safeName = LocalSendHelpers.sanitizeFileName(project.name.replace(" ", "_"))
        val manifest = File(context.cacheDir, "$safeName.clypra.json")
        val clipsArr = JSONArray()
        for (c in project.clips) {
            clipsArr.put(
                JSONObject()
                    .put("id", c.id)
                    .put("kind", c.kind.name)
                    .put("name", c.name)
                    .put("startTimeSec", c.startTimeSec)
                    .put("durationSec", c.durationSec)
                    .put("trimStartSec", c.trimStartSec)
                    .put("scale", c.scale)
                    .put("offsetX", c.offsetX)
                    .put("offsetY", c.offsetY)
                    .put("rotationDeg", c.rotationDeg)
                    .put("opacity", c.opacity)
                    .put("blendMode", c.blendMode)
                    .put("textContent", c.textContent)
                    .put("mediaFile", c.mediaAssetId?.let { File(it).name } ?: "")
            )
        }
        val json = JSONObject()
            .put("format", "clypra-mobile-handoff")
            .put("version", 1)
            .put("name", project.name)
            .put("width", project.width)
            .put("height", project.height)
            .put("fps", project.fps)
            .put("aspectRatio", project.aspectRatio)
            .put("clips", clipsArr)
            .toString(2)
        manifest.writeText(json)
        specs.add(0, LocalSendFileSpec("manifest", manifest.name, manifest, manifest.length(), "application/json"))
        return specs
    }

    fun latestExportFile(context: Context): LocalSendFileSpec? {
        val dir = File(context.filesDir, "exports")
        val best = dir.listFiles()
            ?.filter { it.isFile && it.extension.equals("mp4", ignoreCase = true) && !it.name.startsWith(".") && it.length() > 0L }
            ?.maxByOrNull { it.lastModified() }
            ?: return null
        return LocalSendFileSpec("export-mp4", best.name, best, best.length(), "video/mp4")
    }
}
