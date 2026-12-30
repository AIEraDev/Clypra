package com.clypra.mobile.prototype.engine

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.clypra.mobile.prototype.model.Clip
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import kotlin.math.pow

data class ClipAnimKeyframe(
    val progress: Double,
    val value: Double,
    val easing: String? = null
)

data class ClipAnimTrack(
    val property: String,
    val keyframes: List<ClipAnimKeyframe>
)

data class ClipMotionPreset(
    val id: String,
    val name: String,
    val phase: String, // "in" | "out" | "loop"
    val defaultDuration: Double,
    val tracks: List<ClipAnimTrack>,
    val isFromApi: Boolean = false
)

data class ClipMotionSample(
    val opacityMul: Double = 1.0,
    val translateX: Double = 0.0,
    val translateY: Double = 0.0,
    val scaleMul: Double = 1.0,
    val rotationDeltaDeg: Double = 0.0
) {
    companion object {
        val IDENTITY = ClipMotionSample()
    }
}

/**
 * Shared keyframe-track animation engine matching Desktop's `/text-animations/{phase}`
 * and `/media-animations?category={phase}` schemas. Includes deterministic built-in presets
 * so animations work 100% offline and seamlessly merge live API presets when online.
 */
object ClipAnimationCatalog {
    private const val BASE_URL = "https://clypra-worker-api.abdulkabirmusa.com/api/v1"

    val builtinTextIn = listOf(
        ClipMotionPreset("fade-in", "Fade In", "in", 0.5, listOf(
            ClipAnimTrack("opacity", listOf(ClipAnimKeyframe(0.0, 0.0), ClipAnimKeyframe(1.0, 1.0, "easeOutCubic")))
        )),
        ClipMotionPreset("slide-up", "Slide Up", "in", 0.55, listOf(
            ClipAnimTrack("opacity", listOf(ClipAnimKeyframe(0.0, 0.0), ClipAnimKeyframe(0.55, 1.0, "easeOutCubic"), ClipAnimKeyframe(1.0, 1.0))),
            ClipAnimTrack("translateY", listOf(ClipAnimKeyframe(0.0, 44.0), ClipAnimKeyframe(1.0, 0.0, "easeOutCubic")))
        )),
        ClipMotionPreset("zoom-pop", "Zoom Pop", "in", 0.5, listOf(
            ClipAnimTrack("opacity", listOf(ClipAnimKeyframe(0.0, 0.0), ClipAnimKeyframe(0.4, 1.0, "easeOutQuad"), ClipAnimKeyframe(1.0, 1.0))),
            ClipAnimTrack("scale", listOf(ClipAnimKeyframe(0.0, 0.65), ClipAnimKeyframe(1.0, 1.0, "easeOutBack")))
        )),
        ClipMotionPreset("slide-left", "Slide Left", "in", 0.55, listOf(
            ClipAnimTrack("opacity", listOf(ClipAnimKeyframe(0.0, 0.0), ClipAnimKeyframe(0.6, 1.0, "easeOutCubic"), ClipAnimKeyframe(1.0, 1.0))),
            ClipAnimTrack("translateX", listOf(ClipAnimKeyframe(0.0, 64.0), ClipAnimKeyframe(1.0, 0.0, "easeOutCubic")))
        ))
    )

    val builtinTextOut = listOf(
        ClipMotionPreset("fade-out", "Fade Out", "out", 0.5, listOf(
            ClipAnimTrack("opacity", listOf(ClipAnimKeyframe(0.0, 1.0), ClipAnimKeyframe(1.0, 0.0, "easeInCubic")))
        )),
        ClipMotionPreset("slide-down", "Slide Down", "out", 0.5, listOf(
            ClipAnimTrack("opacity", listOf(ClipAnimKeyframe(0.0, 1.0), ClipAnimKeyframe(1.0, 0.0, "easeInCubic"))),
            ClipAnimTrack("translateY", listOf(ClipAnimKeyframe(0.0, 0.0), ClipAnimKeyframe(1.0, 44.0, "easeInCubic")))
        )),
        ClipMotionPreset("zoom-out", "Zoom Out", "out", 0.45, listOf(
            ClipAnimTrack("opacity", listOf(ClipAnimKeyframe(0.0, 1.0), ClipAnimKeyframe(1.0, 0.0, "easeInQuad"))),
            ClipAnimTrack("scale", listOf(ClipAnimKeyframe(0.0, 1.0), ClipAnimKeyframe(1.0, 0.72, "easeInCubic")))
        ))
    )

    val builtinTextLoop = listOf(
        ClipMotionPreset("pulse", "Pulse", "loop", 1.4, listOf(
            ClipAnimTrack("scale", listOf(ClipAnimKeyframe(0.0, 1.0, "easeInOut"), ClipAnimKeyframe(0.5, 1.07, "easeInOut"), ClipAnimKeyframe(1.0, 1.0)))
        )),
        ClipMotionPreset("float", "Float", "loop", 1.8, listOf(
            ClipAnimTrack("translateY", listOf(ClipAnimKeyframe(0.0, 0.0, "easeInOut"), ClipAnimKeyframe(0.5, -8.0, "easeInOut"), ClipAnimKeyframe(1.0, 0.0)))
        )),
        ClipMotionPreset("sway", "Sway", "loop", 1.8, listOf(
            ClipAnimTrack("rotation", listOf(ClipAnimKeyframe(0.0, 0.0, "easeInOut"), ClipAnimKeyframe(0.25, -3.5, "easeInOut"), ClipAnimKeyframe(0.75, 3.5, "easeInOut"), ClipAnimKeyframe(1.0, 0.0)))
        ))
    )

    val builtinMediaIn = listOf(
        ClipMotionPreset("m-fade-in", "Fade In", "in", 0.6, builtinTextIn[0].tracks),
        ClipMotionPreset("m-zoom-in", "Zoom In", "in", 0.65, builtinTextIn[2].tracks),
        ClipMotionPreset("m-slide-up", "Rise", "in", 0.6, builtinTextIn[1].tracks)
    )

    val builtinMediaOut = listOf(
        ClipMotionPreset("m-fade-out", "Fade Out", "out", 0.6, builtinTextOut[0].tracks),
        ClipMotionPreset("m-zoom-out", "Zoom Out", "out", 0.6, builtinTextOut[2].tracks)
    )

    val builtinMediaLoop = listOf(
        ClipMotionPreset("m-pulse", "Breath", "loop", 2.0, listOf(
            ClipAnimTrack("scale", listOf(ClipAnimKeyframe(0.0, 1.0, "easeInOut"), ClipAnimKeyframe(0.5, 1.045, "easeInOut"), ClipAnimKeyframe(1.0, 1.0)))
        )),
        ClipMotionPreset("m-float", "Float", "loop", 2.2, builtinTextLoop[1].tracks)
    )

    var textIn by mutableStateOf(builtinTextIn); private set
    var textOut by mutableStateOf(builtinTextOut); private set
    var textLoop by mutableStateOf(builtinTextLoop); private set
    var mediaIn by mutableStateOf(builtinMediaIn); private set
    var mediaOut by mutableStateOf(builtinMediaOut); private set
    var mediaLoop by mutableStateOf(builtinMediaLoop); private set
    var isSyncing by mutableStateOf(false); private set
    var hasSyncedApi by mutableStateOf(false); private set

    private var index: Map<String, ClipMotionPreset> = buildIndex()

    @Volatile
    private var cacheFile: java.io.File? = null

    fun configureCacheDir(filesDir: java.io.File) {
        val dir = java.io.File(filesDir, "catalog_cache").apply { if (!exists()) mkdirs() }
        cacheFile = java.io.File(dir, "clip_animations.json")
        loadFromDisk()
    }

    private fun saveToDisk() {
        val file = cacheFile ?: return
        runCatching {
            val root = JSONObject()
            fun encodeList(list: List<ClipMotionPreset>): org.json.JSONArray = org.json.JSONArray().apply {
                list.filter { it.isFromApi }.forEach { p ->
                    put(JSONObject().apply {
                        put("id", p.id)
                        put("name", p.name)
                        put("phase", p.phase)
                        put("defaultDuration", p.defaultDuration)
                        put("tracks", org.json.JSONArray().apply {
                            p.tracks.forEach { t ->
                                put(JSONObject().apply {
                                    put("property", t.property)
                                    put("keyframes", org.json.JSONArray().apply {
                                        t.keyframes.forEach { kf ->
                                            put(JSONObject().apply {
                                                put("progress", kf.progress)
                                                put("value", kf.value)
                                                kf.easing?.let { put("easing", it) }
                                            })
                                        }
                                    })
                                })
                            }
                        })
                    })
                }
            }
            root.put("textIn", encodeList(textIn))
            root.put("textOut", encodeList(textOut))
            root.put("textLoop", encodeList(textLoop))
            root.put("mediaIn", encodeList(mediaIn))
            root.put("mediaOut", encodeList(mediaOut))
            root.put("mediaLoop", encodeList(mediaLoop))
            val tmp = java.io.File(file.parentFile, "${file.name}.tmp")
            tmp.writeText(root.toString())
            if (!tmp.renameTo(file)) {
                file.writeText(root.toString())
                tmp.delete()
            }
        }
    }

    private fun loadFromDisk() {
        val file = cacheFile ?: return
        if (!file.exists()) return
        runCatching {
            val root = JSONObject(file.readText())
            fun decodeList(key: String): List<ClipMotionPreset> {
                val arr = root.optJSONArray(key) ?: return emptyList()
                return buildList {
                    for (i in 0 until arr.length()) {
                        val obj = arr.optJSONObject(i) ?: continue
                        val id = obj.optString("id").takeIf { it.isNotEmpty() } ?: continue
                        val name = obj.optString("name", id)
                        val phase = obj.optString("phase", "in")
                        val defDur = obj.optDouble("defaultDuration", 0.6)
                        val rawTracks = obj.optJSONArray("tracks") ?: continue
                        val tracks = buildList {
                            for (t in 0 until rawTracks.length()) {
                                val to = rawTracks.optJSONObject(t) ?: continue
                                val prop = to.optString("property").takeIf { it.isNotEmpty() } ?: continue
                                val kfsArr = to.optJSONArray("keyframes") ?: continue
                                val kfs = buildList {
                                    for (k in 0 until kfsArr.length()) {
                                        val ko = kfsArr.optJSONObject(k) ?: continue
                                        add(ClipAnimKeyframe(ko.optDouble("progress", 0.0), ko.optDouble("value", 0.0), ko.optString("easing").ifEmpty { null }))
                                    }
                                }
                                if (kfs.isNotEmpty()) add(ClipAnimTrack(prop, kfs))
                            }
                        }
                        if (tracks.isNotEmpty()) add(ClipMotionPreset(id, name, phase, defDur, tracks, isFromApi = true))
                    }
                }
            }
            val rIn = decodeList("textIn")
            val rOut = decodeList("textOut")
            val rLoop = decodeList("textLoop")
            val rmIn = decodeList("mediaIn")
            val rmOut = decodeList("mediaOut")
            val rmLoop = decodeList("mediaLoop")
            if (rIn.isNotEmpty()) textIn = merge(rIn, builtinTextIn)
            if (rOut.isNotEmpty()) textOut = merge(rOut, builtinTextOut)
            if (rLoop.isNotEmpty()) textLoop = merge(rLoop, builtinTextLoop)
            if (rmIn.isNotEmpty()) mediaIn = merge(rmIn, builtinMediaIn)
            if (rmOut.isNotEmpty()) mediaOut = merge(rmOut, builtinMediaOut)
            if (rmLoop.isNotEmpty()) mediaLoop = merge(rmLoop, builtinMediaLoop)
            index = buildIndex()
        }
    }

    private fun buildIndex(): Map<String, ClipMotionPreset> =
        (textIn + textOut + textLoop + mediaIn + mediaOut + mediaLoop).associateBy { it.id }

    fun presets(isMedia: Boolean, phase: String): List<ClipMotionPreset> = when {
        isMedia && phase == "in" -> mediaIn
        isMedia && phase == "out" -> mediaOut
        isMedia -> mediaLoop
        phase == "in" -> textIn
        phase == "out" -> textOut
        else -> textLoop
    }

    fun preset(id: String?): ClipMotionPreset? {
        if (id.isNullOrEmpty() || id == "none") return null
        return index[id]
    }

    suspend fun refreshAllIfNeeded(isOnline: Boolean, force: Boolean = false) {
        if (!isOnline || (hasSyncedApi && !force)) return
        isSyncing = true
        try {
            val results = withContext(Dispatchers.IO) {
                coroutineScope {
                    listOf(
                        async { fetchTextPhase("in") },
                        async { fetchTextPhase("out") },
                        async { fetchTextPhase("loop") },
                        async { fetchMediaCategory("in", "in") },
                        async { fetchMediaCategory("out", "out") },
                        async { fetchMediaCategory("combo", "loop") }
                    ).awaitAll()
                }
            }
            val rIn = results[0]
            val rOut = results[1]
            val rLoop = results[2]
            val rmIn = results[3]
            val rmOut = results[4]
            val rmCombo = results[5]
            if (rIn.isNotEmpty()) textIn = merge(rIn, builtinTextIn)
            if (rOut.isNotEmpty()) textOut = merge(rOut, builtinTextOut)
            if (rLoop.isNotEmpty()) textLoop = merge(rLoop, builtinTextLoop)
            if (rmIn.isNotEmpty()) mediaIn = merge(rmIn, builtinMediaIn)
            if (rmOut.isNotEmpty()) mediaOut = merge(rmOut, builtinMediaOut)
            if (rmCombo.isNotEmpty()) mediaLoop = merge(rmCombo, builtinMediaLoop)
            hasSyncedApi = true
            index = buildIndex()
            if (rIn.isNotEmpty() || rOut.isNotEmpty() || rLoop.isNotEmpty() || rmIn.isNotEmpty() || rmOut.isNotEmpty() || rmCombo.isNotEmpty()) {
                saveToDisk()
            }
        } finally {
            isSyncing = false
        }
    }

    private fun merge(remote: List<ClipMotionPreset>, builtin: List<ClipMotionPreset>): List<ClipMotionPreset> {
        val seen = mutableSetOf<String>()
        return (remote + builtin).filter { seen.add(it.id) }
    }

    private fun getJson(urlStr: String): String? = runCatching {
        val conn = URL(urlStr).openConnection() as HttpURLConnection
        conn.connectTimeout = 8000
        conn.readTimeout = 8000
        conn.setRequestProperty("User-Agent", "ClypraMobile/0.1 (Android)")
        conn.setRequestProperty("Accept", "application/json")
        if (conn.responseCode !in 200..299) { conn.disconnect(); return@runCatching null }
        val body = conn.inputStream.bufferedReader().use { it.readText() }
        conn.disconnect()
        body
    }.getOrNull()

    private fun fetchTextPhase(phase: String): List<ClipMotionPreset> {
        val body = getJson("$BASE_URL/text-animations/$phase") ?: return emptyList()
        return runCatching {
            val arr = org.json.JSONArray(body)
            val out = mutableListOf<ClipMotionPreset>()
            for (i in 0 until arr.length()) {
                val obj = arr.getJSONObject(i)
                val id = obj.optString("id")
                val rawTracks = obj.optJSONArray("tracks")
                if (id.isNotEmpty() && rawTracks != null) {
                    val name = obj.optString("name", id)
                    val defDur = obj.optDouble("defaultDuration", if (phase == "loop") 1.8 else 0.6)
                    val tracks = mutableListOf<ClipAnimTrack>()
                    for (t in 0 until rawTracks.length()) {
                        val to = rawTracks.getJSONObject(t)
                        val prop = to.optString("property")
                        val kfsArr = to.optJSONArray("keyframes")
                        if (prop.isNotEmpty() && kfsArr != null) {
                            val kfs = mutableListOf<ClipAnimKeyframe>()
                            for (k in 0 until kfsArr.length()) {
                                val ko = kfsArr.getJSONObject(k)
                                kfs.add(ClipAnimKeyframe(ko.optDouble("progress", 0.0), ko.optDouble("value", 0.0), ko.optString("easing").ifEmpty { null }))
                            }
                            if (kfs.isNotEmpty()) tracks.add(ClipAnimTrack(prop, kfs))
                        }
                    }
                    if (tracks.isNotEmpty()) out.add(ClipMotionPreset(id, name, phase, defDur, tracks, isFromApi = true))
                }
            }
            out
        }.getOrDefault(emptyList())
    }

    private fun fetchMediaCategory(category: String, phase: String): List<ClipMotionPreset> {
        val body = getJson("$BASE_URL/media-animations?category=$category&fields=summary") ?: return emptyList()
        return runCatching {
            val items = JSONObject(body).optJSONArray("items") ?: return emptyList()
            val out = mutableListOf<ClipMotionPreset>()
            for (i in 0 until items.length()) {
                val obj = items.getJSONObject(i)
                val id = obj.optString("slug").ifEmpty { obj.optString("id") }
                if (id.isNotEmpty()) {
                    val name = obj.optString("name", id)
                    val dir = obj.optString("direction", "left")
                    out.add(ClipMotionPreset(id, name, phase, if (phase == "loop") 1.8 else 0.65, synthesizedMediaTracks(id, phase, dir), isFromApi = true))
                }
            }
            out
        }.getOrDefault(emptyList())
    }

    private fun synthesizedMediaTracks(id: String, phase: String, direction: String): List<ClipAnimTrack> {
        if (phase == "loop") {
            return if (id.lowercase().contains("pulse")) {
                listOf(ClipAnimTrack("scale", listOf(ClipAnimKeyframe(0.0, 1.0, "easeInOut"), ClipAnimKeyframe(0.5, 1.06, "easeInOut"), ClipAnimKeyframe(1.0, 1.0))))
            } else {
                listOf(ClipAnimTrack("translateY", listOf(ClipAnimKeyframe(0.0, 0.0, "easeInOut"), ClipAnimKeyframe(0.5, -10.0, "easeInOut"), ClipAnimKeyframe(1.0, 0.0))))
            }
        }
        val (dx, dy) = when (direction) {
            "left" -> -120.0 to 0.0
            "right" -> 120.0 to 0.0
            "top" -> 0.0 to -90.0
            else -> 0.0 to 90.0
        }
        return if (phase == "out") {
            listOf(
                ClipAnimTrack("opacity", listOf(ClipAnimKeyframe(0.0, 1.0), ClipAnimKeyframe(1.0, 0.0, "easeInCubic"))),
                ClipAnimTrack("translateX", listOf(ClipAnimKeyframe(0.0, 0.0), ClipAnimKeyframe(1.0, dx * 0.6, "easeInCubic"))),
                ClipAnimTrack("translateY", listOf(ClipAnimKeyframe(0.0, 0.0), ClipAnimKeyframe(1.0, dy * 0.6, "easeInCubic")))
            )
        } else {
            listOf(
                ClipAnimTrack("opacity", listOf(ClipAnimKeyframe(0.0, 0.0), ClipAnimKeyframe(0.55, 1.0, "easeOutCubic"), ClipAnimKeyframe(1.0, 1.0))),
                ClipAnimTrack("translateX", listOf(ClipAnimKeyframe(0.0, dx, "easeOutCubic"), ClipAnimKeyframe(1.0, 0.0))),
                ClipAnimTrack("translateY", listOf(ClipAnimKeyframe(0.0, dy, "easeOutCubic"), ClipAnimKeyframe(1.0, 0.0)))
            )
        }
    }

    fun evaluate(clip: Clip, playheadSec: Double): ClipMotionSample {
        val localSec = playheadSec - clip.startTimeSec
        val dur = clip.durationSec.coerceAtLeast(0.05)
        if (localSec < 0.0 || localSec > dur) return ClipMotionSample.IDENTITY

        var op = 1.0
        var tx = 0.0
        var ty = 0.0
        var sc = 1.0
        var rot = 0.0

        fun apply(p: ClipMotionPreset, progress: Double) {
            for (tr in p.tracks) {
                val v = interpolate(tr.keyframes, progress)
                when (tr.property) {
                    "opacity" -> op *= v.coerceIn(0.0, 1.5)
                    "scale" -> sc *= v.coerceAtLeast(0.05)
                    "translateX" -> tx += v
                    "translateY" -> ty += v
                    "rotation" -> rot += v
                }
            }
        }

        preset(clip.animInId)?.let { pIn ->
            val inDur = (clip.animInDuration?.toDouble() ?: pIn.defaultDuration).coerceIn(0.1, dur)
            if (localSec < inDur) apply(pIn, (localSec / inDur).coerceIn(0.0, 1.0))
        }
        preset(clip.animOutId)?.let { pOut ->
            val outDur = (clip.animOutDuration?.toDouble() ?: pOut.defaultDuration).coerceIn(0.1, dur)
            val remaining = dur - localSec
            if (remaining < outDur) apply(pOut, (1.0 - (remaining / outDur)).coerceIn(0.0, 1.0))
        }
        preset(clip.animLoopId)?.let { pLoop ->
            val speed = (clip.animLoopSpeed?.toDouble() ?: 1.0).coerceIn(0.25, 3.0)
            val period = (pLoop.defaultDuration / speed).coerceAtLeast(0.3)
            val prog = (localSec % period) / period
            apply(pLoop, prog.coerceIn(0.0, 1.0))
        }
        return ClipMotionSample(op, tx, ty, sc, rot)
    }

    private fun interpolate(kfs: List<ClipAnimKeyframe>, progress: Double): Double {
        if (kfs.isEmpty()) return 0.0
        if (progress <= kfs.first().progress) return kfs.first().value
        if (progress >= kfs.last().progress) return kfs.last().value
        for (i in 0 until kfs.size - 1) {
            val a = kfs[i]
            val b = kfs[i + 1]
            if (progress in a.progress..b.progress) {
                val span = (b.progress - a.progress).coerceAtLeast(0.0001)
                val t = (progress - a.progress) / span
                val eased = applyEasing(t, b.easing ?: a.easing)
                return a.value + (b.value - a.value) * eased
            }
        }
        return kfs.last().value
    }

    private fun applyEasing(t: Double, name: String?): Double {
        val x = t.coerceIn(0.0, 1.0)
        return when (name) {
            "easeOutQuad" -> 1.0 - (1.0 - x) * (1.0 - x)
            "easeInQuad" -> x * x
            "easeOutCubic" -> 1.0 - (1.0 - x).pow(3.0)
            "easeInCubic" -> x * x * x
            "easeInOut" -> if (x < 0.5) 2.0 * x * x else 1.0 - (-2.0 * x + 2.0).pow(2.0) / 2.0
            "easeOutBack" -> {
                val c1 = 1.70158
                val c3 = c1 + 1.0
                1.0 + c3 * (x - 1.0).pow(3.0) + c1 * (x - 1.0).pow(2.0)
            }
            else -> x
        }
    }
}
