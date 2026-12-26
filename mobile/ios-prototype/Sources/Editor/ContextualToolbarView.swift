import SwiftUI

struct ContextualToolbarView: View {
    @ObservedObject var store: PrototypeStore

    var body: some View {
        let p = store.palette
        if let clip = store.selectedClip {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 2) {
                    Button { store.selectedClipId = nil } label: {
                        Image(systemName: "chevron.left")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundColor(p.textPrimary)
                            .frame(width: 36, height: 44)
                            .background(p.surfaceRaised)
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                    }
                    .padding(.trailing, 4)
                    clypraTool(.toolbarSplit, "Split", p.textPrimary) { store.splitSelectedClip() }
                    sfTool("arrow.left.to.line", "Trim L", p.textPrimary) { store.trimStartToPlayhead() }
                    sfTool("arrow.right.to.line", "Trim R", p.textPrimary) { store.trimEndToPlayhead() }
                    sfTool("speedometer", String(format: "%.1fx", clip.speed), p.textPrimary) { store.cycleSelectedSpeed() }
                    clypraTool(clip.volume == 0 ? .volumeMute : .volume, clip.volume == 0 ? "Unmute" : "Mute", p.textPrimary) { store.toggleSelectedMute() }
                    sfTool("diamond", "Keyframe", p.accentPrimary) { store.toggleKeyframeAtPlayhead() }
                    clypraTool(.edit, "Transform", p.textPrimary) { store.activeSheet = .transform }
                    clypraTool(.duplicate, "Duplicate", p.textPrimary) { store.duplicateSelectedClip(toOverlay: false) }
                    clypraTool(.layers, "Stack", p.textPrimary) { store.duplicateSelectedClip(toOverlay: true) }
                    if let proj = store.activeProject, TimelineRules.findJoinableNextClip(for: clip, clips: proj.clips) != nil {
                        sfTool("link", "Join", p.accentPrimary) { store.joinClipWithNext(clipId: clip.id) }
                    }
                    sfTool("delete.left", "Ripple Del", p.danger) { store.rippleDeleteSelectedClip() }
                    clypraTool(.trash, "Delete", p.danger) { store.deleteSelectedClip() }
                    sfTool("ellipsis.circle", "More", p.textPrimary) { store.showClipActions = true }
                }
                .padding(.horizontal, 6)
            }
        } else if store.isOverlayToolbarOpen {
            HStack {
                Button { store.isOverlayToolbarOpen = false } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundColor(p.textPrimary)
                        .frame(width: 40, height: 44)
                        .background(p.surfaceRaised)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                }
                Spacer()
                clypraTool(.launchPlus, "Add overlay", p.textPrimary) {
                    store.pendingImportAsOverlay = true
                    store.activeSheet = .mediaPicker
                }
                Spacer()
            }
            .padding(.horizontal, 12)
        } else {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 2) {
                    clypraTool(.scissors, "Edit", p.textPrimary) { store.selectedClipId = store.activeProject?.clips.first?.id }
                    clypraTool(.audioTab, "Audio", p.textPrimary) { store.activeSheet = .audio }
                    clypraTool(.textTab, "Text", p.textPrimary) { store.activeSheet = .text }
                    clypraTool(.captionsTab, "Captions", p.textPrimary) { store.activeSheet = .captions }
                    clypraTool(.layers, "Overlay", p.textPrimary) { store.isOverlayToolbarOpen = true }
                    clypraTool(.filtersTab, "Filters", p.textPrimary) { store.activeCatalogKind = .filter; store.activeSheet = .filters }
                    clypraTool(.effectsTab, "Effects", p.textPrimary) { store.activeCatalogKind = .videoEffect; store.activeSheet = .catalog }
                    clypraTool(.transitionsTab, "Transitions", p.textPrimary) { store.activeCatalogKind = .transition; store.activeSheet = .catalog }
                    clypraTool(.stickersTab, "Stickers", p.textPrimary) { store.activeCatalogKind = .sticker; store.activeSheet = .catalog }
                    clypraTool(.launchTemplates, "Templates", p.textPrimary) { store.activeCatalogKind = .textTemplate; store.activeSheet = .catalog }
                    sfTool(store.scenario.magneticSnapEnabled ? "magnet.fill" : "magnet", "Snap", store.scenario.magneticSnapEnabled ? p.accentPrimary : p.textMuted) { store.toggleMagneticSnap() }
                    sfTool("arrow.left.and.right.square", "Ripple", store.rippleEditEnabled ? p.accentPrimary : p.textMuted) { store.toggleRippleEdit() }
                    sfTool("square.split.2x1", "Split All", p.textPrimary) { store.splitAllAtPlayhead() }
                    sfTool("arrow.right.to.line.compact", "Close Gaps", p.textPrimary) { store.closeAllGaps() }
                }
                .padding(.horizontal, 6)
            }
        }
    }

    private func clypraTool(_ icon: ClypraIconName, _ label: String, _ color: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 4) {
                ClypraIcon(name: icon, size: 19)
                Text(label).font(ClypraFont.sans(10, weight: .semibold)).lineLimit(1)
            }
            .foregroundColor(color)
            .frame(width: 60, height: 52)
        }
        .buttonStyle(.plain)
    }

    private func sfTool(_ icon: String, _ label: String, _ color: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 4) {
                Image(systemName: icon).font(.system(size: 17))
                Text(label).font(ClypraFont.sans(10, weight: .semibold)).lineLimit(1)
            }
            .foregroundColor(color)
            .frame(width: 60, height: 52)
        }
        .buttonStyle(.plain)
    }
}
