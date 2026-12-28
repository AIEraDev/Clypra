import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

struct HomeShellView: View {
    @ObservedObject var store: PrototypeStore
    @Namespace private var navNamespace

    var body: some View {
        let p = store.palette

        ZStack(alignment: .bottom) {
            ZStack {
                switch store.homeTab {
                case .edit: EditStudioHomeView(store: store)
                case .templates: TemplatesHubView(store: store)
                case .projects: ProjectsListView(store: store)
                case .capture: CaptureView(store: store)
                case .settings: SettingsView(store: store)
                }
            }
            .id(store.homeTab)
            .transition(
                store.scenario.reduceMotion
                    ? .opacity
                    : .asymmetric(
                        insertion: .move(edge: .trailing),
                        removal: .opacity
                    )
            )
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(p.bgCanvas)
            .scaleEffect(store.showSpotlightSearch && !store.scenario.reduceMotion ? 0.975 : 1.0)
            .blur(radius: store.showSpotlightSearch && !store.scenario.reduceMotion ? 14 : 0)
            .animation(.easeOut(duration: 0.24), value: store.homeTab)
            .animation(.easeOut(duration: 0.22), value: store.showSpotlightSearch)

            // Solid opaque Floating Glass Island bottom bar (Option A, subtle 3pt shadow)
            if store.homeTab != .capture {
                ClypraFloatingBottomBar(
                    activeTab: store.homeTab,
                    palette: p,
                    reduceMotion: store.scenario.reduceMotion,
                    namespace: navNamespace
                ) { nextTab in
                    if nextTab != store.homeTab {
                        store.haptic(0)
                    }
                    store.homeTab = nextTab
                }
                .padding(.horizontal, 18)
                .padding(.bottom, 0)
                .zIndex(10)
            }

            if store.showSpotlightSearch {
                SpotlightSearchOverlay(store: store)
                    .zIndex(50)
            }
        }
        .background(p.bgCanvas.ignoresSafeArea())
        .sheet(isPresented: $store.showNewProjectSheet) { NewProjectSheetView(store: store) }
        .sheet(isPresented: $store.showDebugMenu) { DebugScenarioSheetView(store: store) }
        .sheet(item: Binding(
            get: { store.activeProjectId == nil && store.activeSheet == .sendToDesktop ? store.activeSheet : nil },
            set: { if $0 == nil && store.activeProjectId == nil { store.activeSheet = nil } }
        )) { _ in
            SendToDesktopSheetView(store: store)
        }
    }
}
