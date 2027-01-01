import type { EvaluatedScene, EvaluatedTextLayer } from "@/core/evaluation/types";
import { dlog } from "@/lib/devLog";
import { evaluateKineticCaptionPlanAt } from "./evaluateKineticCaptionPlan";

export type TextRenderConsumer =
  | "canvas-preview"
  | "native-preview"
  | "native-frame-request"
  | "export"
  | "thumbnail"
  | "prefetch"
  | "session-prewarm"
  | "scope";

export type TextRenderSource = "kinetic-beat" | "caption-flat" | "template" | "proxy";

export interface TextRenderRoute {
  layer: EvaluatedTextLayer;
  source: TextRenderSource;
  draw: boolean;
  hitTestProxy: boolean;
}

const diagnosticAtByConsumer = new Map<TextRenderConsumer, number>();

export function buildCaptionVisibleLayersEvent(
  scene: EvaluatedScene,
  routes: readonly TextRenderRoute[],
  consumer: TextRenderConsumer,
): Record<string, unknown> {
  return {
    consumer,
    time: scene.metadata.time,
    layers: routes.filter((route) => route.draw).flatMap(({ layer, source }) => {
      const common = { cueId: layer.captionCue?.id ?? null, groupId: layer.captionGroupId ?? null };
      if (source === "kinetic-beat" && layer.resolvedChoreography?.beats?.length) {
        const time = layer.time ?? scene.metadata.time;
        const tTicks = Math.max(0, Math.round((time - (layer.clipStartTime ?? 0)) * 1_000_000));
        const plan = layer.resolvedChoreography;
        const visible = plan.beats.some((beat) => beat.rasterKey?.startsWith("wh_"))
          ? new Set(evaluateKineticCaptionPlanAt(plan, tTicks, plan.fps || 30).map((state) => state.beatId))
          : undefined;
        return plan.beats
          .filter((beat) => visible ? visible.has(beat.beatId) : tTicks >= beat.startTicks && tTicks < beat.endTicks)
          .map((beat) => ({ ...common, source, beatId: beat.beatId }));
      }
      return [{ ...common, source }];
    }),
  };
}

/** The one render-source policy shared by previews, export, thumbnails, scopes, and prefetch. */
export function resolveDrawableTextSources(
  scene: EvaluatedScene,
  consumer: TextRenderConsumer,
): TextRenderRoute[] {
  const seenGroups = new Set<string>();
  const routes: TextRenderRoute[] = [];

  for (const layer of scene.visualLayers) {
    if (layer.layerType !== "text" || layer.opacity <= 0) continue;
    const groupId = layer.captionGroupId;
    const grouped = Boolean(groupId && layer.textRole === "caption");
    if (groupId && seenGroups.has(groupId)) continue;
    if (groupId) seenGroups.add(groupId);

    const hasPlan = Boolean(layer.resolvedChoreography?.beats?.length);
    const useKinetic = hasPlan || layer.convertedKinetic === true;
    const isTemplate = !grouped && !layer.captionCue &&
      (layer.clipKind === "text-template" || Boolean(layer.templateId));
    const source: TextRenderSource = useKinetic
      ? "kinetic-beat"
      : isTemplate
        ? "template"
        : grouped || layer.captionCue || layer.textRole === "caption"
          ? "caption-flat"
          : "template";
    routes.push({ layer, source, draw: true, hitTestProxy: grouped && useKinetic });
  }

  if (import.meta.env.DEV) {
    const now = performance.now();
    if (now - (diagnosticAtByConsumer.get(consumer) ?? 0) >= 750) {
      diagnosticAtByConsumer.set(consumer, now);
      dlog.info("text", "caption.visible_layers", buildCaptionVisibleLayersEvent(scene, routes, consumer));
    }
  }

  return routes;
}
