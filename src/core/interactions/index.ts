/**
 * Interactions - Imperative interaction controllers
 *
 * High-frequency user interactions (transform, viewport) that operate
 * at >4Hz and should not trigger React re-renders on every update.
 */

export {
  TransformController,
  getTransformController,
  resetTransformController,
  type ActiveSnapGuides,
  type DragGeometry,
  type TransformListener,
} from "./TransformController";

export { ViewportController, getViewportController, resetViewportController, type Viewport, type ViewportListener } from "./ViewportController";

export { EditingActions } from "./EditingActions";
export type { CornerResizePrimaryAxis } from "./transformTypes";
export {
  isDialogBlockingEditorShortcuts,
  isNativeDialogOrUnfocused,
  withNativeDialogGuard,
} from "./dialogShortcutGuard";

export {
  PreviewInteractionCoordinator,
  getPreviewInteractionCoordinator,
  resetPreviewInteractionCoordinator,
  type PreviewGeneration,
  type PreviewInteractionCancelReason,
  type PreviewInteractionKind,
  type PreviewInteractionOptions,
  type PreviewInteractionSnapshot,
  type PreviewInteractionToken,
  type PreviewTransportBridge,
} from "./PreviewInteractionCoordinator";

export {
  createLatestFrameQueue,
  createCoalescedPointerDrag,
  type CoalescedFrameQueue,
  type CoalescedPointerDrag,
} from "./coalescedPointerDrag";

export {
  InteractiveTextRenderCoordinator,
  classifyTextInvalidation,
  type InteractiveTextEditCallbacks,
  type InteractiveTextEditMeta,
  type InteractiveTextEditToken,
  type TextInteractionStageTimings,
  type TextInvalidationClass,
} from "./InteractiveTextRenderCoordinator";
