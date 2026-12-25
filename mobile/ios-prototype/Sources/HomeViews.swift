import SwiftUI

struct HomeShellView: View {
    @ObservedObject var store: PrototypeStore

    var body: some View {
        let p = store.palette
        TabView(selection: $store.homeTab) {
            ProjectsHubView(store: store)
                .tabItem { Label("Projects", systemImage: "film.stack") }
                .tag(HomeTab.projects)

            CaptureView(store: store)
                .tabItem { Label("Capture", systemImage: "video") }
                .tag(HomeTab.capture)

            SettingsView(store: store)
                .tabItem { Label("Settings", systemImage: "gearshape") }
                .tag(HomeTab.settings)
        }
        .tint(p.accentPrimary)
        .sheet(isPresented: $store.showNewProjectSheet) { NewProjectSheetView(store: store) }
        .sheet(isPresented: $store.showDebugMenu) { DebugScenarioSheetView(store: store) }
        .sheet(item: $store.activeSheet) { sheet in
            if sheet == .sendToDesktop { SendToDesktopSheetView(store: store) }
        }
    }
}

struct ProjectsHubView: View {
    @ObservedObject var store: PrototypeStore
    @State private var showSearch = false

    var body: some View {
        let p = store.palette
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: ClypraSpacing.md) {
                    // Header (long-press logo opens hidden Debug Menu)
                    HStack {
                        HStack(spacing: ClypraSpacing.sm) {
                            Text("C")
                                .font(.headline.bold())
                                .foregroundColor(p.accentOnPrimary)
                                .frame(width: 28, height: 28)
                                .background(p.accentPrimary)
                                .cornerRadius(ClypraRadius.sm)
                            Text("Clypra")
                                .font(.title3.bold())
                                .foregroundColor(p.textPrimary)
                        }
                        .onLongPressGesture { store.showDebugMenu = true }

                        Spacer()

                        Button { showSearch.toggle() } label: {
                            Image(systemName: "magnifyingglass")
                                .foregroundColor(p.textPrimary)
                                .frame(width: ClypraSpacing.touchMin, height: ClypraSpacing.touchMin)
                        }
                        .accessibilityLabel("Search projects")

                        Button { store.activeSheet = .sendToDesktop } label: {
                            Image(systemName: "laptopcomputer.and.iphone")
                                .foregroundColor(p.textPrimary)
                                .frame(width: ClypraSpacing.touchMin, height: ClypraSpacing.touchMin)
                        }
                        .accessibilityLabel("Send to Desktop")

                        Button { store.darkTheme.toggle() } label: {
                            Image(systemName: store.darkTheme ? "sun.max" : "moon")
                                .foregroundColor(p.textPrimary)
                                .frame(width: ClypraSpacing.touchMin, height: ClypraSpacing.touchMin)
                        }
                        .accessibilityLabel("Toggle theme")
                    }

                    if showSearch {
                        TextField("Search recent projects", text: $store.searchQuery)
                            .textFieldStyle(.roundedBorder)
                    }

                    // Primary CTAs
                    HStack(spacing: ClypraSpacing.md) {
                        Button { store.showNewProjectSheet = true } label: {
                            Label("New Project", systemImage: "plus")
                                .font(.subheadline.bold())
                                .foregroundColor(p.accentOnPrimary)
                                .frame(maxWidth: .infinity, minHeight: 50)
                                .background(p.accentPrimary)
                                .cornerRadius(ClypraRadius.md)
                        }
                        Button { store.createProject(name: "Imported Edit", aspectRatio: store.defaultAspect, openPickerAfter: true) } label: {
                            Label("Import Media", systemImage: "folder")
                                .font(.subheadline.weight(.semibold))
                                .foregroundColor(p.textPrimary)
                                .frame(maxWidth: .infinity, minHeight: 50)
                                .background(p.surfaceRaised)
                                .overlay(RoundedRectangle(cornerRadius: ClypraRadius.md).stroke(p.borderDefault, lineWidth: 1))
                                .cornerRadius(ClypraRadius.md)
                        }
                    }

                    if let draft = store.projects.first(where: { $0.hasCrashDraft }), !store.crashDraftDismissed {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Resume autosaved draft?").font(.subheadline.bold()).foregroundColor(p.textPrimary)
                                Text("\(draft.name) · \(draft.updatedAtLabel)").font(.caption).foregroundColor(p.textMuted)
                            }
                            Spacer()
                            Button {
                                store.crashDraftDismissed = true
                                store.openProject(draft.id)
                            } label: {
                                Text("Resume")
                                    .font(.subheadline.bold())
                                    .foregroundColor(p.accentOnPrimary)
                                    .padding(.horizontal, 14)
                                    .frame(height: 36)
                                    .background(p.accentPrimary)
                                    .cornerRadius(ClypraRadius.sm)
                            }
                        }
                        .padding(ClypraSpacing.md)
                        .background(p.surfaceRaised)
                        .cornerRadius(ClypraRadius.md)
                    }

                    Text("Recent Projects").font(.headline).foregroundColor(p.textPrimary)

                    ForEach(store.projects.filter { store.searchQuery.isEmpty || $0.name.localizedCaseInsensitiveContains(store.searchQuery) }) { proj in
                        Button { store.openProject(proj.id) } label: {
                            HStack(spacing: ClypraSpacing.md) {
                                Text(proj.aspectRatio)
                                    .font(.caption.bold())
                                    .foregroundColor(.white)
                                    .frame(width: 68, height: 46)
                                    .background(Color(hex: proj.clips.first?.colorSeedHex ?? 0x1A2028))
                                    .cornerRadius(ClypraRadius.sm)
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(proj.name).font(.subheadline.bold()).foregroundColor(p.textPrimary).lineLimit(1)
                                    Text("\(store.formatTimecode(proj.totalDurationSec)) · \(proj.tracks.count) track(s) · \(proj.updatedAtLabel)")
                                        .font(.caption).foregroundColor(p.textMuted).lineLimit(1)
                                    if proj.missingAssetCount > 0 {
                                        Label("\(proj.missingAssetCount) missing clip", systemImage: "exclamationmark.triangle")
                                            .font(.caption2).foregroundColor(p.warning)
                                    }
                                }
                                Spacer()
                            }
                            .padding(ClypraSpacing.md)
                            .background(p.surfaceCard)
                            .overlay(RoundedRectangle(cornerRadius: ClypraRadius.md).stroke(p.borderDefault, lineWidth: 1))
                            .cornerRadius(ClypraRadius.md)
                        }
                        .contextMenu {
                            Button("Open") { store.openProject(proj.id) }
                            Button("Duplicate") { store.duplicateProject(proj) }
                            Button("Send to Desktop") { store.activeSheet = .sendToDesktop }
                            Button("Delete", role: .destructive) { store.deleteProject(proj) }
                        }
                    }
                }
                .padding(ClypraSpacing.lg)
            }
            .background(p.bgCanvas)
        }
    }
}

struct CaptureView: View {
    @ObservedObject var store: PrototypeStore
    var body: some View {
        let p = store.palette
        ZStack {
            p.bgPreview.ignoresSafeArea()
            if !store.scenario.permissionsGranted {
                VStack(spacing: ClypraSpacing.md) {
                    Image(systemName: "camera.fill").font(.largeTitle).foregroundColor(p.warning)
                    Text("Camera & Microphone Needed").font(.headline).foregroundColor(.white)
                    Text("Allow access to record clips directly into your timeline.").font(.caption).foregroundColor(p.textMuted)
                    Button("Allow Access") { store.scenario.permissionsGranted = true }
                        .buttonStyle(.borderedProminent).tint(p.accentPrimary)
                }
                .padding(ClypraSpacing.xl)
            } else {
                VStack {
                    Text("In-App Capture (\(store.defaultAspect))").font(.subheadline.bold()).foregroundColor(.white)
                    Spacer()
                    RoundedRectangle(cornerRadius: ClypraRadius.md)
                        .stroke(Color.white.opacity(0.25), lineWidth: 1)
                        .frame(width: 240, height: 340)
                        .overlay(Text("Mock Camera Viewfinder").foregroundColor(.white.opacity(0.6)))
                    Spacer()
                    Button {
                        store.createProject(name: "Camera Take", aspectRatio: store.defaultAspect, openPickerAfter: false)
                        store.importMediaAssets([DummyFixtures.mediaLibrary[0]], asOverlay: false)
                    } label: {
                        Circle().fill(p.danger).frame(width: 64, height: 64)
                    }
                    .accessibilityLabel("Record video")
                    .padding(.bottom, ClypraSpacing.lg)
                }
                .padding(ClypraSpacing.lg)
            }
        }
    }
}

struct SettingsView: View {
    @ObservedObject var store: PrototypeStore
    var body: some View {
        let p = store.palette
        Form {
            Section("Appearance & Editing") {
                Toggle("Dark Mode", isOn: $store.darkTheme)
                Toggle("Haptic Feedback", isOn: $store.scenario.hapticsEnabled)
                Toggle("Magnetic Snap", isOn: $store.scenario.magneticSnapEnabled)
                Toggle("Reduce Motion", isOn: $store.scenario.reduceMotion)
            }
            Section("About") {
                HStack {
                    VStack(alignment: .leading) {
                        Text("Clypra Mobile Prototype").font(.subheadline.bold())
                        Text("v0.2.0-proto · Native SwiftUI (Long-press for Debug)").font(.caption).foregroundColor(p.textMuted)
                    }
                    Spacer()
                    Image(systemName: "ant")
                }
                .contentShape(Rectangle())
                .onLongPressGesture { store.showDebugMenu = true }
            }
        }
    }
}

struct NewProjectSheetView: View {
    @ObservedObject var store: PrototypeStore
    @State private var name = ""
    @State private var aspect = "9:16"
    let presets = ["9:16", "16:9", "1:1", "21:9"]

    var body: some View {
        let p = store.palette
        VStack(alignment: .leading, spacing: ClypraSpacing.md) {
            Text("New Project").font(.headline).foregroundColor(p.textPrimary)
            TextField("Project name (optional)", text: $name).textFieldStyle(.roundedBorder)
            HStack(spacing: ClypraSpacing.sm) {
                ForEach(presets, id: \.self) { ratio in
                    Button(ratio) { aspect = ratio }
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background(aspect == ratio ? p.accentPrimary.opacity(0.2) : p.surfaceRaised)
                        .foregroundColor(aspect == ratio ? p.accentPrimary : p.textPrimary)
                        .cornerRadius(ClypraRadius.sm)
                }
            }
            HStack(spacing: ClypraSpacing.sm) {
                Button("Blank Canvas") { store.createProject(name: name, aspectRatio: aspect, openPickerAfter: false) }
                    .frame(maxWidth: .infinity, minHeight: 48).buttonStyle(.bordered)
                Button("Pick Media") { store.createProject(name: name, aspectRatio: aspect, openPickerAfter: true) }
                    .frame(maxWidth: .infinity, minHeight: 48).buttonStyle(.borderedProminent).tint(p.accentPrimary)
            }
            Spacer()
        }
        .padding(ClypraSpacing.lg)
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
