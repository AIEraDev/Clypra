import SwiftUI

struct TransformBlendSheetView: View {
    @ObservedObject var store: PrototypeStore
    let blendModes = ["Normal", "Multiply", "Screen", "Overlay"]

    var body: some View {
        let p = store.palette
        if let target = store.selectedClip {
            VStack(alignment: .leading, spacing: ClypraSpacing.md) {
                HStack {
                    Text("Transform & Blend").font(.headline).foregroundColor(p.textPrimary)
                    Spacer()
                    Button("Reset") { store.resetSelectedTransform() }
                }
                Text("Drag overlays directly on the preview above.").font(.caption).foregroundColor(p.textMuted)
                HStack(spacing: ClypraSpacing.xs) {
                    Button("Fit") { store.updateSelectedTransform(fitMode: "Fit", label: "Fit") }
                        .buttonStyle(.bordered).tint(target.fitMode == "Fit" ? p.accentPrimary : p.textMuted)
                    Button("Fill") { store.updateSelectedTransform(fitMode: "Fill", label: "Fill") }
                        .buttonStyle(.bordered).tint(target.fitMode == "Fill" ? p.accentPrimary : p.textMuted)
                    Button("Stretch") { store.updateSelectedTransform(fitMode: "Stretch", label: "Stretch") }
                        .buttonStyle(.bordered).tint(target.fitMode == "Stretch" ? p.accentPrimary : p.textMuted)
                    Button("Orig") { store.updateSelectedTransform(fitMode: "Original", label: "Original") }
                        .buttonStyle(.bordered).tint(target.fitMode == "Original" ? p.accentPrimary : p.textMuted)
                }
                HStack(spacing: ClypraSpacing.xs) {
                    Button("Flip H") { store.updateSelectedTransform(flipX: !target.flipX, label: "Flip H") }.buttonStyle(.bordered)
                    Button("Flip V") { store.updateSelectedTransform(flipY: !target.flipY, label: "Flip V") }.buttonStyle(.bordered)
                }
                Text("Opacity: \(Int(target.opacity * 100))%").font(.caption).foregroundColor(p.textMuted)
                Slider(value: Binding(
                    get: { Double(target.opacity) },
                    set: { store.updateSelectedTransform(opacity: Float($0), label: "Opacity") }
                ), in: 0...1)
                HStack(spacing: ClypraSpacing.xs) {
                    ForEach(blendModes, id: \.self) { m in
                        Button(m) { store.updateSelectedTransform(blendMode: m, label: "Blend \(m)") }
                            .buttonStyle(.bordered)
                            .tint(target.blendMode == m ? p.accentPrimary : p.textMuted)
                    }
                }
                Spacer()
            }
            .padding(ClypraSpacing.lg)
            .presentationDetents([.medium])
            .presentationCornerRadius(ClypraRadius.sheet)
        } else {
            EmptyView()
        }
    }
}

struct HistorySheetView: View {
    @ObservedObject var store: PrototypeStore
    var body: some View {
        List(store.history) { cmd in
            HStack {
                Text(cmd.label)
                Spacer()
                Text(cmd.timestampLabel).font(.caption).foregroundColor(store.palette.textMuted)
            }
        }.presentationDetents([.medium]).presentationCornerRadius(ClypraRadius.sheet)
    }
}
