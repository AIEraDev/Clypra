import SwiftUI

struct PreviewCanvasView: View {
    @ObservedObject var store: PrototypeStore
    let project: Project

    var body: some View {
        let p = store.palette
        let ratio: CGFloat = project.aspectRatio == "16:9" ? 16.0/9.0 : (project.aspectRatio == "1:1" ? 1.0 : 9.0/16.0)
        let active = store.activeClipsAt(store.playheadSec)
        let base = active.first { $0.kind == .video || $0.kind == .image }
        let overlays = active.filter { ($0.kind == .video || $0.kind == .image) && $0.id != base?.id }
        let texts = active.filter { $0.kind == .text }
        let captions = active.filter { $0.kind == .caption }

        ZStack {
            Color(hex: base?.colorSeedHex ?? 0x10151C)
            if project.clips.isEmpty {
                VStack(spacing: 4) {
                    Text("Empty Timeline").font(.subheadline.bold()).foregroundColor(.white)
                    Text("Tap + to add videos or photos").font(.caption).foregroundColor(p.textMuted)
                }
            } else if let b = base {
                VStack(spacing: 2) {
                    Text(b.isMissing ? "MISSING MEDIA" : b.name)
                        .font(.caption.bold())
                        .foregroundColor(b.isMissing ? p.danger : .white)
                        .lineLimit(1)
                    Text("\(b.aspectLabel) · \(String(format: "%.1fx", b.speed))")
                        .font(.caption2).foregroundColor(.white.opacity(0.8))
                }
            }

            ForEach(overlays) { ov in
                let isSel = store.selectedClipId == ov.id
                Color(hex: ov.colorSeedHex)
                    .frame(width: CGFloat(140 * ov.scale), height: CGFloat(100 * ov.scale))
                    .opacity(Double(ov.opacity))
                    .scaleEffect(x: ov.flipX ? -1 : 1, y: ov.flipY ? -1 : 1)
                    .rotationEffect(.degrees(Double(ov.rotationDeg)))
                    .overlay(Text("PIP").font(.caption2.bold()).foregroundColor(.white))
                    .overlay(Rectangle().stroke(isSel ? p.accentPrimary : p.trackOverlayBorder, lineWidth: isSel ? 2 : 1))
                    .offset(x: CGFloat(ov.offsetX * 160), y: CGFloat(ov.offsetY * 220))
                    .onTapGesture { store.selectedClipId = ov.id }
                    .gesture(
                        DragGesture().onEnded { val in
                            store.selectedClipId = ov.id
                            let nx = ov.offsetX + Float(val.translation.width / 160.0)
                            let ny = ov.offsetY + Float(val.translation.height / 220.0)
                            store.updateSelectedTransform(
                                offsetX: abs(nx) < 0.04 ? 0 : nx,
                                offsetY: abs(ny) < 0.04 ? 0 : ny,
                                label: "Move Overlay"
                            )
                        }
                    )
            }

            if let t = texts.first {
                VStack {
                    Text(t.textContent).font(.caption.bold()).foregroundColor(.white)
                        .padding(.horizontal, 8).padding(.vertical, 4)
                        .background(Color.black.opacity(0.6)).cornerRadius(4)
                        .padding(.top, 12)
                    Spacer()
                }
            }

            if let cap = captions.first {
                VStack {
                    Spacer()
                    Text(cap.textContent).font(.caption2.bold()).foregroundColor(.yellow)
                        .padding(.horizontal, 8).padding(.vertical, 3)
                        .background(Color.black.opacity(0.75)).cornerRadius(4)
                        .padding(.bottom, 10)
                }
            }
        }
        .aspectRatio(ratio, contentMode: .fit)
        .padding(8)
    }
}
