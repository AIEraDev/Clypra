import SwiftUI

struct TextSheetView: View {
    @ObservedObject var store: PrototypeStore
    @State private var text = ""
    var body: some View {
        VStack(spacing: ClypraSpacing.md) {
            Text("Add Text").font(.headline)
            TextField("Enter title text", text: $text).textFieldStyle(.roundedBorder)
            Button("Add to Timeline") { store.addTextOrCaption(text, style: "Bold Title", isCaption: false) }
                .disabled(text.trimmingCharacters(in: .whitespaces).isEmpty)
                .frame(maxWidth: .infinity, minHeight: 48).buttonStyle(.borderedProminent)
            Spacer()
        }.padding(ClypraSpacing.lg).presentationDetents([.medium])
    }
}

struct CaptionsSheetView: View {
    @ObservedObject var store: PrototypeStore
    @State private var text = ""
    var body: some View {
        VStack(spacing: ClypraSpacing.md) {
            Text("Captions").font(.headline)
            if !store.scenario.isOnline {
                Text("Offline — Auto Captions unavailable. Use manual captions below.").font(.caption).foregroundColor(store.palette.warning)
            } else {
                Button("Generate Auto Captions") { store.addTextOrCaption("Auto-transcribed subtitle", style: "Caption Box", isCaption: true) }
                    .frame(maxWidth: .infinity, minHeight: 48).buttonStyle(.borderedProminent)
            }
            TextField("Manual caption…", text: $text).textFieldStyle(.roundedBorder)
            Button("Add Manual Caption") { store.addTextOrCaption(text, style: "Caption Box", isCaption: true) }
                .disabled(text.trimmingCharacters(in: .whitespaces).isEmpty)
                .frame(maxWidth: .infinity, minHeight: 48).buttonStyle(.bordered)
            Spacer()
        }.padding(ClypraSpacing.lg).presentationDetents([.medium])
    }
}
