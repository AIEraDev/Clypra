import SwiftUI

@main
struct ClypraMobilePrototypeApp: App {
    @StateObject private var store = PrototypeStore()

    var body: some Scene {
        WindowGroup {
            ZStack {
                if store.activeProjectId != nil {
                    EditorView(store: store)
                } else {
                    HomeShellView(store: store)
                }
                if let toast = store.toast {
                    VStack {
                        Spacer()
                        HStack(spacing: 8) {
                            Text(toast.text).font(.caption).foregroundColor(store.palette.textPrimary)
                            if toast.canUndo && store.canUndo {
                                Button("Undo") { store.undo(); store.toast = nil }
                                    .font(.caption.bold()).foregroundColor(store.palette.accentPrimary)
                            }
                        }
                        .padding(.horizontal, 14).padding(.vertical, 8)
                        .background(store.palette.surfaceFloating)
                        .cornerRadius(999)
                        .padding(.bottom, 82)
                    }
                }
            }
            .preferredColorScheme(store.darkTheme ? .dark : .light)
            .task(id: store.isPlaying) {
                while store.isPlaying {
                    try? await Task.sleep(nanoseconds: 33_000_000)
                    let maxDur = store.activeProject?.totalDurationSec ?? 0
                    if store.playheadSec + 0.033 >= maxDur {
                        store.playheadSec = maxDur
                        store.isPlaying = false
                    } else {
                        store.playheadSec += 0.033
                    }
                }
            }
        }
    }
}
