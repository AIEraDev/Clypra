import SwiftUI

@main
struct ClypraMobilePrototypeApp: App {
    @StateObject private var store = PrototypeStore()

    init() {
        ClypraFont.registerIfNeeded()
    }

    var body: some Scene {
        WindowGroup {
            ThemeTransitionHost(store: store) {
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
                                Text(toast.text)
                                    .font(ClypraFont.sans(13, weight: .medium))
                                    .foregroundColor(store.palette.textPrimary)
                                if toast.canUndo && store.canUndo {
                                    Button("Undo") { store.undo(); store.toast = nil }
                                        .font(ClypraFont.sans(13, weight: .bold))
                                        .foregroundColor(store.palette.accentPrimary)
                                }
                            }
                            .padding(.horizontal, 14).padding(.vertical, 8)
                            .background(store.palette.surfaceFloating)
                            .clipShape(Capsule())
                            .shadow(color: .black.opacity(0.25), radius: 8, y: 4)
                            .padding(.bottom, 94)
                        }
                        .allowsHitTesting(true)
                    }

                    // Option A — Cinema Frame Splice launch splash overlay
                    CinemaFrameSpliceSplash(store: store)
                }
            }
            .preferredColorScheme(store.darkTheme ? .dark : .light)
            .onAppear {
                store.engineBridge.initializeAsync()
            }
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
            .task(id: store.toast?.id) {
                if store.toast != nil {
                    try? await Task.sleep(nanoseconds: 2_400_000_000)
                    store.toast = nil
                }
            }
        }
    }
}
