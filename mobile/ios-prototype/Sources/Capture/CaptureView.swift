import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

struct CaptureView: View {
    @ObservedObject var store: PrototypeStore
    var body: some View {
        let p = store.palette
        ZStack {
            p.bgPreview.ignoresSafeArea()
            VStack {
                HStack {
                    Button { store.homeTab = .edit } label: {
                        Image(systemName: "chevron.left").foregroundColor(.white).frame(width: 40, height: 40)
                    }
                    Text("Capture (\(store.defaultAspect))").font(ClypraFont.sans(15, weight: .semibold)).foregroundColor(.white)
                    Spacer()
                }
                Spacer()
                RoundedRectangle(cornerRadius: 16)
                    .stroke(Color.white.opacity(0.22), lineWidth: 1)
                    .frame(width: 240, height: 340)
                    .overlay(Text("Mock Camera Viewfinder").font(ClypraFont.sans(13)).foregroundColor(.white.opacity(0.55)))
                Spacer()
                Button {
                    store.createProject(name: "Camera Take", aspectRatio: store.defaultAspect, openPickerAfter: false)
                    store.importMediaAssets([DummyFixtures.mediaLibrary[0]], asOverlay: false)
                } label: {
                    Circle().fill(p.danger).frame(width: 64, height: 64)
                }
                .padding(.bottom, 24)
            }
            .padding(16)
        }
    }
}
