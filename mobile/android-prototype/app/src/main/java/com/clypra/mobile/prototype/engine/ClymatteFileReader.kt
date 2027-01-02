package com.clypra.mobile.prototype.engine

import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.channels.FileChannel
import kotlin.math.abs

/** Read-only decoder for desktop baked `.clymatte` v1 containers. */
class ClymatteFileReader(
    file: File,
    expectedSourceClipHash: ByteArray? = null
) : AutoCloseable {
    data class Frame(val timestampUs: Long, val width: Int, val height: Int, val alpha: ByteArray)
    data class Entry(val timestampUs: Long, val offset: Long, val length: Int)

    private val raf = RandomAccessFile(file, "r")
    private val channel = raf.channel
    private val bytes: ByteBuffer = channel.map(FileChannel.MapMode.READ_ONLY, 0, channel.size()).order(ByteOrder.LITTLE_ENDIAN)
    private val entries: List<Entry>
    private val codec: Int
    private val frameLength: Int
    val width: Int
    val height: Int
    val fpsNumerator: Int
    val fpsDenominator: Int
    val modelSignature: ByteArray
    val sourceClipHash: ByteArray

    init {
        require(bytes.limit() >= 96) { "Invalid .clymatte header" }
        val magic = ByteArray(8)
        val magicView = bytes.duplicate()
        magicView.position(0)
        magicView.get(magic)
        require(magic.contentEquals("CLYMATTE".toByteArray(Charsets.US_ASCII))) { "Invalid .clymatte magic" }
        val header = bytes.duplicate().order(ByteOrder.LITTLE_ENDIAN)
        require(header.getShort(8).toInt() and 0xffff == 1) { "Unsupported .clymatte version" }
        codec = header.getShort(10).toInt() and 0xffff
        require(codec == 0 || codec == 1) { "Unsupported .clymatte codec" }
        width = header.getShort(12).toInt() and 0xffff
        height = header.getShort(14).toInt() and 0xffff
        val frameCount = header.getInt(16)
        fpsNumerator = header.getInt(20)
        fpsDenominator = header.getInt(24)
        require(width in 1..8192 && height in 1..8192 && frameCount in 1..1_000_000 && fpsNumerator > 0 && fpsDenominator > 0) {
            "Invalid .clymatte dimensions or frame rate"
        }
        frameLength = Math.multiplyExact(width, height)
        require(frameLength <= 67_108_864) { "Matte frame is too large" }
        val indexLength = Math.multiplyExact(frameCount, 24)
        val indexStart = bytes.limit() - indexLength
        require(indexStart >= 96) { "Invalid .clymatte index" }
        modelSignature = ByteArray(32).also { header.position(28); header.get(it) }
        sourceClipHash = ByteArray(32).also { header.position(60); header.get(it) }
        if (expectedSourceClipHash != null) require(expectedSourceClipHash.contentEquals(sourceClipHash)) {
            "Stale .clymatte source hash"
        }

        val parsed = ArrayList<Entry>(frameCount)
        var previous = -1L
        for (i in 0 until frameCount) {
            val pos = indexStart + i * 24
            val timestamp = header.getLong(pos)
            val offset = header.getLong(pos + 8)
            val length = header.getInt(pos + 16)
            require(offset >= 96 && length > 0 && offset <= Long.MAX_VALUE - length && offset + length <= indexStart.toLong()) {
                "Corrupt .clymatte frame entry"
            }
            require(i == 0 || timestamp >= previous) { "Non-monotonic .clymatte timestamps" }
            require(codec != 0 || length == frameLength) { "Raw .clymatte frame has wrong size" }
            parsed.add(Entry(timestamp, offset, length))
            previous = timestamp
        }
        entries = parsed
    }

    fun frame(timestampUs: Long, toleranceUs: Long = 50_000): Frame? {
        val entry = entries.minByOrNull { abs(it.timestampUs - timestampUs) } ?: return null
        if (abs(entry.timestampUs - timestampUs) > toleranceUs) return null
        val payload = ByteArray(entry.length)
        val payloadView = bytes.duplicate()
        payloadView.position(entry.offset.toInt())
        payloadView.get(payload)
        val alpha = if (codec == 0) payload else decompressSizePrefixedLz4(payload, frameLength)
        require(alpha.size == frameLength) { "Decoded matte frame has wrong size" }
        return Frame(entry.timestampUs, width, height, alpha)
    }

    override fun close() {
        channel.close()
        raf.close()
    }

    private fun decompressSizePrefixedLz4(input: ByteArray, expectedLength: Int): ByteArray {
        require(input.size >= 5) { "Malformed LZ4 matte frame" }
        val declared = ByteBuffer.wrap(input, 0, 4).order(ByteOrder.LITTLE_ENDIAN).int
        require(declared == expectedLength) { "Unexpected LZ4 matte frame size" }
        val output = ByteArray(expectedLength)
        var source = 4
        var target = 0
        while (source < input.size) {
            val token = input[source++].toInt() and 0xff
            var literals = token ushr 4
            if (literals == 15) {
                var extra: Int
                do {
                    require(source < input.size) { "Malformed LZ4 literal length" }
                    extra = input[source++].toInt() and 0xff
                    literals = Math.addExact(literals, extra)
                } while (extra == 255)
            }
            require(literals <= input.size - source && target + literals <= expectedLength) { "Malformed LZ4 literals" }
            input.copyInto(output, target, source, source + literals)
            source += literals
            target += literals
            if (source == input.size) break
            require(source + 2 <= input.size) { "Malformed LZ4 offset" }
            val offset = (input[source].toInt() and 0xff) or ((input[source + 1].toInt() and 0xff) shl 8)
            source += 2
            require(offset > 0 && offset <= target) { "Invalid LZ4 match offset" }
            var match = (token and 0x0f) + 4
            if ((token and 0x0f) == 15) {
                var extra: Int
                do {
                    require(source < input.size) { "Malformed LZ4 match length" }
                    extra = input[source++].toInt() and 0xff
                    match = Math.addExact(match, extra)
                } while (extra == 255)
            }
            require(target + match <= expectedLength) { "LZ4 output exceeds frame size" }
            repeat(match) {
                output[target] = output[target - offset]
                target += 1
            }
        }
        require(target == expectedLength) { "Incomplete LZ4 matte frame" }
        return output
    }
}
