import SwiftUI
import QuartzCore
#if canImport(UIKit)
import UIKit

final class ClypraPortraitAppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        supportedInterfaceOrientationsFor window: UIWindow?
    ) -> UIInterfaceOrientationMask {
        .portrait
    }
}
#endif

private struct EditorSlideOffsetModifier: ViewModifier {
    let yOffset: CGFloat
    func body(content: Content) -> some View {
        content.offset(y: yOffset)
    }
}

@main
struct ClypraMobilePrototypeApp: App {
    #if canImport(UIKit)
    @UIApplicationDelegateAdaptor(ClypraPortraitAppDelegate.self) private var appDelegate
    #endif
    @StateObject private var store = PrototypeStore()
    @State private var lastEditorProject: Project? = nil
    @State private var didLoadPersistedState = false
    @Environment(\.scenePhase) private var scenePhase

    init() {
        ClypraFont.registerIfNeeded()
    }

    var body: some Scene {
        WindowGroup {
            ThemeTransitionHost(store: store) {
                ZStack {
                    HomeShellView(store: store)
                        .allowsHitTesting(store.activeProjectId == nil)

                    if store.activeProjectId != nil {
                        EditorView(store: store, fallbackProject: lastEditorProject)
                            .transition(.asymmetric(
                                insertion: .move(edge: .trailing),
                                removal: .modifier(
                                    active: EditorSlideOffsetModifier(
                                        yOffset: UIScreen.main.bounds.height + 160
                                    ),
                                    identity: EditorSlideOffsetModifier(yOffset: 0)
                                )
                            ))
                            .zIndex(2)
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

                    if store.isImportingSharedMedia {
                        ZStack {
                            Color(hex: 0x070A0E).opacity(0.90)
                                .ignoresSafeArea()
                            VStack(spacing: 14) {
                                ProgressView()
                                    .progressViewStyle(.circular)
                                    .tint(store.palette.accentPrimary)
                                    .scaleEffect(1.2)
                                Text(store.sharedImportLabel)
                                    .font(ClypraFont.sans(15, weight: .medium))
                                    .foregroundColor(Color(hex: 0xEDF2F4))
                            }
                        }
                        .zIndex(9)
                        .allowsHitTesting(true)
                    }

                    // Option A — Cinema Frame Splice launch splash overlay
                    CinemaFrameSpliceSplash(store: store)
                        .zIndex(10)
                }
                .animation(
                    store.activeProjectId != nil
                        ? .spring(response: 0.34, dampingFraction: 0.9)
                        : .easeIn(duration: 0.28),
                    value: store.activeProjectId != nil
                )
                .onChange(of: store.activeProjectId) { _, nextId in
                    if nextId != nil, let proj = store.activeProject {
                        lastEditorProject = proj
                    }
                }
            }
            .preferredColorScheme(store.darkTheme ? .dark : .light)
            .sheet(item: $store.projectMenuTarget) { target in
                ProjectActionsSheetView(store: store, project: target)
            }
            .sheet(item: $store.deleteProjectConfirmTarget) { target in
                DeleteProjectSheetView(store: store, project: target)
            }
            .onChange(of: store.effectiveIsOnline) { _, online in
                StudioTextEffectRenderer.shared.setOffline(!online)
            }
            .onAppear {
                loadPersistedStateIfNeeded()
                store.engineBridge.initializeAsync()
                store.startNetworkMonitoring()
                StudioTextEffectRenderer.shared.setOffline(!store.effectiveIsOnline)
                if store.effectiveIsOnline {
                    AppUpdateManager.shared.checkOnStartup()
                }
            }
            .onOpenURL { url in
                loadPersistedStateIfNeeded()
                store.skipInitialSplash = true
                store.sharedImportLabel = "Opening shared media…"
                store.isImportingSharedMedia = true
                Task {
                    let imported = await RealMediaImporter.importFileURLs([url])
                    store.isImportingSharedMedia = false
                    store.openSharedMediaAssets(imported, totalRequested: 1)
                }
            }
            .onChange(of: store.projects) { _, _ in persistState() }
            .onChange(of: store.darkTheme) { _, _ in persistState() }
            .onChange(of: store.defaultAspect) { _, _ in persistState() }
            .onChange(of: store.defaultFps) { _, _ in persistState() }
            .onChange(of: store.previewQuality) { _, _ in persistState() }
            .onChange(of: store.proxyEditingEnabled) { _, _ in persistState() }
            .onChange(of: settingsPersistKey) { _, _ in persistState(force: true) }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active {
                    store.refreshRelativeClock()
                }
                if phase == .background || phase == .inactive {
                    if store.isPlaying {
                        store.isPlaying = false
                    }
                    AudioPlaybackEngine.shared.stop()
                    if let proj = store.activeProject {
                        let t = store.playheadSec
                        ProjectThumbnailService.shared.captureAndSave(project: proj, preferredTimeSec: t, force: true) { _ in
                            store.thumbnailVersion &+= 1
                        }
                    }
                    persistState()
                }
            }
            .task {
                while !Task.isCancelled {
                    try? await Task.sleep(nanoseconds: 30_000_000_000)
                    guard !Task.isCancelled else { break }
                    store.refreshRelativeClock()
                }
            }
            .task(id: store.isPlaying) {
                guard store.isPlaying else {
                    AudioPlaybackEngine.shared.stop()
                    return
                }
                let startWall = CACurrentMediaTime()
                let startPlayhead = store.playheadSec
                var highestPlayhead = startPlayhead
                var lastTick = startWall
                if let project = store.activeProject {
                    AudioPlaybackEngine.shared.start(
                        project: project,
                        at: startPlayhead,
                        currentPlayhead: { store.playheadSec }
                    )
                }
                ClypraEngineHost.devLog(category: "playback", msg: "play_start", fieldsJson: String(format: "{\"t\":%.3f}", startPlayhead))
                while store.isPlaying && !Task.isCancelled {
                    try? await Task.sleep(nanoseconds: 16_000_000)
                    guard store.isPlaying && !Task.isCancelled else { break }
                    let now = CACurrentMediaTime()
                    let dt = now - lastTick
                    lastTick = now
                    if dt > 0.05 {
                        ClypraEngineHost.devLog(category: "playback", level: "warn", msg: "late_tick", fieldsJson: String(format: "{\"dt_ms\":%.1f}", dt * 1000.0))
                    }
                    // Audio-hardware-locked master clock when audible clip is playing;
                    // strictly monotonic wall-clock handoff prevents backward seek when audio starts.
                    let rawNext = AudioPlaybackEngine.shared.currentTimelineTimeSec()
                        ?? (startPlayhead + (now - startWall))
                    let next = max(highestPlayhead, rawNext)
                    highestPlayhead = next
                    let maxDur = store.activeProject?.totalDurationSec ?? 0
                    if next >= maxDur {
                        AudioPlaybackEngine.shared.stop()
                        store.playheadSec = maxDur
                        store.isPlaying = false
                        ClypraEngineHost.devLog(category: "playback", msg: "play_eof", fieldsJson: String(format: "{\"t\":%.3f}", maxDur))
                    } else {
                        store.playheadSec = next
                    }
                }
                AudioPlaybackEngine.shared.stop()
            }
            .task(id: store.toast?.id) {
                if store.toast != nil {
                    try? await Task.sleep(nanoseconds: 2_400_000_000)
                    store.toast = nil
                }
            }
        }
    }

    private var settingsPersistKey: String {
        "\(store.autoSaveEnabled)-\(store.scenario.magneticSnapEnabled)-\(store.scenario.hapticsEnabled)-\(store.scenario.reduceMotion)-\(store.scenario.isOnline)-\(store.themeTransitionStyle.rawValue)"
    }

    private func loadPersistedStateIfNeeded() {
        guard !didLoadPersistedState else { return }
        didLoadPersistedState = true
        if let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first {
            var devLogsDir = docs.appendingPathComponent("dev_logs", isDirectory: true)
            try? FileManager.default.createDirectory(at: devLogsDir, withIntermediateDirectories: true)
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try? devLogsDir.setResourceValues(values)
            ClypraEngineHost.initDevLog(rootDir: docs.path)
            ClypraEngineHost.devLog(category: "lifecycle", msg: "ios_app_appeared", fieldsJson: "{\"version\":\"\(AppUpdateManager.currentVersion)\"}")
        }
        VideoExportEngine.cleanupOrphans(olderThanSec: 3600)
        UnifiedMobileCache.enforceBudgetsAsync()
        if let saved = ProjectPersistence.load() {
            store.darkTheme = saved.darkTheme
            store.defaultAspect = saved.defaultAspect
            store.defaultFps = saved.defaultFps
            store.previewQuality = saved.previewQuality
            store.proxyEditingEnabled = saved.proxyEditingEnabled
            store.autoSaveEnabled = saved.autoSaveEnabled
            store.scenario.magneticSnapEnabled = saved.magneticSnapEnabled ?? true
            store.scenario.hapticsEnabled = saved.hapticsEnabled ?? true
            store.scenario.reduceMotion = saved.reduceMotion ?? false
            store.scenario.isOnline = saved.isOnline ?? true
            if let rawStyle = saved.themeTransitionStyle,
               let style = ThemeTransitionStyle(rawValue: rawStyle) {
                store.themeTransitionStyle = style
            }
            store.projects = saved.projects
            store.syncSeqWithLoadedProjects(saved.projects)
        }
    }

    private func persistState(force: Bool = false) {
        guard force || store.autoSaveEnabled else { return }
        ProjectPersistence.save(
            PersistedAppState(
                darkTheme: store.darkTheme,
                defaultAspect: store.defaultAspect,
                defaultFps: store.defaultFps,
                previewQuality: store.previewQuality,
                proxyEditingEnabled: store.proxyEditingEnabled,
                autoSaveEnabled: store.autoSaveEnabled,
                projects: store.projects,
                magneticSnapEnabled: store.scenario.magneticSnapEnabled,
                hapticsEnabled: store.scenario.hapticsEnabled,
                reduceMotion: store.scenario.reduceMotion,
                isOnline: store.scenario.isOnline,
                themeTransitionStyle: store.themeTransitionStyle.rawValue
            )
        )
    }
}
