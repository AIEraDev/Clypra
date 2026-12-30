import SwiftUI

/// Official custom-made Clypra icons imported directly from desktop
/// src/components/ui/icons/index.tsx (24x24 viewBox, rounded caps/joins).
enum ClypraIconName: String {
    case launchPlus
    case launchImportMedia
    case launchTemplates
    case launchCameraBooth
    case launchPhoneTransfer
    case search
    case settings
    case themeDark
    case themeLight
    case more
    case folder
    case scissors
    case captionsTab
    case effectsTab
    case filtersTab
    case stickersTab
    case audioTab
    case textTab
    case transitionsTab
    case layers
    case video
    case play
    case close
    case edit
    case duplicate
    case trash
    case ratioVertical
    case ratioWidescreen
    case ratioSquare
    case ratioUltrawide
    case pause
    case volume
    case volumeMute
    case fullscreen
    case exitFullscreen
    case toolbarUndo
    case toolbarRedo
    case toolbarSplit
    case export
    case launchOpenProject
    case launchRecordScreen
    case recent
    case home
    case chevronDown
    case chevronUp
    case viewGrid
    case viewList
    case revealFolder
    case assetsTab
    case clipsTab
    case cut
    case plus
    case copy
    case toolbarDelete
    case toolbarDeleteLeft
    case toolbarDeleteRight
    case toolbarCloseGap
    case toolbarRecordVoiceover
    case toolbarSnapOn
    case toolbarSnapOff
    case splitAtPlayhead
    case music
    case image
    case text
    case account
}

struct ClypraIcon: View {
    let name: ClypraIconName
    var size: CGFloat = 20
    var lineWidth: CGFloat = 2.0

    var body: some View {
        ClypraIconShape(name: name)
            .stroke(style: StrokeStyle(lineWidth: lineWidth * (size / 24.0), lineCap: .round, lineJoin: .round))
            .frame(width: size, height: size)
    }
}

private struct ClypraIconShape: Shape {
    let name: ClypraIconName

    func path(in rect: CGRect) -> Path {
        var p = Path()
        let s = min(rect.width, rect.height) / 24.0
        switch name {
        case .launchPlus:
            p.move(to: CGPoint(x: 12*s, y: 5*s))
            p.addLine(to: CGPoint(x: 12*s, y: 19*s))
            p.move(to: CGPoint(x: 5*s, y: 12*s))
            p.addLine(to: CGPoint(x: 19*s, y: 12*s))
        case .launchImportMedia:
            p.move(to: CGPoint(x: 4*s, y: 15*s))
            p.addLine(to: CGPoint(x: 4*s, y: 18*s))
            svgArc(path: &p, x0: 4, y0: 18, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 6, y1: 20, s: s)
            p.addLine(to: CGPoint(x: 18*s, y: 20*s))
            svgArc(path: &p, x0: 18, y0: 20, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 20, y1: 18, s: s)
            p.addLine(to: CGPoint(x: 20*s, y: 15*s))
            p.move(to: CGPoint(x: 12*s, y: 3*s))
            p.addLine(to: CGPoint(x: 12*s, y: 14*s))
            p.move(to: CGPoint(x: 8.5*s, y: 10.5*s))
            p.addLine(to: CGPoint(x: 12*s, y: 14*s))
            p.addLine(to: CGPoint(x: 15.5*s, y: 10.5*s))
        case .launchTemplates:
            p.addRoundedRect(in: CGRect(x: 3*s, y: 4*s, width: 18*s, height: 16*s), cornerSize: CGSize(width: 2*s, height: 2*s))
            p.move(to: CGPoint(x: 3*s, y: 10*s))
            p.addLine(to: CGPoint(x: 21*s, y: 10*s))
            p.move(to: CGPoint(x: 12*s, y: 10*s))
            p.addLine(to: CGPoint(x: 12*s, y: 20*s))
        case .launchCameraBooth:
            p.move(to: CGPoint(x: 5*s, y: 7*s))
            p.addLine(to: CGPoint(x: 8*s, y: 7*s))
            p.addLine(to: CGPoint(x: 9.5*s, y: 4*s))
            p.addLine(to: CGPoint(x: 14.5*s, y: 4*s))
            p.addLine(to: CGPoint(x: 16*s, y: 7*s))
            p.addLine(to: CGPoint(x: 19*s, y: 7*s))
            svgArc(path: &p, x0: 19, y0: 7, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 21, y1: 9, s: s)
            p.addLine(to: CGPoint(x: 21*s, y: 19*s))
            svgArc(path: &p, x0: 21, y0: 19, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 19, y1: 21, s: s)
            p.addLine(to: CGPoint(x: 5*s, y: 21*s))
            svgArc(path: &p, x0: 5, y0: 21, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 3, y1: 19, s: s)
            p.addLine(to: CGPoint(x: 3*s, y: 9*s))
            svgArc(path: &p, x0: 3, y0: 9, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 5, y1: 7, s: s)
            p.closeSubpath()
            p.addEllipse(in: CGRect(x: 9*s, y: 11*s, width: 6*s, height: 6*s))
        case .launchPhoneTransfer:
            p.addRoundedRect(in: CGRect(x: 13*s, y: 3*s, width: 8*s, height: 18*s), cornerSize: CGSize(width: 2*s, height: 2*s))
            p.move(to: CGPoint(x: 17*s, y: 17*s))
            p.addLine(to: CGPoint(x: 17.01*s, y: 17*s))
            p.move(to: CGPoint(x: 11*s, y: 12*s))
            p.addLine(to: CGPoint(x: 3*s, y: 12*s))
            p.move(to: CGPoint(x: 6*s, y: 9*s))
            p.addLine(to: CGPoint(x: 3*s, y: 12*s))
            p.addLine(to: CGPoint(x: 6*s, y: 15*s))
        case .search:
            p.addEllipse(in: CGRect(x: 3*s, y: 3*s, width: 14*s, height: 14*s))
            p.move(to: CGPoint(x: 15*s, y: 15*s))
            p.addLine(to: CGPoint(x: 20*s, y: 20*s))
        case .settings:
            p.move(to: CGPoint(x: 19.24*s, y: 10.46*s))
            p.addLine(to: CGPoint(x: 20.93*s, y: 10.9*s))
            p.addLine(to: CGPoint(x: 20.93*s, y: 13.1*s))
            p.addLine(to: CGPoint(x: 19.24*s, y: 13.54*s))
            p.addLine(to: CGPoint(x: 18.21*s, y: 16.03*s))
            p.addLine(to: CGPoint(x: 19.09*s, y: 17.54*s))
            p.addLine(to: CGPoint(x: 17.54*s, y: 19.09*s))
            p.addLine(to: CGPoint(x: 16.03*s, y: 18.21*s))
            p.addLine(to: CGPoint(x: 13.54*s, y: 19.24*s))
            p.addLine(to: CGPoint(x: 13.1*s, y: 20.93*s))
            p.addLine(to: CGPoint(x: 10.9*s, y: 20.93*s))
            p.addLine(to: CGPoint(x: 10.46*s, y: 19.24*s))
            p.addLine(to: CGPoint(x: 7.97*s, y: 18.21*s))
            p.addLine(to: CGPoint(x: 6.46*s, y: 19.09*s))
            p.addLine(to: CGPoint(x: 4.91*s, y: 17.54*s))
            p.addLine(to: CGPoint(x: 5.79*s, y: 16.03*s))
            p.addLine(to: CGPoint(x: 4.76*s, y: 13.54*s))
            p.addLine(to: CGPoint(x: 3.07*s, y: 13.1*s))
            p.addLine(to: CGPoint(x: 3.07*s, y: 10.9*s))
            p.addLine(to: CGPoint(x: 4.76*s, y: 10.46*s))
            p.addLine(to: CGPoint(x: 5.79*s, y: 7.97*s))
            p.addLine(to: CGPoint(x: 4.91*s, y: 6.46*s))
            p.addLine(to: CGPoint(x: 6.46*s, y: 4.91*s))
            p.addLine(to: CGPoint(x: 7.97*s, y: 5.79*s))
            p.addLine(to: CGPoint(x: 10.46*s, y: 4.76*s))
            p.addLine(to: CGPoint(x: 10.9*s, y: 3.07*s))
            p.addLine(to: CGPoint(x: 13.1*s, y: 3.07*s))
            p.addLine(to: CGPoint(x: 13.54*s, y: 4.76*s))
            p.addLine(to: CGPoint(x: 16.03*s, y: 5.79*s))
            p.addLine(to: CGPoint(x: 17.54*s, y: 4.91*s))
            p.addLine(to: CGPoint(x: 19.09*s, y: 6.46*s))
            p.addLine(to: CGPoint(x: 18.21*s, y: 7.97*s))
            p.closeSubpath()
            p.addEllipse(in: CGRect(x: 9*s, y: 9*s, width: 6*s, height: 6*s))
        case .themeDark:
            p.move(to: CGPoint(x: 10*s, y: 4*s))
            svgArc(path: &p, x0: 10, y0: 4, rx: 8, ry: 8, largeArc: true, sweep: false, x1: 20, y1: 14, s: s)
            svgArc(path: &p, x0: 20, y0: 14, rx: 7.5, ry: 7.5, largeArc: false, sweep: true, x1: 10, y1: 4, s: s)
            p.closeSubpath()
        case .themeLight:
            p.addEllipse(in: CGRect(x: 8*s, y: 8*s, width: 8*s, height: 8*s))
            p.move(to: CGPoint(x: 12*s, y: 4*s))
            p.addLine(to: CGPoint(x: 12.01*s, y: 4*s))
            p.move(to: CGPoint(x: 12*s, y: 20*s))
            p.addLine(to: CGPoint(x: 12.01*s, y: 20*s))
            p.move(to: CGPoint(x: 4*s, y: 12*s))
            p.addLine(to: CGPoint(x: 4.01*s, y: 12*s))
            p.move(to: CGPoint(x: 20*s, y: 12*s))
            p.addLine(to: CGPoint(x: 20.01*s, y: 12*s))
            p.move(to: CGPoint(x: 6.34*s, y: 6.34*s))
            p.addLine(to: CGPoint(x: 6.35*s, y: 6.34*s))
            p.move(to: CGPoint(x: 17.66*s, y: 6.34*s))
            p.addLine(to: CGPoint(x: 17.67*s, y: 6.34*s))
            p.move(to: CGPoint(x: 6.34*s, y: 17.66*s))
            p.addLine(to: CGPoint(x: 6.35*s, y: 17.66*s))
            p.move(to: CGPoint(x: 17.66*s, y: 17.66*s))
            p.addLine(to: CGPoint(x: 17.67*s, y: 17.66*s))
        case .more:
            p.move(to: CGPoint(x: 4*s, y: 12*s))
            svgArc(path: &p, x0: 4, y0: 12, rx: 1, ry: 1, largeArc: true, sweep: false, x1: 6, y1: 12, s: s)
            svgArc(path: &p, x0: 6, y0: 12, rx: 1, ry: 1, largeArc: true, sweep: false, x1: 4, y1: 12, s: s)
            p.move(to: CGPoint(x: 11*s, y: 12*s))
            svgArc(path: &p, x0: 11, y0: 12, rx: 1, ry: 1, largeArc: true, sweep: false, x1: 13, y1: 12, s: s)
            svgArc(path: &p, x0: 13, y0: 12, rx: 1, ry: 1, largeArc: true, sweep: false, x1: 11, y1: 12, s: s)
            p.move(to: CGPoint(x: 18*s, y: 12*s))
            svgArc(path: &p, x0: 18, y0: 12, rx: 1, ry: 1, largeArc: true, sweep: false, x1: 20, y1: 12, s: s)
            svgArc(path: &p, x0: 20, y0: 12, rx: 1, ry: 1, largeArc: true, sweep: false, x1: 18, y1: 12, s: s)
        case .folder:
            p.move(to: CGPoint(x: 22*s, y: 19*s))
            svgArc(path: &p, x0: 22, y0: 19, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 20, y1: 21, s: s)
            p.addLine(to: CGPoint(x: 4*s, y: 21*s))
            svgArc(path: &p, x0: 4, y0: 21, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 2, y1: 19, s: s)
            p.addLine(to: CGPoint(x: 2*s, y: 5*s))
            svgArc(path: &p, x0: 2, y0: 5, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 4, y1: 3, s: s)
            p.addLine(to: CGPoint(x: 9*s, y: 3*s))
            p.addLine(to: CGPoint(x: 11*s, y: 6*s))
            p.addLine(to: CGPoint(x: 20*s, y: 6*s))
            svgArc(path: &p, x0: 20, y0: 6, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 22, y1: 8, s: s)
            p.closeSubpath()
        case .scissors:
            p.addEllipse(in: CGRect(x: 3*s, y: 3*s, width: 6*s, height: 6*s))
            p.addEllipse(in: CGRect(x: 3*s, y: 15*s, width: 6*s, height: 6*s))
            p.move(to: CGPoint(x: 20*s, y: 4*s)); p.addLine(to: CGPoint(x: 8.12*s, y: 15.88*s))
            p.move(to: CGPoint(x: 14.47*s, y: 14.48*s)); p.addLine(to: CGPoint(x: 20*s, y: 20*s))
            p.move(to: CGPoint(x: 8.12*s, y: 8.12*s)); p.addLine(to: CGPoint(x: 12*s, y: 12*s))
        case .captionsTab:
            p.addRoundedRect(in: CGRect(x: 3*s, y: 4*s, width: 18*s, height: 16*s), cornerSize: CGSize(width: 2*s, height: 2*s))
            p.move(to: CGPoint(x: 7*s, y: 12*s))
            p.addLine(to: CGPoint(x: 17*s, y: 12*s))
            p.move(to: CGPoint(x: 9*s, y: 16*s))
            p.addLine(to: CGPoint(x: 15*s, y: 16*s))
        case .effectsTab:
            p.move(to: CGPoint(x: 9*s, y: 6*s))
            p.addLine(to: CGPoint(x: 10.5*s, y: 10.5*s))
            p.addLine(to: CGPoint(x: 15*s, y: 12*s))
            p.addLine(to: CGPoint(x: 10.5*s, y: 13.5*s))
            p.addLine(to: CGPoint(x: 9*s, y: 18*s))
            p.addLine(to: CGPoint(x: 7.5*s, y: 13.5*s))
            p.addLine(to: CGPoint(x: 3*s, y: 12*s))
            p.addLine(to: CGPoint(x: 7.5*s, y: 10.5*s))
            p.closeSubpath()
            p.move(to: CGPoint(x: 18*s, y: 3*s))
            p.addLine(to: CGPoint(x: 18*s, y: 7*s))
            p.move(to: CGPoint(x: 16*s, y: 5*s))
            p.addLine(to: CGPoint(x: 20*s, y: 5*s))
            p.move(to: CGPoint(x: 18*s, y: 15*s))
            p.addLine(to: CGPoint(x: 18*s, y: 19*s))
            p.move(to: CGPoint(x: 16*s, y: 17*s))
            p.addLine(to: CGPoint(x: 20*s, y: 17*s))
        case .filtersTab:
            p.addEllipse(in: CGRect(x: 3*s, y: 6*s, width: 12*s, height: 12*s))
            p.addEllipse(in: CGRect(x: 9*s, y: 6*s, width: 12*s, height: 12*s))
        case .stickersTab:
            p.move(to: CGPoint(x: 21*s, y: 12*s))
            p.addLine(to: CGPoint(x: 21*s, y: 5*s))
            svgArc(path: &p, x0: 21, y0: 5, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 19, y1: 3, s: s)
            p.addLine(to: CGPoint(x: 5*s, y: 3*s))
            svgArc(path: &p, x0: 5, y0: 3, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 3, y1: 5, s: s)
            p.addLine(to: CGPoint(x: 3*s, y: 19*s))
            svgArc(path: &p, x0: 3, y0: 19, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 5, y1: 21, s: s)
            p.addLine(to: CGPoint(x: 12*s, y: 21*s))
            p.move(to: CGPoint(x: 12*s, y: 21*s))
            p.addLine(to: CGPoint(x: 12*s, y: 15*s))
            svgArc(path: &p, x0: 12, y0: 15, rx: 3, ry: 3, largeArc: false, sweep: true, x1: 15, y1: 12, s: s)
            p.addLine(to: CGPoint(x: 21*s, y: 12*s))
            p.closeSubpath()
            p.move(to: CGPoint(x: 7*s, y: 8*s))
            p.addLine(to: CGPoint(x: 7.01*s, y: 8*s))
            p.move(to: CGPoint(x: 11*s, y: 8*s))
            p.addLine(to: CGPoint(x: 11.01*s, y: 8*s))
            p.move(to: CGPoint(x: 7*s, y: 12*s))
            svgArc(path: &p, x0: 7, y0: 12, rx: 2.5, ry: 2.5, largeArc: false, sweep: false, x1: 11, y1: 12, s: s)
        case .audioTab:
            p.move(to: CGPoint(x: 4*s, y: 9*s))
            p.addLine(to: CGPoint(x: 4*s, y: 15*s))
            p.move(to: CGPoint(x: 8*s, y: 5*s))
            p.addLine(to: CGPoint(x: 8*s, y: 19*s))
            p.move(to: CGPoint(x: 12*s, y: 4*s))
            p.addLine(to: CGPoint(x: 12*s, y: 20*s))
            p.move(to: CGPoint(x: 16*s, y: 7*s))
            p.addLine(to: CGPoint(x: 16*s, y: 17*s))
            p.move(to: CGPoint(x: 20*s, y: 10*s))
            p.addLine(to: CGPoint(x: 20*s, y: 14*s))
        case .textTab:
            p.move(to: CGPoint(x: 5*s, y: 7*s))
            p.addLine(to: CGPoint(x: 5*s, y: 5*s))
            p.addLine(to: CGPoint(x: 19*s, y: 5*s))
            p.addLine(to: CGPoint(x: 19*s, y: 7*s))
            p.move(to: CGPoint(x: 12*s, y: 5*s))
            p.addLine(to: CGPoint(x: 12*s, y: 19*s))
            p.move(to: CGPoint(x: 9*s, y: 19*s))
            p.addLine(to: CGPoint(x: 15*s, y: 19*s))
        case .transitionsTab:
            p.move(to: CGPoint(x: 3*s, y: 6*s))
            p.addLine(to: CGPoint(x: 12*s, y: 12*s))
            p.addLine(to: CGPoint(x: 3*s, y: 18*s))
            p.closeSubpath()
            p.move(to: CGPoint(x: 21*s, y: 6*s))
            p.addLine(to: CGPoint(x: 12*s, y: 12*s))
            p.addLine(to: CGPoint(x: 21*s, y: 18*s))
            p.closeSubpath()
        case .layers:
            p.move(to: CGPoint(x: 12*s, y: 2*s)); p.addLine(to: CGPoint(x: 2*s, y: 7*s)); p.addLine(to: CGPoint(x: 12*s, y: 12*s)); p.addLine(to: CGPoint(x: 22*s, y: 7*s)); p.addLine(to: CGPoint(x: 12*s, y: 2*s)); p.closeSubpath()
            p.move(to: CGPoint(x: 2*s, y: 17*s)); p.addLine(to: CGPoint(x: 12*s, y: 22*s)); p.addLine(to: CGPoint(x: 22*s, y: 17*s))
            p.move(to: CGPoint(x: 2*s, y: 12*s)); p.addLine(to: CGPoint(x: 12*s, y: 17*s)); p.addLine(to: CGPoint(x: 22*s, y: 12*s))
        case .video:
            p.move(to: CGPoint(x: 23*s, y: 7*s)); p.addLine(to: CGPoint(x: 16*s, y: 12*s)); p.addLine(to: CGPoint(x: 23*s, y: 17*s)); p.addLine(to: CGPoint(x: 23*s, y: 7*s)); p.closeSubpath()
            p.addRoundedRect(in: CGRect(x: 1*s, y: 5*s, width: 15*s, height: 14*s), cornerSize: CGSize(width: 2*s, height: 2*s))
        case .play:
            p.move(to: CGPoint(x: 5*s, y: 3*s)); p.addLine(to: CGPoint(x: 19*s, y: 12*s)); p.addLine(to: CGPoint(x: 5*s, y: 21*s)); p.addLine(to: CGPoint(x: 5*s, y: 3*s)); p.closeSubpath()
        case .close:
            p.move(to: CGPoint(x: 6*s, y: 6*s))
            p.addLine(to: CGPoint(x: 18*s, y: 18*s))
            p.move(to: CGPoint(x: 18*s, y: 6*s))
            p.addLine(to: CGPoint(x: 6*s, y: 18*s))
        case .edit:
            p.move(to: CGPoint(x: 11*s, y: 4*s))
            p.addLine(to: CGPoint(x: 4*s, y: 4*s))
            svgArc(path: &p, x0: 4, y0: 4, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 2, y1: 6, s: s)
            p.addLine(to: CGPoint(x: 2*s, y: 20*s))
            svgArc(path: &p, x0: 2, y0: 20, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 4, y1: 22, s: s)
            p.addLine(to: CGPoint(x: 18*s, y: 22*s))
            svgArc(path: &p, x0: 18, y0: 22, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 20, y1: 20, s: s)
            p.addLine(to: CGPoint(x: 20*s, y: 13*s))
            p.move(to: CGPoint(x: 18.5*s, y: 2.5*s))
            svgArc(path: &p, x0: 18.5, y0: 2.5, rx: 2.121, ry: 2.121, largeArc: false, sweep: true, x1: 21.5, y1: 5.5, s: s)
            p.addLine(to: CGPoint(x: 12*s, y: 15*s))
            p.addLine(to: CGPoint(x: 8*s, y: 16*s))
            p.addLine(to: CGPoint(x: 9*s, y: 12*s))
            p.addLine(to: CGPoint(x: 18.5*s, y: 2.5*s))
            p.closeSubpath()
        case .duplicate:
            p.move(to: CGPoint(x: 16*s, y: 8*s))
            p.addLine(to: CGPoint(x: 16*s, y: 5*s))
            svgArc(path: &p, x0: 16, y0: 5, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 14, y1: 3, s: s)
            p.addLine(to: CGPoint(x: 5*s, y: 3*s))
            svgArc(path: &p, x0: 5, y0: 3, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 3, y1: 5, s: s)
            p.addLine(to: CGPoint(x: 3*s, y: 14*s))
            svgArc(path: &p, x0: 3, y0: 14, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 5, y1: 16, s: s)
            p.addLine(to: CGPoint(x: 8*s, y: 16*s))
            p.addRoundedRect(in: CGRect(x: 8*s, y: 8*s, width: 13*s, height: 13*s), cornerSize: CGSize(width: 2*s, height: 2*s))
            p.move(to: CGPoint(x: 14.5*s, y: 12.5*s))
            p.addLine(to: CGPoint(x: 14.5*s, y: 16.5*s))
            p.move(to: CGPoint(x: 12.5*s, y: 14.5*s))
            p.addLine(to: CGPoint(x: 16.5*s, y: 14.5*s))
        case .trash:
            p.move(to: CGPoint(x: 3*s, y: 6*s)); p.addLine(to: CGPoint(x: 5*s, y: 6*s)); p.addLine(to: CGPoint(x: 21*s, y: 6*s))
            p.move(to: CGPoint(x: 19*s, y: 6*s))
            p.addLine(to: CGPoint(x: 19*s, y: 20*s))
            svgArc(path: &p, x0: 19, y0: 20, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 17, y1: 22, s: s)
            p.addLine(to: CGPoint(x: 7*s, y: 22*s))
            svgArc(path: &p, x0: 7, y0: 22, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 5, y1: 20, s: s)
            p.addLine(to: CGPoint(x: 5*s, y: 6*s))
            p.move(to: CGPoint(x: 8*s, y: 6*s))
            p.addLine(to: CGPoint(x: 8*s, y: 4*s))
            svgArc(path: &p, x0: 8, y0: 4, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 10, y1: 2, s: s)
            p.addLine(to: CGPoint(x: 14*s, y: 2*s))
            svgArc(path: &p, x0: 14, y0: 2, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 16, y1: 4, s: s)
            p.addLine(to: CGPoint(x: 16*s, y: 6*s))
        case .ratioVertical:
            p.addRoundedRect(in: CGRect(x: 7*s, y: 3*s, width: 10*s, height: 18*s), cornerSize: CGSize(width: 2*s, height: 2*s))
        case .ratioWidescreen:
            p.addRoundedRect(in: CGRect(x: 3*s, y: 7*s, width: 18*s, height: 10*s), cornerSize: CGSize(width: 2*s, height: 2*s))
        case .ratioSquare:
            p.addRoundedRect(in: CGRect(x: 5*s, y: 5*s, width: 14*s, height: 14*s), cornerSize: CGSize(width: 2*s, height: 2*s))
        case .ratioUltrawide:
            p.addRoundedRect(in: CGRect(x: 3*s, y: 8*s, width: 18*s, height: 8*s), cornerSize: CGSize(width: 2*s, height: 2*s))
        case .pause:
            p.addRect(CGRect(x: 6*s, y: 4*s, width: 4*s, height: 16*s))
            p.addRect(CGRect(x: 14*s, y: 4*s, width: 4*s, height: 16*s))
        case .volume:
            p.move(to: CGPoint(x: 11*s, y: 5*s)); p.addLine(to: CGPoint(x: 6*s, y: 9*s))
            p.addLine(to: CGPoint(x: 2*s, y: 9*s)); p.addLine(to: CGPoint(x: 2*s, y: 15*s))
            p.addLine(to: CGPoint(x: 6*s, y: 15*s)); p.addLine(to: CGPoint(x: 11*s, y: 19*s)); p.closeSubpath()
            p.move(to: CGPoint(x: 15.54*s, y: 8.46*s))
            svgArc(path: &p, x0: 15.54, y0: 8.46, rx: 5, ry: 5, largeArc: false, sweep: true, x1: 15.54, y1: 15.53, s: s)
            p.move(to: CGPoint(x: 19.07*s, y: 4.93*s))
            svgArc(path: &p, x0: 19.07, y0: 4.93, rx: 10, ry: 10, largeArc: false, sweep: true, x1: 19.07, y1: 19.07, s: s)
        case .volumeMute:
            p.move(to: CGPoint(x: 11*s, y: 5*s)); p.addLine(to: CGPoint(x: 6*s, y: 9*s))
            p.addLine(to: CGPoint(x: 2*s, y: 9*s)); p.addLine(to: CGPoint(x: 2*s, y: 15*s))
            p.addLine(to: CGPoint(x: 6*s, y: 15*s)); p.addLine(to: CGPoint(x: 11*s, y: 19*s)); p.closeSubpath()
            p.move(to: CGPoint(x: 23*s, y: 9*s)); p.addLine(to: CGPoint(x: 17*s, y: 15*s))
            p.move(to: CGPoint(x: 17*s, y: 9*s)); p.addLine(to: CGPoint(x: 23*s, y: 15*s))
        case .fullscreen:
            p.move(to: CGPoint(x: 8*s, y: 3*s)); p.addLine(to: CGPoint(x: 5*s, y: 3*s))
            svgArc(path: &p, x0: 5, y0: 3, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 3, y1: 5, s: s)
            p.addLine(to: CGPoint(x: 3*s, y: 8*s))
            p.move(to: CGPoint(x: 21*s, y: 8*s)); p.addLine(to: CGPoint(x: 21*s, y: 5*s))
            svgArc(path: &p, x0: 21, y0: 5, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 19, y1: 3, s: s)
            p.addLine(to: CGPoint(x: 16*s, y: 3*s))
            p.move(to: CGPoint(x: 16*s, y: 21*s)); p.addLine(to: CGPoint(x: 19*s, y: 21*s))
            svgArc(path: &p, x0: 19, y0: 21, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 21, y1: 19, s: s)
            p.addLine(to: CGPoint(x: 21*s, y: 16*s))
            p.move(to: CGPoint(x: 3*s, y: 16*s)); p.addLine(to: CGPoint(x: 3*s, y: 19*s))
            svgArc(path: &p, x0: 3, y0: 19, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 5, y1: 21, s: s)
            p.addLine(to: CGPoint(x: 8*s, y: 21*s))
        case .exitFullscreen:
            p.move(to: CGPoint(x: 8*s, y: 3*s)); p.addLine(to: CGPoint(x: 8*s, y: 6*s))
            svgArc(path: &p, x0: 8, y0: 6, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 6, y1: 8, s: s)
            p.addLine(to: CGPoint(x: 3*s, y: 8*s))
            p.move(to: CGPoint(x: 21*s, y: 8*s)); p.addLine(to: CGPoint(x: 18*s, y: 8*s))
            svgArc(path: &p, x0: 18, y0: 8, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 16, y1: 6, s: s)
            p.addLine(to: CGPoint(x: 16*s, y: 3*s))
            p.move(to: CGPoint(x: 16*s, y: 21*s)); p.addLine(to: CGPoint(x: 16*s, y: 18*s))
            svgArc(path: &p, x0: 16, y0: 18, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 18, y1: 16, s: s)
            p.addLine(to: CGPoint(x: 21*s, y: 16*s))
            p.move(to: CGPoint(x: 3*s, y: 16*s)); p.addLine(to: CGPoint(x: 6*s, y: 16*s))
            svgArc(path: &p, x0: 6, y0: 16, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 8, y1: 18, s: s)
            p.addLine(to: CGPoint(x: 8*s, y: 21*s))
        case .toolbarUndo:
            p.move(to: CGPoint(x: 8*s, y: 5*s)); p.addLine(to: CGPoint(x: 4*s, y: 9*s)); p.addLine(to: CGPoint(x: 8*s, y: 13*s))
            p.move(to: CGPoint(x: 4*s, y: 9*s)); p.addLine(to: CGPoint(x: 13*s, y: 9*s))
            svgArc(path: &p, x0: 13, y0: 9, rx: 5, ry: 5, largeArc: false, sweep: true, x1: 13, y1: 19, s: s)
            p.addLine(to: CGPoint(x: 9*s, y: 19*s))
        case .toolbarRedo:
            p.move(to: CGPoint(x: 16*s, y: 5*s)); p.addLine(to: CGPoint(x: 20*s, y: 9*s)); p.addLine(to: CGPoint(x: 16*s, y: 13*s))
            p.move(to: CGPoint(x: 20*s, y: 9*s)); p.addLine(to: CGPoint(x: 11*s, y: 9*s))
            svgArc(path: &p, x0: 11, y0: 9, rx: 5, ry: 5, largeArc: false, sweep: false, x1: 11, y1: 19, s: s)
            p.addLine(to: CGPoint(x: 15*s, y: 19*s))
        case .toolbarSplit:
            p.move(to: CGPoint(x: 8*s, y: 7*s)); p.addLine(to: CGPoint(x: 5*s, y: 7*s))
            svgArc(path: &p, x0: 5, y0: 7, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 3, y1: 9, s: s)
            p.addLine(to: CGPoint(x: 3*s, y: 15*s))
            svgArc(path: &p, x0: 3, y0: 15, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 5, y1: 17, s: s)
            p.addLine(to: CGPoint(x: 8*s, y: 17*s))
            p.move(to: CGPoint(x: 16*s, y: 7*s)); p.addLine(to: CGPoint(x: 19*s, y: 7*s))
            svgArc(path: &p, x0: 19, y0: 7, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 21, y1: 9, s: s)
            p.addLine(to: CGPoint(x: 21*s, y: 15*s))
            svgArc(path: &p, x0: 21, y0: 15, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 19, y1: 17, s: s)
            p.addLine(to: CGPoint(x: 16*s, y: 17*s))
            p.move(to: CGPoint(x: 12*s, y: 3*s)); p.addLine(to: CGPoint(x: 12*s, y: 21*s))
        case .export:
            p.move(to: CGPoint(x: 4*s, y: 15*s)); p.addLine(to: CGPoint(x: 4*s, y: 18*s))
            svgArc(path: &p, x0: 4, y0: 18, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 6, y1: 20, s: s)
            p.addLine(to: CGPoint(x: 18*s, y: 20*s))
            svgArc(path: &p, x0: 18, y0: 20, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 20, y1: 18, s: s)
            p.addLine(to: CGPoint(x: 20*s, y: 15*s))
            p.move(to: CGPoint(x: 12*s, y: 15*s)); p.addLine(to: CGPoint(x: 12*s, y: 4*s))
            p.move(to: CGPoint(x: 8.5*s, y: 7.5*s)); p.addLine(to: CGPoint(x: 12*s, y: 4*s)); p.addLine(to: CGPoint(x: 15.5*s, y: 7.5*s))
        case .launchOpenProject:
            p.move(to: CGPoint(x: 14*s, y: 3*s))
            p.addLine(to: CGPoint(x: 7*s, y: 3*s))
            svgArc(path: &p, x0: 7, y0: 3, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 5, y1: 5, s: s)
            p.addLine(to: CGPoint(x: 5*s, y: 19*s))
            svgArc(path: &p, x0: 5, y0: 19, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 7, y1: 21, s: s)
            p.addLine(to: CGPoint(x: 17*s, y: 21*s))
            svgArc(path: &p, x0: 17, y0: 21, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 19, y1: 19, s: s)
            p.addLine(to: CGPoint(x: 19*s, y: 8*s))
            p.closeSubpath()
            p.move(to: CGPoint(x: 14*s, y: 3*s))
            p.addLine(to: CGPoint(x: 14*s, y: 8*s))
            p.addLine(to: CGPoint(x: 19*s, y: 8*s))
            p.move(to: CGPoint(x: 9*s, y: 13*s))
            p.addLine(to: CGPoint(x: 14*s, y: 13*s))
            p.move(to: CGPoint(x: 11*s, y: 17*s))
            p.addLine(to: CGPoint(x: 15*s, y: 17*s))
        case .launchRecordScreen:
            p.move(to: CGPoint(x: 5*s, y: 3*s))
            p.addLine(to: CGPoint(x: 19*s, y: 3*s))
            svgArc(path: &p, x0: 19, y0: 3, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 21, y1: 5, s: s)
            p.addLine(to: CGPoint(x: 21*s, y: 14*s))
            svgArc(path: &p, x0: 21, y0: 14, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 19, y1: 16, s: s)
            p.addLine(to: CGPoint(x: 5*s, y: 16*s))
            svgArc(path: &p, x0: 5, y0: 16, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 3, y1: 14, s: s)
            p.addLine(to: CGPoint(x: 3*s, y: 5*s))
            svgArc(path: &p, x0: 3, y0: 5, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 5, y1: 3, s: s)
            p.closeSubpath()
            p.move(to: CGPoint(x: 12*s, y: 16*s))
            p.addLine(to: CGPoint(x: 12*s, y: 20*s))
            p.move(to: CGPoint(x: 8*s, y: 20*s))
            p.addLine(to: CGPoint(x: 16*s, y: 20*s))
            p.move(to: CGPoint(x: 7*s, y: 8*s))
            p.addLine(to: CGPoint(x: 7.01*s, y: 8*s))
            p.move(to: CGPoint(x: 13*s, y: 10*s))
            svgArc(path: &p, x0: 13, y0: 10, rx: 2, ry: 2, largeArc: true, sweep: false, x1: 17, y1: 10, s: s)
            svgArc(path: &p, x0: 17, y0: 10, rx: 2, ry: 2, largeArc: true, sweep: false, x1: 13, y1: 10, s: s)
        case .recent:
            p.move(to: CGPoint(x: 3*s, y: 12*s))
            svgArc(path: &p, x0: 3, y0: 12, rx: 9, ry: 9, largeArc: true, sweep: false, x1: 21, y1: 12, s: s)
            svgArc(path: &p, x0: 21, y0: 12, rx: 9, ry: 9, largeArc: true, sweep: false, x1: 3, y1: 12, s: s)
            p.move(to: CGPoint(x: 12*s, y: 8*s))
            p.addLine(to: CGPoint(x: 12*s, y: 12*s))
            p.addLine(to: CGPoint(x: 15*s, y: 14*s))
        case .home:
            p.move(to: CGPoint(x: 3*s, y: 11*s))
            p.addLine(to: CGPoint(x: 12*s, y: 3*s))
            p.addLine(to: CGPoint(x: 21*s, y: 11*s))
            p.move(to: CGPoint(x: 5*s, y: 11*s))
            p.addLine(to: CGPoint(x: 5*s, y: 19*s))
            svgArc(path: &p, x0: 5, y0: 19, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 7, y1: 21, s: s)
            p.addLine(to: CGPoint(x: 17*s, y: 21*s))
            svgArc(path: &p, x0: 17, y0: 21, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 19, y1: 19, s: s)
            p.addLine(to: CGPoint(x: 19*s, y: 11*s))
            p.move(to: CGPoint(x: 10*s, y: 21*s))
            p.addLine(to: CGPoint(x: 10*s, y: 16*s))
            svgArc(path: &p, x0: 10, y0: 16, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 14, y1: 16, s: s)
            p.addLine(to: CGPoint(x: 14*s, y: 21*s))
        case .chevronDown:
            p.move(to: CGPoint(x: 6*s, y: 9*s))
            p.addLine(to: CGPoint(x: 12*s, y: 15*s))
            p.addLine(to: CGPoint(x: 18*s, y: 9*s))
        case .chevronUp:
            p.move(to: CGPoint(x: 18*s, y: 15*s))
            p.addLine(to: CGPoint(x: 12*s, y: 9*s))
            p.addLine(to: CGPoint(x: 6*s, y: 15*s))
        case .viewGrid:
            p.move(to: CGPoint(x: 4.5*s, y: 3*s))
            p.addLine(to: CGPoint(x: 8.5*s, y: 3*s))
            svgArc(path: &p, x0: 8.5, y0: 3, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 10, y1: 4.5, s: s)
            p.addLine(to: CGPoint(x: 10*s, y: 8.5*s))
            svgArc(path: &p, x0: 10, y0: 8.5, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 8.5, y1: 10, s: s)
            p.addLine(to: CGPoint(x: 4.5*s, y: 10*s))
            svgArc(path: &p, x0: 4.5, y0: 10, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 3, y1: 8.5, s: s)
            p.addLine(to: CGPoint(x: 3*s, y: 4.5*s))
            svgArc(path: &p, x0: 3, y0: 4.5, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 4.5, y1: 3, s: s)
            p.closeSubpath()
            p.move(to: CGPoint(x: 15.5*s, y: 3*s))
            p.addLine(to: CGPoint(x: 19.5*s, y: 3*s))
            svgArc(path: &p, x0: 19.5, y0: 3, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 21, y1: 4.5, s: s)
            p.addLine(to: CGPoint(x: 21*s, y: 8.5*s))
            svgArc(path: &p, x0: 21, y0: 8.5, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 19.5, y1: 10, s: s)
            p.addLine(to: CGPoint(x: 15.5*s, y: 10*s))
            svgArc(path: &p, x0: 15.5, y0: 10, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 14, y1: 8.5, s: s)
            p.addLine(to: CGPoint(x: 14*s, y: 4.5*s))
            svgArc(path: &p, x0: 14, y0: 4.5, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 15.5, y1: 3, s: s)
            p.closeSubpath()
            p.move(to: CGPoint(x: 4.5*s, y: 14*s))
            p.addLine(to: CGPoint(x: 8.5*s, y: 14*s))
            svgArc(path: &p, x0: 8.5, y0: 14, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 10, y1: 15.5, s: s)
            p.addLine(to: CGPoint(x: 10*s, y: 19.5*s))
            svgArc(path: &p, x0: 10, y0: 19.5, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 8.5, y1: 21, s: s)
            p.addLine(to: CGPoint(x: 4.5*s, y: 21*s))
            svgArc(path: &p, x0: 4.5, y0: 21, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 3, y1: 19.5, s: s)
            p.addLine(to: CGPoint(x: 3*s, y: 15.5*s))
            svgArc(path: &p, x0: 3, y0: 15.5, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 4.5, y1: 14, s: s)
            p.closeSubpath()
            p.move(to: CGPoint(x: 15.5*s, y: 14*s))
            p.addLine(to: CGPoint(x: 19.5*s, y: 14*s))
            svgArc(path: &p, x0: 19.5, y0: 14, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 21, y1: 15.5, s: s)
            p.addLine(to: CGPoint(x: 21*s, y: 19.5*s))
            svgArc(path: &p, x0: 21, y0: 19.5, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 19.5, y1: 21, s: s)
            p.addLine(to: CGPoint(x: 15.5*s, y: 21*s))
            svgArc(path: &p, x0: 15.5, y0: 21, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 14, y1: 19.5, s: s)
            p.addLine(to: CGPoint(x: 14*s, y: 15.5*s))
            svgArc(path: &p, x0: 14, y0: 15.5, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 15.5, y1: 14, s: s)
            p.closeSubpath()
        case .viewList:
            p.move(to: CGPoint(x: 9*s, y: 6*s))
            p.addLine(to: CGPoint(x: 21*s, y: 6*s))
            p.move(to: CGPoint(x: 9*s, y: 12*s))
            p.addLine(to: CGPoint(x: 21*s, y: 12*s))
            p.move(to: CGPoint(x: 9*s, y: 18*s))
            p.addLine(to: CGPoint(x: 21*s, y: 18*s))
            p.move(to: CGPoint(x: 4*s, y: 6*s))
            p.addLine(to: CGPoint(x: 4.01*s, y: 6*s))
            p.move(to: CGPoint(x: 4*s, y: 12*s))
            p.addLine(to: CGPoint(x: 4.01*s, y: 12*s))
            p.move(to: CGPoint(x: 4*s, y: 18*s))
            p.addLine(to: CGPoint(x: 4.01*s, y: 18*s))
        case .revealFolder:
            p.move(to: CGPoint(x: 3*s, y: 8*s))
            svgArc(path: &p, x0: 3, y0: 8, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 5, y1: 6, s: s)
            p.addLine(to: CGPoint(x: 9*s, y: 6*s))
            p.addLine(to: CGPoint(x: 11*s, y: 8*s))
            p.addLine(to: CGPoint(x: 19*s, y: 8*s))
            svgArc(path: &p, x0: 19, y0: 8, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 21, y1: 10, s: s)
            p.addLine(to: CGPoint(x: 21*s, y: 17*s))
            svgArc(path: &p, x0: 21, y0: 17, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 19, y1: 19, s: s)
            p.addLine(to: CGPoint(x: 5*s, y: 19*s))
            svgArc(path: &p, x0: 5, y0: 19, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 3, y1: 17, s: s)
            p.closeSubpath()
            p.move(to: CGPoint(x: 11*s, y: 15*s))
            p.addLine(to: CGPoint(x: 14*s, y: 12*s))
            p.move(to: CGPoint(x: 11*s, y: 12*s))
            p.addLine(to: CGPoint(x: 14*s, y: 12*s))
            p.addLine(to: CGPoint(x: 14*s, y: 15*s))
        case .assetsTab:
            p.move(to: CGPoint(x: 5*s, y: 7*s))
            p.addLine(to: CGPoint(x: 15*s, y: 7*s))
            svgArc(path: &p, x0: 15, y0: 7, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 17, y1: 9, s: s)
            p.addLine(to: CGPoint(x: 17*s, y: 17*s))
            svgArc(path: &p, x0: 17, y0: 17, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 15, y1: 19, s: s)
            p.addLine(to: CGPoint(x: 5*s, y: 19*s))
            svgArc(path: &p, x0: 5, y0: 19, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 3, y1: 17, s: s)
            p.addLine(to: CGPoint(x: 3*s, y: 9*s))
            svgArc(path: &p, x0: 3, y0: 9, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 5, y1: 7, s: s)
            p.closeSubpath()
            p.move(to: CGPoint(x: 7*s, y: 7*s))
            p.addLine(to: CGPoint(x: 7*s, y: 5*s))
            svgArc(path: &p, x0: 7, y0: 5, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 9, y1: 3, s: s)
            p.addLine(to: CGPoint(x: 19*s, y: 3*s))
            svgArc(path: &p, x0: 19, y0: 3, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 21, y1: 5, s: s)
            p.addLine(to: CGPoint(x: 21*s, y: 15*s))
            svgArc(path: &p, x0: 21, y0: 15, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 19, y1: 17, s: s)
            p.addLine(to: CGPoint(x: 17*s, y: 17*s))
            p.move(to: CGPoint(x: 9*s, y: 10.5*s))
            p.addLine(to: CGPoint(x: 9*s, y: 15.5*s))
            p.addLine(to: CGPoint(x: 13*s, y: 13*s))
            p.closeSubpath()
        case .clipsTab:
            p.move(to: CGPoint(x: 5*s, y: 4*s))
            p.addLine(to: CGPoint(x: 19*s, y: 4*s))
            svgArc(path: &p, x0: 19, y0: 4, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 21, y1: 6, s: s)
            p.addLine(to: CGPoint(x: 21*s, y: 18*s))
            svgArc(path: &p, x0: 21, y0: 18, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 19, y1: 20, s: s)
            p.addLine(to: CGPoint(x: 5*s, y: 20*s))
            svgArc(path: &p, x0: 5, y0: 20, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 3, y1: 18, s: s)
            p.addLine(to: CGPoint(x: 3*s, y: 6*s))
            svgArc(path: &p, x0: 3, y0: 6, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 5, y1: 4, s: s)
            p.closeSubpath()
            p.move(to: CGPoint(x: 9*s, y: 8*s))
            p.addLine(to: CGPoint(x: 9.01*s, y: 8*s))
            p.move(to: CGPoint(x: 15*s, y: 8*s))
            p.addLine(to: CGPoint(x: 15.01*s, y: 8*s))
            p.move(to: CGPoint(x: 8.5*s, y: 12.5*s))
            p.addLine(to: CGPoint(x: 15.5*s, y: 12.5*s))
            svgArc(path: &p, x0: 15.5, y0: 12.5, rx: 3.5, ry: 3.5, largeArc: false, sweep: true, x1: 8.5, y1: 12.5, s: s)
            p.closeSubpath()
        case .cut:
            p.move(to: CGPoint(x: 4*s, y: 18*s))
            svgArc(path: &p, x0: 4, y0: 18, rx: 3, ry: 3, largeArc: true, sweep: false, x1: 10, y1: 18, s: s)
            svgArc(path: &p, x0: 10, y0: 18, rx: 3, ry: 3, largeArc: true, sweep: false, x1: 4, y1: 18, s: s)
            p.move(to: CGPoint(x: 14*s, y: 18*s))
            svgArc(path: &p, x0: 14, y0: 18, rx: 3, ry: 3, largeArc: true, sweep: false, x1: 20, y1: 18, s: s)
            svgArc(path: &p, x0: 20, y0: 18, rx: 3, ry: 3, largeArc: true, sweep: false, x1: 14, y1: 18, s: s)
            p.move(to: CGPoint(x: 9*s, y: 15.5*s))
            p.addLine(to: CGPoint(x: 16*s, y: 4*s))
            p.move(to: CGPoint(x: 15*s, y: 15.5*s))
            p.addLine(to: CGPoint(x: 8*s, y: 4*s))
        case .plus:
            p.move(to: CGPoint(x: 12*s, y: 5*s))
            p.addLine(to: CGPoint(x: 12*s, y: 19*s))
            p.move(to: CGPoint(x: 5*s, y: 12*s))
            p.addLine(to: CGPoint(x: 19*s, y: 12*s))
        case .copy:
            p.move(to: CGPoint(x: 11*s, y: 9*s))
            p.addLine(to: CGPoint(x: 20*s, y: 9*s))
            svgArc(path: &p, x0: 20, y0: 9, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 22, y1: 11, s: s)
            p.addLine(to: CGPoint(x: 22*s, y: 20*s))
            svgArc(path: &p, x0: 22, y0: 20, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 20, y1: 22, s: s)
            p.addLine(to: CGPoint(x: 11*s, y: 22*s))
            svgArc(path: &p, x0: 11, y0: 22, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 9, y1: 20, s: s)
            p.addLine(to: CGPoint(x: 9*s, y: 11*s))
            svgArc(path: &p, x0: 9, y0: 11, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 11, y1: 9, s: s)
            p.closeSubpath()
            p.move(to: CGPoint(x: 5*s, y: 15*s))
            p.addLine(to: CGPoint(x: 4*s, y: 15*s))
            svgArc(path: &p, x0: 4, y0: 15, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 2, y1: 13, s: s)
            p.addLine(to: CGPoint(x: 2*s, y: 4*s))
            svgArc(path: &p, x0: 2, y0: 4, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 4, y1: 2, s: s)
            p.addLine(to: CGPoint(x: 13*s, y: 2*s))
            svgArc(path: &p, x0: 13, y0: 2, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 15, y1: 4, s: s)
            p.addLine(to: CGPoint(x: 15*s, y: 5*s))
        case .toolbarDelete:
            p.move(to: CGPoint(x: 4*s, y: 6*s))
            p.addLine(to: CGPoint(x: 20*s, y: 6*s))
            p.move(to: CGPoint(x: 9*s, y: 6*s))
            p.addLine(to: CGPoint(x: 9*s, y: 4*s))
            p.addLine(to: CGPoint(x: 15*s, y: 4*s))
            p.addLine(to: CGPoint(x: 15*s, y: 6*s))
            p.move(to: CGPoint(x: 6*s, y: 6*s))
            p.addLine(to: CGPoint(x: 7*s, y: 19*s))
            svgArc(path: &p, x0: 7, y0: 19, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 9, y1: 21, s: s)
            p.addLine(to: CGPoint(x: 15*s, y: 21*s))
            svgArc(path: &p, x0: 15, y0: 21, rx: 2, ry: 2, largeArc: false, sweep: false, x1: 17, y1: 19, s: s)
            p.addLine(to: CGPoint(x: 18*s, y: 6*s))
            p.move(to: CGPoint(x: 10*s, y: 10*s))
            p.addLine(to: CGPoint(x: 10*s, y: 16*s))
            p.move(to: CGPoint(x: 14*s, y: 10*s))
            p.addLine(to: CGPoint(x: 14*s, y: 16*s))
        case .toolbarDeleteLeft:
            p.move(to: CGPoint(x: 3*s, y: 9*s))
            p.addLine(to: CGPoint(x: 8*s, y: 14*s))
            p.move(to: CGPoint(x: 8*s, y: 9*s))
            p.addLine(to: CGPoint(x: 3*s, y: 14*s))
            p.move(to: CGPoint(x: 12*s, y: 3*s))
            p.addLine(to: CGPoint(x: 12*s, y: 21*s))
            p.move(to: CGPoint(x: 17.5*s, y: 8*s))
            p.addLine(to: CGPoint(x: 19.5*s, y: 8*s))
            svgArc(path: &p, x0: 19.5, y0: 8, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 21, y1: 9.5, s: s)
            p.addLine(to: CGPoint(x: 21*s, y: 14.5*s))
            svgArc(path: &p, x0: 21, y0: 14.5, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 19.5, y1: 16, s: s)
            p.addLine(to: CGPoint(x: 17.5*s, y: 16*s))
            svgArc(path: &p, x0: 17.5, y0: 16, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 16, y1: 14.5, s: s)
            p.addLine(to: CGPoint(x: 16*s, y: 9.5*s))
            svgArc(path: &p, x0: 16, y0: 9.5, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 17.5, y1: 8, s: s)
            p.closeSubpath()
        case .toolbarDeleteRight:
            p.move(to: CGPoint(x: 4.5*s, y: 8*s))
            p.addLine(to: CGPoint(x: 6.5*s, y: 8*s))
            svgArc(path: &p, x0: 6.5, y0: 8, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 8, y1: 9.5, s: s)
            p.addLine(to: CGPoint(x: 8*s, y: 14.5*s))
            svgArc(path: &p, x0: 8, y0: 14.5, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 6.5, y1: 16, s: s)
            p.addLine(to: CGPoint(x: 4.5*s, y: 16*s))
            svgArc(path: &p, x0: 4.5, y0: 16, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 3, y1: 14.5, s: s)
            p.addLine(to: CGPoint(x: 3*s, y: 9.5*s))
            svgArc(path: &p, x0: 3, y0: 9.5, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 4.5, y1: 8, s: s)
            p.closeSubpath()
            p.move(to: CGPoint(x: 12*s, y: 3*s))
            p.addLine(to: CGPoint(x: 12*s, y: 21*s))
            p.move(to: CGPoint(x: 16*s, y: 9*s))
            p.addLine(to: CGPoint(x: 21*s, y: 14*s))
            p.move(to: CGPoint(x: 21*s, y: 9*s))
            p.addLine(to: CGPoint(x: 16*s, y: 14*s))
        case .toolbarCloseGap:
            p.move(to: CGPoint(x: 3*s, y: 8*s))
            p.addLine(to: CGPoint(x: 3*s, y: 16*s))
            p.move(to: CGPoint(x: 21*s, y: 8*s))
            p.addLine(to: CGPoint(x: 21*s, y: 16*s))
            p.move(to: CGPoint(x: 7*s, y: 9*s))
            p.addLine(to: CGPoint(x: 10*s, y: 12*s))
            p.addLine(to: CGPoint(x: 7*s, y: 15*s))
            p.move(to: CGPoint(x: 17*s, y: 9*s))
            p.addLine(to: CGPoint(x: 14*s, y: 12*s))
            p.addLine(to: CGPoint(x: 17*s, y: 15*s))
        case .toolbarRecordVoiceover:
            p.move(to: CGPoint(x: 10*s, y: 3*s))
            p.addLine(to: CGPoint(x: 10*s, y: 3*s))
            svgArc(path: &p, x0: 10, y0: 3, rx: 3, ry: 3, largeArc: false, sweep: true, x1: 13, y1: 6, s: s)
            p.addLine(to: CGPoint(x: 13*s, y: 11*s))
            svgArc(path: &p, x0: 13, y0: 11, rx: 3, ry: 3, largeArc: false, sweep: true, x1: 10, y1: 14, s: s)
            p.addLine(to: CGPoint(x: 10*s, y: 14*s))
            svgArc(path: &p, x0: 10, y0: 14, rx: 3, ry: 3, largeArc: false, sweep: true, x1: 7, y1: 11, s: s)
            p.addLine(to: CGPoint(x: 7*s, y: 6*s))
            svgArc(path: &p, x0: 7, y0: 6, rx: 3, ry: 3, largeArc: false, sweep: true, x1: 10, y1: 3, s: s)
            p.closeSubpath()
            p.move(to: CGPoint(x: 3*s, y: 11*s))
            svgArc(path: &p, x0: 3, y0: 11, rx: 7, ry: 7, largeArc: false, sweep: false, x1: 17, y1: 11, s: s)
            p.move(to: CGPoint(x: 10*s, y: 18*s))
            p.addLine(to: CGPoint(x: 10*s, y: 21*s))
            p.move(to: CGPoint(x: 16*s, y: 6*s))
            svgArc(path: &p, x0: 16, y0: 6, rx: 2, ry: 2, largeArc: true, sweep: false, x1: 20, y1: 6, s: s)
            svgArc(path: &p, x0: 20, y0: 6, rx: 2, ry: 2, largeArc: true, sweep: false, x1: 16, y1: 6, s: s)
        case .toolbarSnapOn:
            p.move(to: CGPoint(x: 3*s, y: 4*s))
            p.addLine(to: CGPoint(x: 9*s, y: 4*s))
            p.addLine(to: CGPoint(x: 9*s, y: 11*s))
            svgArc(path: &p, x0: 9, y0: 11, rx: 3, ry: 3, largeArc: false, sweep: false, x1: 15, y1: 11, s: s)
            p.addLine(to: CGPoint(x: 15*s, y: 4*s))
            p.addLine(to: CGPoint(x: 21*s, y: 4*s))
            p.addLine(to: CGPoint(x: 21*s, y: 11*s))
            svgArc(path: &p, x0: 21, y0: 11, rx: 9, ry: 9, largeArc: false, sweep: true, x1: 3, y1: 11, s: s)
            p.closeSubpath()
            p.move(to: CGPoint(x: 3*s, y: 8*s))
            p.addLine(to: CGPoint(x: 9*s, y: 8*s))
            p.move(to: CGPoint(x: 15*s, y: 8*s))
            p.addLine(to: CGPoint(x: 21*s, y: 8*s))
        case .toolbarSnapOff:
            p.move(to: CGPoint(x: 3*s, y: 4*s))
            p.addLine(to: CGPoint(x: 9*s, y: 4*s))
            p.addLine(to: CGPoint(x: 9*s, y: 11*s))
            svgArc(path: &p, x0: 9, y0: 11, rx: 3, ry: 3, largeArc: false, sweep: false, x1: 15, y1: 11, s: s)
            p.addLine(to: CGPoint(x: 15*s, y: 4*s))
            p.addLine(to: CGPoint(x: 21*s, y: 4*s))
            p.addLine(to: CGPoint(x: 21*s, y: 11*s))
            svgArc(path: &p, x0: 21, y0: 11, rx: 9, ry: 9, largeArc: false, sweep: true, x1: 3, y1: 11, s: s)
            p.closeSubpath()
            p.move(to: CGPoint(x: 4*s, y: 4*s))
            p.addLine(to: CGPoint(x: 20*s, y: 20*s))
        case .splitAtPlayhead:
            p.move(to: CGPoint(x: 3.5*s, y: 7*s))
            p.addLine(to: CGPoint(x: 7.5*s, y: 7*s))
            svgArc(path: &p, x0: 7.5, y0: 7, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 9, y1: 8.5, s: s)
            p.addLine(to: CGPoint(x: 9*s, y: 15.5*s))
            svgArc(path: &p, x0: 9, y0: 15.5, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 7.5, y1: 17, s: s)
            p.addLine(to: CGPoint(x: 3.5*s, y: 17*s))
            svgArc(path: &p, x0: 3.5, y0: 17, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 2, y1: 15.5, s: s)
            p.addLine(to: CGPoint(x: 2*s, y: 8.5*s))
            svgArc(path: &p, x0: 2, y0: 8.5, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 3.5, y1: 7, s: s)
            p.closeSubpath()
            p.move(to: CGPoint(x: 16.5*s, y: 7*s))
            p.addLine(to: CGPoint(x: 20.5*s, y: 7*s))
            svgArc(path: &p, x0: 20.5, y0: 7, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 22, y1: 8.5, s: s)
            p.addLine(to: CGPoint(x: 22*s, y: 15.5*s))
            svgArc(path: &p, x0: 22, y0: 15.5, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 20.5, y1: 17, s: s)
            p.addLine(to: CGPoint(x: 16.5*s, y: 17*s))
            svgArc(path: &p, x0: 16.5, y0: 17, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 15, y1: 15.5, s: s)
            p.addLine(to: CGPoint(x: 15*s, y: 8.5*s))
            svgArc(path: &p, x0: 15, y0: 8.5, rx: 1.5, ry: 1.5, largeArc: false, sweep: true, x1: 16.5, y1: 7, s: s)
            p.closeSubpath()
            p.move(to: CGPoint(x: 12*s, y: 3*s))
            p.addLine(to: CGPoint(x: 12*s, y: 21*s))
        case .music:
            p.move(to: CGPoint(x: 9*s, y: 18*s))
            p.addLine(to: CGPoint(x: 9*s, y: 5*s))
            p.addLine(to: CGPoint(x: 21*s, y: 3*s))
            p.addLine(to: CGPoint(x: 21*s, y: 16*s))
            p.move(to: CGPoint(x: 3*s, y: 18*s))
            svgArc(path: &p, x0: 3, y0: 18, rx: 3, ry: 3, largeArc: true, sweep: false, x1: 9, y1: 18, s: s)
            svgArc(path: &p, x0: 9, y0: 18, rx: 3, ry: 3, largeArc: true, sweep: false, x1: 3, y1: 18, s: s)
            p.move(to: CGPoint(x: 15*s, y: 16*s))
            svgArc(path: &p, x0: 15, y0: 16, rx: 3, ry: 3, largeArc: true, sweep: false, x1: 21, y1: 16, s: s)
            svgArc(path: &p, x0: 21, y0: 16, rx: 3, ry: 3, largeArc: true, sweep: false, x1: 15, y1: 16, s: s)
        case .image:
            p.move(to: CGPoint(x: 5*s, y: 3*s))
            p.addLine(to: CGPoint(x: 19*s, y: 3*s))
            svgArc(path: &p, x0: 19, y0: 3, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 21, y1: 5, s: s)
            p.addLine(to: CGPoint(x: 21*s, y: 19*s))
            svgArc(path: &p, x0: 21, y0: 19, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 19, y1: 21, s: s)
            p.addLine(to: CGPoint(x: 5*s, y: 21*s))
            svgArc(path: &p, x0: 5, y0: 21, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 3, y1: 19, s: s)
            p.addLine(to: CGPoint(x: 3*s, y: 5*s))
            svgArc(path: &p, x0: 3, y0: 5, rx: 2, ry: 2, largeArc: false, sweep: true, x1: 5, y1: 3, s: s)
            p.closeSubpath()
            p.move(to: CGPoint(x: 7*s, y: 8.5*s))
            svgArc(path: &p, x0: 7, y0: 8.5, rx: 1.5, ry: 1.5, largeArc: true, sweep: false, x1: 10, y1: 8.5, s: s)
            svgArc(path: &p, x0: 10, y0: 8.5, rx: 1.5, ry: 1.5, largeArc: true, sweep: false, x1: 7, y1: 8.5, s: s)
            p.move(to: CGPoint(x: 21*s, y: 15*s))
            p.addLine(to: CGPoint(x: 16*s, y: 10*s))
            p.addLine(to: CGPoint(x: 5*s, y: 21*s))
        case .text:
            p.move(to: CGPoint(x: 12*s, y: 3*s))
            p.addLine(to: CGPoint(x: 8*s, y: 3*s))
            p.addCurve(to: CGPoint(x: 4.586*s, y: 3.586*s), control1: CGPoint(x: 6.114*s, y: 3*s), control2: CGPoint(x: 5.172*s, y: 3*s))
            p.addCurve(to: CGPoint(x: 4*s, y: 7*s), control1: CGPoint(x: 4*s, y: 4.172*s), control2: CGPoint(x: 4*s, y: 5.114*s))
            p.addLine(to: CGPoint(x: 4*s, y: 7.95*s))
            p.move(to: CGPoint(x: 12*s, y: 3*s))
            p.addLine(to: CGPoint(x: 16*s, y: 3*s))
            p.addCurve(to: CGPoint(x: 19.414*s, y: 3.586*s), control1: CGPoint(x: 17.886*s, y: 3*s), control2: CGPoint(x: 18.828*s, y: 3*s))
            p.addCurve(to: CGPoint(x: 20*s, y: 7*s), control1: CGPoint(x: 20*s, y: 4.172*s), control2: CGPoint(x: 20*s, y: 5.114*s))
            p.addLine(to: CGPoint(x: 20*s, y: 7.95*s))
            p.move(to: CGPoint(x: 12*s, y: 3*s))
            p.addLine(to: CGPoint(x: 12*s, y: 8*s))
            p.move(to: CGPoint(x: 12*s, y: 21*s))
            p.addLine(to: CGPoint(x: 12*s, y: 12*s))
            p.move(to: CGPoint(x: 7*s, y: 21*s))
            p.addLine(to: CGPoint(x: 17*s, y: 21*s))
        case .account:
            p.move(to: CGPoint(x: 9*s, y: 8*s))
            svgArc(path: &p, x0: 9, y0: 8, rx: 3, ry: 3, largeArc: true, sweep: false, x1: 15, y1: 8, s: s)
            svgArc(path: &p, x0: 15, y0: 8, rx: 3, ry: 3, largeArc: true, sweep: false, x1: 9, y1: 8, s: s)
            p.move(to: CGPoint(x: 4*s, y: 21*s))
            svgArc(path: &p, x0: 4, y0: 21, rx: 8, ry: 6, largeArc: false, sweep: true, x1: 20, y1: 21, s: s)
        }
        return p
    }
}

/// Converts SVG elliptical endpoint arcs (used by rounded corners and circles) into SwiftUI Path curves.
private func svgArc(
    path: inout Path,
    x0: Double, y0: Double,
    rx rxIn: Double, ry ryIn: Double,
    largeArc: Bool, sweep: Bool,
    x1: Double, y1: Double,
    s: CGFloat
) {
    if (x0 == x1 && y0 == y1) { return }
    var rx = abs(rxIn), ry = abs(ryIn)
    if rx == 0 || ry == 0 {
        path.addLine(to: CGPoint(x: x1 * Double(s), y: y1 * Double(s)))
        return
    }
    let dx = (x0 - x1) / 2.0
    let dy = (y0 - y1) / 2.0
    let lam = (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry)
    if lam > 1.0 {
        let root = sqrt(lam)
        rx *= root; ry *= root
    }
    let rx2 = rx * rx, ry2 = ry * ry
    let dx2 = dx * dx, dy2 = dy * dy
    let num = max(0.0, rx2 * ry2 - rx2 * dy2 - ry2 * dx2)
    let den = max(1e-9, rx2 * dy2 + ry2 * dx2)
    let coef = (largeArc == sweep ? -1.0 : 1.0) * sqrt(num / den)
    let cxp = coef * (rx * dy / ry)
    let cyp = coef * (-ry * dx / rx)
    let cx = cxp + (x0 + x1) / 2.0
    let cy = cyp + (y0 + y1) / 2.0

    func angle(_ ux: Double, _ uy: Double, _ vx: Double, _ vy: Double) -> Double {
        let n = sqrt((ux*ux + uy*uy) * (vx*vx + vy*vy))
        guard n > 1e-9 else { return 0 }
        let c = max(-1.0, min(1.0, (ux*vx + uy*vy) / n))
        return (ux*vy - uy*vx < 0 ? -1.0 : 1.0) * acos(c)
    }

    let theta1 = angle(1, 0, (dx - cxp) / rx, (dy - cyp) / ry)
    var dTheta = angle((dx - cxp) / rx, (dy - cyp) / ry, (-dx - cxp) / rx, (-dy - cyp) / ry)
    if !sweep && dTheta > 0 { dTheta -= 2 * .pi }
    else if sweep && dTheta < 0 { dTheta += 2 * .pi }

    let segs = max(1, Int(ceil(abs(dTheta) / (.pi / 6))))
    for k in 1...segs {
        let t = theta1 + dTheta * (Double(k) / Double(segs))
        let px = cx + rx * cos(t)
        let py = cy + ry * sin(t)
        path.addLine(to: CGPoint(x: px * Double(s), y: py * Double(s)))
    }
}
