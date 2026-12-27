package org.json

/** Minimal pure-JVM stub of Android's org.json.JSONObject for host unit tests only. */
open class JSONObject() {
    private val map = LinkedHashMap<String, Any?>()

    constructor(raw: String) : this() {
        val body = raw.trim().removePrefix("{").removeSuffix("}")
        if (body.isBlank()) return
        for (pair in body.split(",")) {
            val idx = pair.indexOf(':')
            if (idx <= 0) continue
            val k = pair.substring(0, idx).trim().trim('"')
            val v = pair.substring(idx + 1).trim()
            map[k] = when {
                v.startsWith("\"") && v.endsWith("\"") -> v.substring(1, v.length - 1)
                v == "true" -> true
                v == "false" -> false
                v.toDoubleOrNull() != null -> v.toDouble()
                else -> v
            }
        }
    }

    fun put(key: String, value: Any?): JSONObject {
        map[key] = value
        return this
    }

    fun optString(key: String, fallback: String = ""): String = map[key]?.toString() ?: fallback
    fun optBoolean(key: String, fallback: Boolean = false): Boolean = map[key] as? Boolean ?: fallback
    fun optDouble(key: String, fallback: Double = 0.0): Double = (map[key] as? Number)?.toDouble() ?: fallback
    fun has(key: String): Boolean = map.containsKey(key)

    override fun toString(): String = map.entries.joinToString(",", "{", "}") { (k, v) ->
        val enc = when (v) {
            null -> "null"
            is String -> "\"${v.replace("\\", "\\\\").replace("\"", "\\\"")}\""
            is Boolean, is Number -> v.toString()
            else -> "\"$v\""
        }
        "\"$k\":$enc"
    }
}
