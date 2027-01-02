import SwiftUI

private enum ToolbarSubMode: String {
    case none
    case overlay
    case timeline
    case trim
    case captionTiming
}

/// Flagship Option A contextual bottom toolbar with clip-kind specialization
/// and nested L2 sub-bars (`Overlay`, `Timeline`, `Trim`, `Caption Timing`).
/// Exact lockstep parity with Android `EditorBottomToolbar.kt`.
struct ContextualToolbarView: View {
    @ObservedObject var store: PrototypeStore
    @State private var subMode: ToolbarSubMode = .none

    var body: some View {
        let p = store.palette
        let clip = store.selectedClip
        let proj = store.activeProject
        let isOverlayClip: Bool = {
            guard let clip else { return false }
            if clip.kind == .image { return true }
            return proj?.tracks.first(where: { $0.id == clip.trackId })?.type == .overlay
        }()
        let kindDotColor: Color = {
            if subMode == .overlay { return Color(hex: 0x22C55E) }
            if subMode == .timeline { return p.accentPrimary }
            guard let clip else { return p.accentPrimary }
            switch clip.kind {
            case .caption: return Color(hex: 0xC084FC)
            case .text: return Color(hex: 0xFACC15)
            case .filter: return Color(hex: 0x14B8A6)
            case .audio: return Color(hex: 0x34D399)
            case .image: return Color(hex: 0x22C55E)
            case .video: return isOverlayClip ? Color(hex: 0x22C55E) : Color(hex: 0x38BDF8)
            }
        }()
        let showBack = clip != nil || subMode != .none
        let backLabel = subMode != .none ? "Back" : "Done"
        let joinableNext: Clip? = {
            guard let clip, let proj else { return nil }
            return TimelineRules.findJoinableNextClip(for: clip, clips: proj.clips)
        }()

        HStack(spacing: 0) {
            if showBack {
                Button {
                    withAnimation(.easeInOut(duration: 0.16)) {
                        if subMode != .none {
                            if subMode == .overlay { store.isOverlayToolbarOpen = false }
                            subMode = .none
                        } else {
                            store.selectedClipId = nil
                        }
                    }
                    store.haptic(0)
                } label: {
                    VStack(spacing: 1) {
                        Circle().fill(kindDotColor).frame(width: 6, height: 6)
                        Image(systemName: "chevron.left")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundColor(p.textPrimary)
                        Text(backLabel)
                            .font(ClypraFont.sans(8.5, weight: .semibold))
                            .foregroundColor(p.textMuted)
                            .lineLimit(1)
                    }
                    .frame(width: 44, height: 52)
                    .background(p.surfaceRaised)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }
                .buttonStyle(.plain)
                .padding(.trailing, 6)

                Rectangle()
                    .fill(p.isDark ? Color.white.opacity(0.08) : p.borderDefault)
                    .frame(width: 0.75, height: 34)
                    .padding(.trailing, 4)
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 2) {
                    toolbarContent(clip: clip, isOverlayClip: isOverlayClip, joinableNext: joinableNext, p: p)
                }
            }
        }
        .padding(.horizontal, 8)
        .frame(height: 68)
        .onChange(of: store.selectedClipId) { _, next in
            if next == nil {
                if subMode == .trim || subMode == .captionTiming { subMode = .none }
            } else if subMode == .overlay || subMode == .timeline {
                subMode = .none
            }
        }
        .onChange(of: store.isOverlayToolbarOpen) { _, open in
            if open && store.selectedClip == nil { subMode = .overlay }
            else if !open && subMode == .overlay { subMode = .none }
        }
    }

    @ViewBuilder
    private func toolbarContent(clip: Clip?, isOverlayClip: Bool, joinableNext: Clip?, p: ClypraPalette) -> some View {
        // --- L2: Root › Overlay ---
        if subMode == .overlay {
            clypraTool(.launchPlus, "Media PIP", p.accentPrimary) {
                store.pendingImportAsOverlay = true
                store.activeSheet = .mediaPicker
            }
            clypraTool(.textTab, "Text", p.textPrimary) { store.activeSheet = .text }
            clypraTool(.stickersTab, "Sticker", p.textPrimary) {
                store.activeCatalogKind = .sticker; store.activeSheet = .catalog
            }
            clypraTool(.effectsTab, "FX Layer", p.textPrimary) {
                store.activeCatalogKind = .videoEffect; store.activeSheet = .catalog
            }
            clypraTool(.launchTemplates, "Template", p.textPrimary) {
                store.activeCatalogKind = .textTemplate; store.activeSheet = .catalog
            }
        }
        // --- L2: Root › Timeline Tools ---
        else if subMode == .timeline {
            sfTool(
                store.scenario.magneticSnapEnabled ? "magnet.fill" : "magnet",
                store.scenario.magneticSnapEnabled ? "Snap ON" : "Snap",
                store.scenario.magneticSnapEnabled ? p.accentPrimary : p.textMuted
            ) { store.toggleMagneticSnap(); store.haptic(0) }
            sfTool(
                "arrow.left.and.right.square",
                store.rippleEditEnabled ? "Ripple ON" : "Ripple",
                store.rippleEditEnabled ? p.accentPrimary : p.textMuted
            ) { store.toggleRippleEdit(); store.haptic(0) }
            sfTool("square.split.2x1", "Split All", p.textPrimary) { store.splitAllAtPlayhead() }
            sfTool("arrow.right.to.line.compact", "Close Gaps", p.textPrimary) { store.closeAllGaps() }
            sfTool("clock.arrow.circlepath", "History", p.textPrimary) { store.activeSheet = .history }
        }
        // --- L2: Clip › Trim ---
        else if subMode == .trim, clip != nil {
            sfTool("arrow.left.to.line", "Trim L", p.textPrimary) { store.trimStartToPlayhead() }
            sfTool("arrow.right.to.line", "Trim R", p.textPrimary) { store.trimEndToPlayhead() }
            if let next = joinableNext {
                sfTool("link", "Join Next", p.accentPrimary) { store.joinClipWithNext(clipId: next.id) }
            }
        }
        // --- L2: Caption › Sync All Timing ---
        else if subMode == .captionTiming, clip != nil {
            ForEach([(-0.5, "-0.5s"), (-0.1, "-0.1s"), (0.1, "+0.1s"), (0.5, "+0.5s")], id: \.1) { delta, lbl in
                Button {
                    store.shiftAllCaptions(deltaSec: delta)
                    store.haptic(0)
                } label: {
                    Text(lbl)
                        .font(ClypraFont.sans(12, weight: .bold))
                        .foregroundColor(p.textPrimary)
                        .padding(.horizontal, 14)
                        .frame(height: 44)
                        .background(p.surfaceRaised)
                        .clipShape(RoundedRectangle(cornerRadius: 11))
                }
                .buttonStyle(.plain)
                .padding(.horizontal, 2)
            }
        }
        // --- L1: Filter Clip Context ---
        else if let clip, clip.kind == .filter {
            clypraTool(.filtersTab, "Edit", p.accentPrimary) {
                store.activeCatalogKind = .filter; store.activeSheet = .filters
            }
            clypraTool(.toolbarSplit, "Split", p.textPrimary) { store.splitSelectedClip() }
            clypraTool(.scissors, "Trim", p.textPrimary, hasNested: true) {
                withAnimation(.easeInOut(duration: 0.16)) { subMode = .trim }
            }
            clypraTool(.duplicate, "Duplicate", p.textPrimary) { store.duplicateSelectedClip(toOverlay: false) }
            clypraTool(.trash, "Delete", p.danger) { store.deleteSelectedClip() }
        }
        // --- L1: Caption Cue Context ---
        else if let clip, clip.kind == .caption {
            clypraTool(.edit, "Edit Cue", p.accentPrimary) { store.activeSheet = .captions }
            clypraTool(.captionsTab, "Style", p.textPrimary) { store.activeSheet = .captions }
            clypraTool(.toolbarSplit, "Split Cue", p.textPrimary) { store.splitCaptionCue(clipId: clip.id) }
            sfTool("link", "Merge", p.textPrimary) { store.mergeCaptionWithNext(clipId: clip.id) }
            sfTool("clock", "Timing", p.textPrimary, hasNested: true) {
                withAnimation(.easeInOut(duration: 0.16)) { subMode = .captionTiming }
            }
            clypraTool(.fullscreen, "Transform", p.textPrimary) { store.activeSheet = .transform }
            sfTool("sparkles", "Animate", p.accentPrimary) { store.activeSheet = .animation }
            clypraTool(.duplicate, "Duplicate", p.textPrimary) { store.duplicateSelectedClip(toOverlay: false) }
            clypraTool(.trash, "Delete", p.danger) { store.deleteCaptionCue(clipId: clip.id) }
        }
        // --- L1: Text / Effect / Template Context ---
        else if let clip, clip.kind == .text {
            clypraTool(.edit, "Edit", p.accentPrimary) { store.activeSheet = .text }
            clypraTool(.textTab, "Style", p.textPrimary) { store.activeSheet = .text }
            clypraTool(.toolbarSplit, "Split", p.textPrimary) { store.splitSelectedClip() }
            clypraTool(.scissors, "Trim", p.textPrimary, hasNested: true) {
                withAnimation(.easeInOut(duration: 0.16)) { subMode = .trim }
            }
            clypraTool(.fullscreen, "Transform", p.textPrimary) { store.activeSheet = .transform }
            sfTool("sparkles", "Animate", p.accentPrimary) { store.activeSheet = .animation }
            sfTool("diamond", "Keyframe", p.accentPrimary) { store.toggleKeyframeAtPlayhead() }
            clypraTool(.duplicate, "Duplicate", p.textPrimary) { store.duplicateSelectedClip(toOverlay: false) }
            clypraTool(.trash, "Delete", p.danger) { store.deleteSelectedClip() }
            clypraTool(.more, "More", p.textPrimary) { store.showClipActions = true }
        }
        // --- L1: Audio / Voiceover Context ---
        else if let clip, clip.kind == .audio {
            if clip.volume > 0 {
                clypraTool(.captionsTab, "Captions", p.accentPrimary) { store.activeSheet = .captions }
            }
            clypraTool(.toolbarSplit, "Split", p.textPrimary) { store.splitSelectedClip() }
            clypraTool(.scissors, "Trim", p.textPrimary, hasNested: true) {
                withAnimation(.easeInOut(duration: 0.16)) { subMode = .trim }
            }
            clypraTool(clip.volume == 0 ? .volumeMute : .volume, clip.volume == 0 ? "Unmute" : "Mute", p.accentPrimary) {
                store.toggleSelectedMute()
            }
            sfTool("speedometer", String(format: "%.1fx", clip.speed), p.textPrimary) { store.cycleSelectedSpeed() }
            sfTool("mic", "Voiceover", p.textPrimary) { store.activeSheet = .audio }
            sfTool("diamond", "Vol KF", p.accentPrimary) { store.toggleKeyframeAtPlayhead() }
            clypraTool(.duplicate, "Duplicate", p.textPrimary) { store.duplicateSelectedClip(toOverlay: false) }
            sfTool("delete.left", "Ripple Del", p.danger) { store.rippleDeleteSelectedClip() }
            clypraTool(.trash, "Delete", p.danger) { store.deleteSelectedClip() }
        }
        // --- L1: Image / Overlay (PIP) Context ---
        else if clip != nil && isOverlayClip {
            clypraTool(.toolbarSplit, "Split", p.textPrimary) { store.splitSelectedClip() }
            clypraTool(.scissors, "Trim", p.textPrimary, hasNested: true) {
                withAnimation(.easeInOut(duration: 0.16)) { subMode = .trim }
            }
            clypraTool(.fullscreen, "Transform", p.accentPrimary) { store.activeSheet = .transform }
            clypraTool(.filtersTab, "Filters", p.textPrimary) {
                store.activeCatalogKind = .filter; store.activeSheet = .filters
            }
            clypraTool(.effectsTab, "Adjust", p.textPrimary) { store.activeSheet = .filtersEffects }
            sfTool("sparkles", "Animate", p.accentPrimary) { store.activeSheet = .animation }
            sfTool("diamond", "Keyframe", p.accentPrimary) { store.toggleKeyframeAtPlayhead() }
            clypraTool(.duplicate, "Duplicate", p.textPrimary) { store.duplicateSelectedClip(toOverlay: false) }
            clypraTool(.layers, "Stack", p.textPrimary) { store.duplicateSelectedClip(toOverlay: true) }
            clypraTool(.trash, "Delete", p.danger) { store.deleteSelectedClip() }
            clypraTool(.more, "More", p.textPrimary) { store.showClipActions = true }
        }
        // --- L1: Main Video (V1) Context ---
        else if let clip {
            let hasAudioTrack = store.activeProject?.resolvedBinAssets.first(where: { $0.id == clip.mediaAssetId })?.hasAudio
            if clip.kind == .video && clip.volume > 0 && hasAudioTrack != false {
                clypraTool(.captionsTab, "Captions", p.accentPrimary) { store.activeSheet = .captions }
            }
            clypraTool(.toolbarSplit, "Split", p.textPrimary) { store.splitSelectedClip() }
            clypraTool(.scissors, "Trim", p.textPrimary, hasNested: true) {
                withAnimation(.easeInOut(duration: 0.16)) { subMode = .trim }
            }
            sfTool("speedometer", String(format: "%.1fx", clip.speed), p.textPrimary) { store.cycleSelectedSpeed() }
            clypraTool(clip.volume == 0 ? .volumeMute : .volume, clip.volume == 0 ? "Unmute" : "Mute", p.textPrimary) {
                store.toggleSelectedMute()
            }
            clypraTool(.audioTab, "Audio", p.textPrimary) { store.activeSheet = .audio }
            clypraTool(.filtersTab, "Filters", p.textPrimary) {
                store.activeCatalogKind = .filter; store.activeSheet = .filters
            }
            clypraTool(.effectsTab, "Adjust", p.textPrimary) { store.activeSheet = .filtersEffects }
            clypraTool(.fullscreen, "Transform", p.textPrimary) { store.activeSheet = .transform }
            sfTool("sparkles", "Animate", p.accentPrimary) { store.activeSheet = .animation }
            sfTool("diamond", "Keyframe", p.accentPrimary) { store.toggleKeyframeAtPlayhead() }
            clypraTool(.duplicate, "Duplicate", p.textPrimary) { store.duplicateSelectedClip(toOverlay: false) }
            clypraTool(.layers, "Overlay", p.textPrimary) { store.duplicateSelectedClip(toOverlay: true) }
            sfTool("delete.left", "Ripple Del", p.danger) { store.rippleDeleteSelectedClip() }
            clypraTool(.trash, "Delete", p.danger) { store.deleteSelectedClip() }
            clypraTool(.more, "More", p.textPrimary) { store.showClipActions = true }
        }
        // --- L0: Root Creation Bar ---
        else {
            clypraTool(.scissors, "Edit", p.accentPrimary) { selectClipAtPlayhead() }
            clypraTool(.audioTab, "Audio", p.textPrimary) { store.activeSheet = .audio }
            clypraTool(.textTab, "Text", p.textPrimary) { store.activeSheet = .text }
            clypraTool(.layers, "Overlay", p.textPrimary, hasNested: true) {
                store.isOverlayToolbarOpen = true
                withAnimation(.easeInOut(duration: 0.16)) { subMode = .overlay }
            }
            clypraTool(.filtersTab, "Filters", p.textPrimary) {
                store.activeCatalogKind = .filter; store.activeSheet = .filters
            }
            clypraTool(.effectsTab, "Effects", p.textPrimary) {
                store.activeCatalogKind = .videoEffect; store.activeSheet = .catalog
            }
            clypraTool(.transitionsTab, "Transit.", p.textPrimary) {
                store.activeCatalogKind = .transition; store.activeSheet = .catalog
            }
            clypraTool(.stickersTab, "Stickers", p.textPrimary) {
                store.activeCatalogKind = .sticker; store.activeSheet = .catalog
            }
            clypraTool(.launchTemplates, "Template", p.textPrimary) {
                store.activeCatalogKind = .textTemplate; store.activeSheet = .catalog
            }
            clypraTool(.more, "Timeline", p.textPrimary, hasNested: true) {
                withAnimation(.easeInOut(duration: 0.16)) { subMode = .timeline }
            }
        }
    }

    private func selectClipAtPlayhead() {
        guard let proj = store.activeProject else { return }
        let t = store.playheadSec
        let trackOrder = Dictionary(uniqueKeysWithValues: proj.tracks.map { ($0.id, $0.index) })
        let hit = proj.clips
            .filter { t >= $0.startTimeSec && t < $0.startTimeSec + $0.durationSec }
            .max(by: { (trackOrder[$0.trackId] ?? 0) < (trackOrder[$1.trackId] ?? 0) })
            ?? proj.clips.first
        if let hit {
            store.selectedClipId = hit.id
            store.haptic(0)
        }
    }

    private func clypraTool(_ icon: ClypraIconName, _ label: String, _ color: Color, hasNested: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            ZStack(alignment: .topTrailing) {
                VStack(spacing: 4) {
                    ClypraIcon(name: icon, size: 19)
                    Text(label)
                        .font(ClypraFont.sans(10, weight: .semibold))
                        .lineLimit(1)
                }
                .foregroundColor(color)
                .frame(width: 56, height: 54)

                if hasNested {
                    Circle()
                        .fill(store.palette.accentPrimary)
                        .frame(width: 5, height: 5)
                        .padding(.top, 7)
                        .padding(.trailing, 7)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func sfTool(_ icon: String, _ label: String, _ color: Color, hasNested: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            ZStack(alignment: .topTrailing) {
                VStack(spacing: 4) {
                    Image(systemName: icon).font(.system(size: 17))
                    Text(label)
                        .font(ClypraFont.sans(10, weight: .semibold))
                        .lineLimit(1)
                }
                .foregroundColor(color)
                .frame(width: 56, height: 54)

                if hasNested {
                    Circle()
                        .fill(store.palette.accentPrimary)
                        .frame(width: 5, height: 5)
                        .padding(.top, 7)
                        .padding(.trailing, 7)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}
