import Foundation
#if canImport(UIKit)
import UIKit
#endif

/// LocalSend v2 LAN Transfer Contract aligned with docs/phone-transfer-architecture.md.
enum LocalSendProtocolContract {
    static let multicastGroup = "224.0.0.167"
    static let defaultPort: UInt16 = 53317
    static let infoPath = "/api/localsend/v2/info"
    static let registerPath = "/api/localsend/v2/register"
    static let prepareUploadPath = "/api/localsend/v2/prepare-upload"
    static let uploadPath = "/api/localsend/v2/upload"
    static let cancelPath = "/api/localsend/v2/cancel"
    static let qrPath = "/qr"
}

/// Background Export contract (BGProcessingTask + ActivityKit Live Activity).
struct ExportJobStatus {
    let jobId: String
    let resolution: String
    let fps: Int
    let progress: Double
    let stageLabel: String
    let isLiveActivityActive: Bool
}

enum PlatformShareHelper {
    @MainActor
    static func shareItems(_ items: [Any]) {
        #if canImport(UIKit)
        guard let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene,
              let root = scene.windows.first?.rootViewController else { return }
        let vc = UIActivityViewController(activityItems: items, applicationActivities: nil)
        root.present(vc, animated: true)
        #endif
    }
}
