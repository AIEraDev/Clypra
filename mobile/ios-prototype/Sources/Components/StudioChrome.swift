import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

let primaryNavTabs: [HomeTab] = [.edit, .templates, .projects, .settings]

struct ScrollOffsetPreferenceKey: PreferenceKey {
    static var defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = nextValue() }
}


struct ClypraFloatingBottomBar: View {
    let activeTab: HomeTab
    let palette: ClypraPalette
    let reduceMotion: Bool
    let namespace: Namespace.ID
    let onSelect: (HomeTab) -> Void

    var body: some View {
        let isDark = palette.isDark
        let islandBg = isDark ? Color(hex: 0x161E27) : Color.white
        let rim = isDark ? Color.white.opacity(0.09) : Color(hex: 0x111827).opacity(0.08)
        let pillBg = palette.accentPrimary.opacity(isDark ? 0.17 : 0.14)

        HStack(spacing: 0) {
            ForEach(primaryNavTabs, id: \.self) { tab in
                let selected = activeTab == tab
                Button {
                    if reduceMotion {
                        onSelect(tab)
                    } else {
                        withAnimation(.spring(response: 0.34, dampingFraction: 0.78)) {
                            onSelect(tab)
                        }
                    }
                } label: {
                    ZStack {
                        if selected {
                            Capsule()
                                .fill(pillBg)
                                .matchedGeometryEffect(id: "navPill", in: namespace)
                        }
                        VStack(spacing: 3) {
                            ClypraIcon(name: tabIcon(tab), size: 20)
                                .foregroundColor(selected ? palette.accentPrimary : palette.textMuted)
                                .scaleEffect(selected && !reduceMotion ? 1.08 : 1.0)
                                .animation(.spring(response: 0.28, dampingFraction: 0.62), value: selected)
                            Text(tabLabel(tab))
                                .font(ClypraFont.sans(10, weight: selected ? .semibold : .medium))
                                .foregroundColor(selected ? palette.textPrimary : palette.textMuted)
                                .lineLimit(1)
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                    .frame(height: 50)
                    .contentShape(Capsule())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(5)
        .frame(height: 60)
        .background(islandBg)
        .clipShape(Capsule())
        .overlay(Capsule().stroke(rim, lineWidth: 0.5))
        .shadow(color: Color.black.opacity(isDark ? 0.32 : 0.10), radius: 3, y: 2)
    }

    private func tabIcon(_ tab: HomeTab) -> ClypraIconName {
        switch tab {
        case .edit: return .scissors
        case .templates: return .launchTemplates
        case .projects: return .folder
        case .capture: return .launchCameraBooth
        case .settings: return .settings
        }
    }

    private func tabLabel(_ tab: HomeTab) -> String {
        switch tab {
        case .edit: return "Edit"
        case .templates: return "Templates"
        case .projects: return "Projects"
        case .capture: return "Capture"
        case .settings: return "Settings"
        }
    }
}

/// Flagship Home v3 — 1:1 parity with Android Samsung S21 build.

struct ClypraBrandMarkView: View {
    let tint: Color
    let height: CGFloat

    var body: some View {
        #if canImport(UIKit)
        if let path = Bundle.main.path(forResource: "clypra_mark", ofType: "png"),
           let uiImg = UIImage(contentsOfFile: path) {
            Image(uiImage: uiImg)
                .renderingMode(.template)
                .resizable()
                .scaledToFit()
                .foregroundColor(tint)
                .frame(height: height)
        } else {
            fallbackMark
        }
        #else
        fallbackMark
        #endif
    }

    private var fallbackMark: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 3).stroke(tint, lineWidth: 2.2)
                .frame(width: height * 0.95, height: height * 0.62)
                .rotationEffect(.degrees(-8)).offset(x: -height * 0.3, y: -height * 0.08)
            RoundedRectangle(cornerRadius: 3).stroke(tint, lineWidth: 2.2)
                .frame(width: height * 0.95, height: height * 0.62)
                .rotationEffect(.degrees(6.5)).offset(x: height * 0.3, y: height * 0.08)
        }
        .frame(width: height * 1.65, height: height)
    }
}
