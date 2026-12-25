import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

struct NewProjectSheetView: View {
    @ObservedObject var store: PrototypeStore
    @State private var name = ""
    @State private var aspect = "9:16"
    let presets: [(String, String, ClypraIconName)] = [
        ("9:16", "Reels", .ratioVertical),
        ("16:9", "YouTube", .ratioWidescreen),
        ("1:1", "Square", .ratioSquare),
        ("21:9", "Cinema", .ratioUltrawide)
    ]

    var body: some View {
        let p = store.palette
        VStack(alignment: .leading, spacing: 12) {
            Text("New Project").font(ClypraFont.sans(18, weight: .bold)).foregroundColor(p.textPrimary)
            TextField("Project name (optional)", text: $name).textFieldStyle(.roundedBorder)
            HStack(spacing: 8) {
                ForEach(presets, id: \.0) { ratio, label, icon in
                    let sel = aspect == ratio
                    Button { aspect = ratio } label: {
                        VStack(spacing: 4) {
                            ClypraIcon(name: icon, size: 18).foregroundColor(sel ? p.accentPrimary : p.textMuted)
                            Text(ratio).font(ClypraFont.sans(12, weight: .bold)).foregroundColor(sel ? p.accentPrimary : p.textPrimary)
                            Text(label).font(ClypraFont.sans(10)).foregroundColor(p.textMuted)
                        }
                        .frame(maxWidth: .infinity).padding(.vertical, 10)
                        .background(sel ? p.accentPrimary.opacity(0.16) : p.surfaceRaised)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                        .overlay(RoundedRectangle(cornerRadius: 10).stroke(sel ? p.accentPrimary : p.borderDefault, lineWidth: sel ? 1 : 0.5))
                    }
                }
            }
            HStack(spacing: 10) {
                Button("Blank Canvas") { store.createProject(name: name, aspectRatio: aspect, openPickerAfter: false) }
                    .frame(maxWidth: .infinity, minHeight: 48).buttonStyle(.bordered)
                Button("Pick Media") { store.createProject(name: name, aspectRatio: aspect, openPickerAfter: true) }
                    .frame(maxWidth: .infinity, minHeight: 48).buttonStyle(.borderedProminent).tint(p.accentPrimary)
            }
            Spacer()
        }
        .padding(18)
        .background(p.surfaceCard)
        .presentationDetents([.medium])
    }
}

struct DebugScenarioSheetView: View {
    @ObservedObject var store: PrototypeStore
    var body: some View {
        Form {
            Section("Fixtures") {
                HStack {
                    Button("Empty") { store.loadDebugFixture("empty") }.buttonStyle(.bordered)
                    Button("Short") { store.loadDebugFixture("short") }.buttonStyle(.bordered)
                    Button("Large 5T") { store.loadDebugFixture("long") }.buttonStyle(.bordered)
                }
            }
            Section("Force States") {
                Toggle("Force Export Failure", isOn: $store.scenario.exportShouldFail)
                Toggle("Permissions Granted", isOn: $store.scenario.permissionsGranted)
                Toggle("Limited Photo Access", isOn: $store.scenario.limitedPhotoAccess)
                Toggle("Online / Wi-Fi", isOn: $store.scenario.isOnline)
                Toggle("Low Battery (11%)", isOn: $store.scenario.lowBattery)
                Toggle("Frame-Time HUD", isOn: $store.scenario.showFrameHud)
            }
        }
        .presentationDetents([.medium, .large])
    }
}
