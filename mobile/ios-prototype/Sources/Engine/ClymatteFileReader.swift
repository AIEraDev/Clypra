import Foundation

/// Read-only decoder for desktop baked `.clymatte` v1 containers.
/// It validates every offset and length before reading frame data and never writes or bakes mattes.
struct ClymatteFileReader {
    struct Frame {
        let timestampUs: UInt64
        let width: Int
        let height: Int
        let alpha: Data
    }

    enum ReaderError: Error {
        case invalidHeader
        case unsupportedVersion
        case unsupportedCodec
        case invalidDimensions
        case invalidIndex
        case staleSource
        case malformedLZ4
    }

    private struct Entry {
        let timestampUs: UInt64
        let offset: Int
        let length: Int
    }

    private let bytes: Data
    private let entries: [Entry]
    private let codec: UInt16
    private let expectedFrameLength: Int
    let width: Int
    let height: Int
    let fpsNumerator: Int
    let fpsDenominator: Int
    let modelSignature: Data
    let sourceClipHash: Data

    init(data: Data, expectedSourceClipHash: Data? = nil) throws {
        guard data.count >= 96, data.prefix(8) == Data("CLYMATTE".utf8) else {
            throw ReaderError.invalidHeader
        }
        func u16(_ offset: Int) -> UInt16 {
            UInt16(data[offset]) | (UInt16(data[offset + 1]) << 8)
        }
        func u32(_ offset: Int) -> UInt32 {
            UInt32(data[offset]) | (UInt32(data[offset + 1]) << 8) | (UInt32(data[offset + 2]) << 16) | (UInt32(data[offset + 3]) << 24)
        }
        func u64(_ offset: Int) -> UInt64 {
            (0..<8).reduce(UInt64(0)) { $0 | (UInt64(data[offset + $1]) << UInt64($1 * 8)) }
        }

        guard u16(8) == 1 else { throw ReaderError.unsupportedVersion }
        let codec = u16(10)
        guard codec == 0 || codec == 1 else { throw ReaderError.unsupportedCodec }
        let width = Int(u16(12))
        let height = Int(u16(14))
        let frameCount = Int(u32(16))
        let fpsNumerator = Int(u32(20))
        let fpsDenominator = Int(u32(24))
        guard width > 0, height > 0, width <= 8192, height <= 8192,
              frameCount > 0, frameCount <= 1_000_000, fpsNumerator > 0, fpsDenominator > 0 else {
            throw ReaderError.invalidDimensions
        }
        let expectedFrameLength = width.multipliedReportingOverflow(by: height)
        guard !expectedFrameLength.overflow, expectedFrameLength.partialValue <= 67_108_864 else {
            throw ReaderError.invalidDimensions
        }
        let tableLength = frameCount.multipliedReportingOverflow(by: 24)
        guard !tableLength.overflow, tableLength.partialValue <= data.count - 96 else {
            throw ReaderError.invalidIndex
        }
        let indexStart = data.count - tableLength.partialValue
        var entries: [Entry] = []
        entries.reserveCapacity(frameCount)
        var priorTimestamp: UInt64 = 0
        for index in 0..<frameCount {
            let base = indexStart + index * 24
            let timestamp = u64(base)
            let offset64 = u64(base + 8)
            let length = Int(u32(base + 16))
            guard offset64 <= UInt64(Int.max), length > 0 else { throw ReaderError.invalidIndex }
            let offset = Int(offset64)
            let end = offset.addingReportingOverflow(length)
            guard offset >= 96, !end.overflow, end.partialValue <= indexStart,
                  (index == 0 || timestamp >= priorTimestamp),
                  (codec != 0 || length == expectedFrameLength.partialValue) else {
                throw ReaderError.invalidIndex
            }
            entries.append(Entry(timestampUs: timestamp, offset: offset, length: length))
            priorTimestamp = timestamp
        }
        let modelSignature = data.subdata(in: 28..<60)
        let sourceClipHash = data.subdata(in: 60..<92)
        if let expectedSourceClipHash, expectedSourceClipHash != sourceClipHash {
            throw ReaderError.staleSource
        }
        self.bytes = data
        self.entries = entries
        self.codec = codec
        self.expectedFrameLength = expectedFrameLength.partialValue
        self.width = width
        self.height = height
        self.fpsNumerator = fpsNumerator
        self.fpsDenominator = fpsDenominator
        self.modelSignature = modelSignature
        self.sourceClipHash = sourceClipHash
    }

    init(url: URL, expectedSourceClipHash: Data? = nil) throws {
        try self.init(data: Data(contentsOf: url, options: .mappedIfSafe), expectedSourceClipHash: expectedSourceClipHash)
    }

    func frame(at timestampUs: UInt64, toleranceUs: UInt64 = 50_000) throws -> Frame? {
        guard !entries.isEmpty else { return nil }
        let candidate = entries.min { left, right in
            let leftDistance = left.timestampUs > timestampUs ? left.timestampUs - timestampUs : timestampUs - left.timestampUs
            let rightDistance = right.timestampUs > timestampUs ? right.timestampUs - timestampUs : timestampUs - right.timestampUs
            return leftDistance < rightDistance
        }!
        let distance = candidate.timestampUs > timestampUs ? candidate.timestampUs - timestampUs : timestampUs - candidate.timestampUs
        guard distance <= toleranceUs else { return nil }
        let payload = bytes.subdata(in: candidate.offset..<(candidate.offset + candidate.length))
        let alpha = codec == 0 ? payload : try Self.decompressSizePrefixedLZ4(payload, expectedLength: expectedFrameLength)
        guard alpha.count == expectedFrameLength else { throw ReaderError.invalidIndex }
        return Frame(timestampUs: candidate.timestampUs, width: width, height: height, alpha: alpha)
    }

    private static func decompressSizePrefixedLZ4(_ input: Data, expectedLength: Int) throws -> Data {
        guard input.count >= 5 else { throw ReaderError.malformedLZ4 }
        let declared = (0..<4).reduce(UInt32(0)) { $0 | (UInt32(input[$1]) << UInt32($1 * 8)) }
        guard declared == expectedLength else { throw ReaderError.malformedLZ4 }
        let source = Array(input.dropFirst(4))
        var output: [UInt8] = []
        output.reserveCapacity(expectedLength)
        var index = 0
        while index < source.count {
            let token = source[index]
            index += 1
            var literals = Int(token >> 4)
            if literals == 15 {
                while true {
                    guard index < source.count else { throw ReaderError.malformedLZ4 }
                    let extra = Int(source[index]); index += 1
                    literals += extra
                    if extra != 255 { break }
                }
            }
            guard literals <= source.count - index, output.count + literals <= expectedLength else { throw ReaderError.malformedLZ4 }
            output.append(contentsOf: source[index..<(index + literals)])
            index += literals
            if index == source.count { break }
            guard index + 2 <= source.count else { throw ReaderError.malformedLZ4 }
            let offset = Int(source[index]) | (Int(source[index + 1]) << 8)
            index += 2
            guard offset > 0, offset <= output.count else { throw ReaderError.malformedLZ4 }
            var matchLength = Int(token & 0x0f) + 4
            if (token & 0x0f) == 15 {
                while true {
                    guard index < source.count else { throw ReaderError.malformedLZ4 }
                    let extra = Int(source[index]); index += 1
                    matchLength += extra
                    if extra != 255 { break }
                }
            }
            guard output.count + matchLength <= expectedLength else { throw ReaderError.malformedLZ4 }
            for _ in 0..<matchLength { output.append(output[output.count - offset]) }
        }
        guard output.count == expectedLength else { throw ReaderError.malformedLZ4 }
        return Data(output)
    }
}
