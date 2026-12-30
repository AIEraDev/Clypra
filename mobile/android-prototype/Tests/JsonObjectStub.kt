package org.json

/** Minimal pure-JVM stub of Android's org.json.JSONObject for host unit tests only. */
open class JSONObject() {
    private val map = LinkedHashMap<String, Any?>()

    constructor(raw: String) : this() {
        val trimmed = raw.trim()
        if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return
        val body = trimmed.substring(1, trimmed.length - 1)
        if (body.isBlank()) return
        val pairs = mutableListOf<String>()
        var depth = 0
        var inStr = false
        var start = 0
        for (i in body.indices) {
            val ch = body[i]
            if (ch == '"' && (i == 0 || body[i - 1] != '\\')) inStr = !inStr
            else if (!inStr) {
                if (ch == '{' || ch == '[') depth++
                else if (ch == '}' || ch == ']') depth--
                else if (ch == ',' && depth == 0) {
                    pairs.add(body.substring(start, i))
                    start = i + 1
                }
            }
        }
        pairs.add(body.substring(start))
        for (pair in pairs) {
            val idx = pair.indexOf(':')
            if (idx <= 0) continue
            val k = pair.substring(0, idx).trim().trim('"')
            val v = pair.substring(idx + 1).trim()
            map[k] = when {
                v == "null" -> null
                v.startsWith("{") && v.endsWith("}") -> JSONObject(v)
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
    fun optJSONObject(key: String): JSONObject? = map[key] as? JSONObject
    fun opt(key: String): Any? = map[key]
    fun isNull(key: String): Boolean = !map.containsKey(key) || map[key] == null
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
