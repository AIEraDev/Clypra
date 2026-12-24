import React, { useEffect, useMemo, useState } from "react";
import { evaluateGlyphTransform } from "@/core/animation/glyphAnimator";
import type { RemoteTextAnimationPreset } from "./animationCatalog";

interface TextAnimationPreviewThumbProps {
  preset: RemoteTextAnimationPreset;
  isHovered: boolean;
}

function getIdleProgress(phase: RemoteTextAnimationPreset["phase"]): number {
  if (phase === "in") return 0.65;
  if (phase === "out") return 0.35;
  return 0.5;
}

function buildSampleLines(preset: RemoteTextAnimationPreset): string[][] {
  const unit = preset.stagger?.unit ?? "none";
  if (unit === "line") {
    return [["AB"], ["CD"]];
  }
  if (unit === "word") {
    return [["Aa", " ", "Bb"]];
  }
  if (unit === "character") {
    return [["A", "B", "C"]];
  }
  return [["ABC"]];
}

export const TextAnimationPreviewThumb: React.FC<TextAnimationPreviewThumbProps> = ({
  preset,
  isHovered,
}) => {
  const idleProgress = useMemo(() => getIdleProgress(preset.phase), [preset.phase]);
  const [progress, setProgress] = useState(idleProgress);
  const lines = useMemo(() => buildSampleLines(preset), [preset]);
  const totalUnits = useMemo(
    () => lines.reduce((sum, line) => sum + line.length, 0),
    [lines],
  );

  useEffect(() => {
    if (!isHovered) {
      setProgress(idleProgress);
      return;
    }

    const activeMs = Math.max(400, (preset.previewLoopDuration || preset.defaultDuration || 1.2) * 1000);
    const holdMs = preset.phase === "loop" ? 0 : 280;
    const cycleMs = activeMs + holdMs;
    const start = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = (now - start) % cycleMs;
      const nextProgress = Math.min(1, elapsed / activeMs);
      setProgress(nextProgress);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [idleProgress, isHovered, preset.defaultDuration, preset.phase, preset.previewLoopDuration]);

  let unitIndex = 0;
  const maxTranslatePreviewPx = 14;

  return (
    <div
      className="flex h-full w-full flex-col items-center justify-center overflow-hidden bg-surface-panel/80 px-1 select-none"
      data-testid={`text-animation-thumb-${preset.id}`}
      aria-hidden="true"
    >
      {lines.map((units, lineIdx) => (
        <div
          key={lineIdx}
          className="flex items-center justify-center whitespace-pre text-[11px] font-bold leading-tight text-white"
        >
          {units.map((unit, uIdx) => {
            const t = evaluateGlyphTransform(preset, progress, unitIndex, totalUnits);
            unitIndex += 1;
            const tx = Math.max(
              -maxTranslatePreviewPx,
              Math.min(maxTranslatePreviewPx, t.translateX * 0.22),
            );
            const ty = Math.max(
              -maxTranslatePreviewPx,
              Math.min(maxTranslatePreviewPx, t.translateY * 0.35),
            );
            const blurPx = Math.min(4, Math.max(0, t.blur * 0.28));
            const trackingPx = t.tracking * 0.65;
            return (
              <span
                key={`${lineIdx}-${uIdx}`}
                className="inline-block will-change-transform"
                style={{
                  opacity: Math.max(0.08, Math.min(1, t.opacity)),
                  transform: `translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px) scale(${t.scaleX.toFixed(3)}, ${t.scaleY.toFixed(3)}) rotate(${t.rotation.toFixed(2)}deg)`,
                  filter: blurPx > 0.05 ? `blur(${blurPx.toFixed(2)}px)` : undefined,
                  letterSpacing: Math.abs(trackingPx) > 0.05 ? `${trackingPx.toFixed(2)}px` : undefined,
                }}
              >
                {unit}
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
};
