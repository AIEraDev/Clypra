import SwiftUI
#if canImport(CoreText)
import CoreText
#endif

/// Registers desktop's exact Google Sans Flex variable font from the app bundle.
enum ClypraFont {
    private static var registered = false
    static let familyName = "Google Sans Flex"

    static func registerIfNeeded() {
        guard !registered else { return }
        registered = true
        #if canImport(CoreText)
        if let url = Bundle.main.url(forResource: "GoogleSansFlex", withExtension: "ttf") {
            CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
        }
        #endif
    }

    static func sans(_ size: CGFloat, weight: Font.Weight = .regular) -> Font {
        registerIfNeeded()
        #if canImport(UIKit)
        if UIFont(name: familyName, size: size) != nil {
            return Font.custom(familyName, size: size).weight(weight)
        }
        #endif
        return Font.system(size: size, weight: weight)
    }

    static func mono(_ size: CGFloat, weight: Font.Weight = .semibold) -> Font {
        Font.system(size: size, weight: weight, design: .monospaced)
    }
}

/// Design tokens matching mobile/docs/design-tokens.json (v1.0.0)
/// and desktop src/store/themeRegistry.ts. No raw hex values in screens.
struct ClypraPalette {
    let isDark: Bool
    let bgCanvas: Color
    let bgPreview: Color
    let surfaceCard: Color
    let surfaceRaised: Color
    let surfaceFloating: Color
    let borderDefault: Color
    let borderSoft: Color
    let textPrimary: Color
    let textMuted: Color
    let accentPrimary: Color
    let accentOnPrimary: Color
    let accentSoft: Color
    let success: Color
    let warning: Color
    let danger: Color
    let onDanger: Color
    let timelineBg: Color
    let timelineRulerBg: Color
    let timelinePlayhead: Color
    let timelineSnapGuide: Color
    let trackVideoFill: Color
    let trackVideoBorder: Color
    let trackOverlayFill: Color
    let trackOverlayBorder: Color
    let trackAudioFill: Color
    let trackAudioBorder: Color
    let trackTextFill: Color
    let trackTextBorder: Color
    let trackCaptionFill: Color
    let trackFilterFill: Color
    let trackCaptionBorder: Color

    static let dark = ClypraPalette(
        isDark: true,
        bgCanvas: Color(hex: 0x0B0E12),
        bgPreview: Color(hex: 0x07080B),
        surfaceCard: Color(hex: 0x12171D),
        surfaceRaised: Color(hex: 0x1A2028),
        surfaceFloating: Color(hex: 0x1C2530),
        borderDefault: Color(hex: 0x27313B),
        borderSoft: Color(hex: 0x35414E),
        textPrimary: Color(hex: 0xEDF2F4),
        textMuted: Color(hex: 0x8B9CA4),
        accentPrimary: Color(hex: 0x5AB8D4),
        accentOnPrimary: Color(hex: 0x0B0E12),
        accentSoft: Color(hex: 0x86CDE0),
        success: Color(hex: 0x4FB39A),
        warning: Color(hex: 0xF0B429),
        danger: Color(hex: 0xE26061),
        onDanger: .white,
        timelineBg: Color(hex: 0x0E141A),
        timelineRulerBg: Color(hex: 0x121A22),
        timelinePlayhead: Color(hex: 0xEDF2F4),
        timelineSnapGuide: Color(hex: 0x10B981),
        trackVideoFill: Color(hex: 0x28477F),
        trackVideoBorder: Color(hex: 0x3B65B0),
        trackOverlayFill: Color(hex: 0x3B2D6E),
        trackOverlayBorder: Color(hex: 0x8B5CF6),
        trackAudioFill: Color(hex: 0x194D42),
        trackAudioBorder: Color(hex: 0x2EA88C),
        trackTextFill: Color(hex: 0x5C3D1E),
        trackTextBorder: Color(hex: 0xD98A36),
        trackCaptionFill: Color(hex: 0x4B2E4D),
        trackFilterFill: Color(hex: 0x0F766E),
        trackCaptionBorder: Color(hex: 0xC06CC6)
    )

    static let light = ClypraPalette(
        isDark: false,
        bgCanvas: Color(hex: 0xF4F6F8),
        bgPreview: Color(hex: 0x0B0E12),
        surfaceCard: .white,
        surfaceRaised: Color(hex: 0xE8ECF0),
        surfaceFloating: .white,
        borderDefault: Color(hex: 0xD0D8E0),
        borderSoft: Color(hex: 0xB0BCC8),
        textPrimary: Color(hex: 0x111827),
        textMuted: Color(hex: 0x53636D),
        accentPrimary: Color(hex: 0x2A7D99),
        accentOnPrimary: .white,
        accentSoft: Color(hex: 0x3F9FBC),
        success: Color(hex: 0x1F8A70),
        warning: Color(hex: 0xB7791F),
        danger: Color(hex: 0xDC2626),
        onDanger: .white,
        timelineBg: Color(hex: 0xE9EEF3),
        timelineRulerBg: Color(hex: 0xDFE6ED),
        timelinePlayhead: Color(hex: 0x111827),
        timelineSnapGuide: Color(hex: 0x059669),
        trackVideoFill: Color(hex: 0x28477F),
        trackVideoBorder: Color(hex: 0x1D3563),
        trackOverlayFill: Color(hex: 0x4C3691),
        trackOverlayBorder: Color(hex: 0x6D4FD1),
        trackAudioFill: Color(hex: 0x195E4F),
        trackAudioBorder: Color(hex: 0x11453A),
        trackTextFill: Color(hex: 0x7C4F1D),
        trackTextBorder: Color(hex: 0x593812),
        trackCaptionFill: Color(hex: 0x633566),
        trackFilterFill: Color(hex: 0x0D9488),
        trackCaptionBorder: Color(hex: 0x47244A)
    )
}

enum ClypraSpacing {
    static let xxs: CGFloat = 2
    static let xs: CGFloat = 4
    static let sm: CGFloat = 8
    static let md: CGFloat = 12
    static let lg: CGFloat = 16
    static let xl: CGFloat = 24
    static let touchMin: CGFloat = 44
}

enum ClypraRadius {
    static let clip: CGFloat = 0
    static let xs: CGFloat = 4
    static let sm: CGFloat = 8
    static let md: CGFloat = 12
    static let lg: CGFloat = 16
    static let sheet: CGFloat = 24
}

extension Color {
    init(hex: UInt32) {
        let r = Double((hex >> 16) & 0xFF) / 255.0
        let g = Double((hex >> 8) & 0xFF) / 255.0
        let b = Double(hex & 0xFF) / 255.0
        self.init(red: r, green: g, blue: b)
    }

    func blended(with other: Color, fraction: CGFloat) -> Color {
        #if canImport(UIKit)
        var r1: CGFloat = 0, g1: CGFloat = 0, b1: CGFloat = 0, a1: CGFloat = 0
        var r2: CGFloat = 0, g2: CGFloat = 0, b2: CGFloat = 0, a2: CGFloat = 0
        UIColor(self).getRed(&r1, green: &g1, blue: &b1, alpha: &a1)
        UIColor(other).getRed(&r2, green: &g2, blue: &b2, alpha: &a2)
        let f = max(0, min(1, fraction))
        return Color(
            red: Double(r1 + (r2 - r1) * f),
            green: Double(g1 + (g2 - g1) * f),
            blue: Double(b1 + (b2 - b1) * f),
            opacity: Double(a1 + (a2 - a1) * f)
        )
        #else
        return self
        #endif
    }
}

/// Canonical flagship sheet grab handle shared identically across all iOS bottom sheets
/// (matches Android `SheetDragHandlePill()` 1:1: 36×4 capsule, 10pt top / 8pt bottom = 22pt slot).
struct SheetDragHandlePill: View {
    let palette: ClypraPalette
    var body: some View {
        Capsule()
            .fill(palette.textMuted.opacity(0.35))
            .frame(width: 36, height: 4)
            .frame(maxWidth: .infinity)
            .padding(.top, 10)
            .padding(.bottom, 8)
            .accessibilityHidden(true)
    }
}
