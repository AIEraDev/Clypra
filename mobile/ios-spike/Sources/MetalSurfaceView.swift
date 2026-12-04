import QuartzCore
import SwiftUI
import UIKit

/// UIView backed directly by `CAMetalLayer` so `clypra-engine` renders without
/// WebView or CoreAnimation readback copies.
public final class MetalHostUIView: UIView {
    public override class var layerClass: AnyClass {
        CAMetalLayer.self
    }

    public var metalLayer: CAMetalLayer {
        // Guaranteed by `layerClass` override above.
        return layer as! CAMetalLayer
    }

    var onLayerAttached: ((CAMetalLayer, UInt32, UInt32) -> Void)?
    var onLayerResized: ((UInt32, UInt32) -> Void)?
    private var attachedOnce = false

    public override init(frame: CGRect) {
        super.init(frame: frame)
        configureLayer()
    }

    public required init?(coder: NSCoder) {
        super.init(coder: coder)
        configureLayer()
    }

    private func configureLayer() {
        contentScaleFactor = UIScreen.main.scale
        metalLayer.contentsScale = contentScaleFactor
        metalLayer.pixelFormat = .bgra8Unorm
        metalLayer.framebufferOnly = true
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        let scale = max(1.0, window?.screen.scale ?? UIScreen.main.scale)
        contentScaleFactor = scale
        metalLayer.contentsScale = scale

        let pxWidth = max(1, UInt32((bounds.width * scale).rounded()))
        let pxHeight = max(1, UInt32((bounds.height * scale).rounded()))
        metalLayer.drawableSize = CGSize(width: CGFloat(pxWidth), height: CGFloat(pxHeight))

        if !attachedOnce {
            attachedOnce = true
            onLayerAttached?(metalLayer, pxWidth, pxHeight)
        } else {
            onLayerResized?(pxWidth, pxHeight)
        }
    }
}

public struct MetalSurfaceRepresentable: UIViewRepresentable {
    public let onAttach: (CAMetalLayer, UInt32, UInt32) -> Void
    public let onResize: (UInt32, UInt32) -> Void

    public init(
        onAttach: @escaping (CAMetalLayer, UInt32, UInt32) -> Void,
        onResize: @escaping (UInt32, UInt32) -> Void
    ) {
        self.onAttach = onAttach
        self.onResize = onResize
    }

    public func makeUIView(context: Context) -> MetalHostUIView {
        let view = MetalHostUIView(frame: .zero)
        view.onLayerAttached = onAttach
        view.onLayerResized = onResize
        return view
    }

    public func updateUIView(_ uiView: MetalHostUIView, context: Context) {
        uiView.onLayerAttached = onAttach
        uiView.onLayerResized = onResize
    }
}
