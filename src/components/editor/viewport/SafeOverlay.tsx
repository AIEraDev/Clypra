import React from "react";
import { computeSafeMarginBounds } from "@/lib/text/readablePlacement";
import {
  computePlatformSafeRect,
  type SocialPlatformPreset,
} from "@/features/social-shorts/platformPresets";

interface SafeOverlayProps {
  visible: boolean;
  displayWidth: number;
  displayHeight: number;
  displayOffset?: { x: number; y: number };
  /** Optional social delivery target to overlay platform UI safe-zone insets. */
  platformPreset?: SocialPlatformPreset | null;
}

export const SafeOverlay: React.FC<SafeOverlayProps> = ({
  visible,
  displayWidth,
  displayHeight,
  platformPreset,
}) => {
  if (!visible) return null;

  // 90% Action Safe dimensions
  const actionWidth = displayWidth * 0.9;
  const actionHeight = displayHeight * 0.9;
  const actionX = (displayWidth - actionWidth) / 2;
  const actionY = (displayHeight - actionHeight) / 2;

  // Authoritative title-safe bounds shared with Readable Placement clamping
  const titleSafe = computeSafeMarginBounds(displayWidth, displayHeight);

  // Optional platform UI safe-zone (scaled from preset reference dimensions)
  const platformSafe = platformPreset
    ? (() => {
        const rect = computePlatformSafeRect(platformPreset);
        const sx = displayWidth / Math.max(1, platformPreset.width);
        const sy = displayHeight / Math.max(1, platformPreset.height);
        return {
          x: rect.x * sx,
          y: rect.y * sy,
          width: rect.width * sx,
          height: rect.height * sy,
          label: platformPreset.name,
        };
      })()
    : null;

  return (
    <div
      className="absolute inset-0 pointer-events-none z-30 select-none animate-in fade-in duration-200"
      style={{
        width: "100%",
        height: "100%",
      }}
    >
      {/* 90% Action Safe Boundary */}
      <div
        className="absolute border border-dashed border-cyan-400/40 rounded-sm"
        style={{
          left: actionX,
          top: actionY,
          width: actionWidth,
          height: actionHeight,
        }}
      >
        <span className="absolute -top-4 left-1 text-[8px] font-bold font-mono text-cyan-400/50 uppercase tracking-wider select-none">
          Action Safe (90%)
        </span>
      </div>

      {/* Authoritative Safe Margin Boundary */}
      <div
        className="absolute border border-dashed border-indigo-400/50 rounded-sm"
        style={{
          left: titleSafe.x,
          top: titleSafe.y,
          width: titleSafe.width,
          height: titleSafe.height,
        }}
      >
        <span className="absolute -top-4 left-1 text-[8px] font-bold font-mono text-indigo-400/60 uppercase tracking-wider select-none">
          Title Safe (84%)
        </span>
      </div>

      {/* Optional Platform UI Safe-Zone Boundary */}
      {platformSafe && (
        <div
          data-testid="platform-safe-zone"
          className="absolute border border-dashed border-amber-400/70 rounded-sm"
          style={{
            left: platformSafe.x,
            top: platformSafe.y,
            width: platformSafe.width,
            height: platformSafe.height,
          }}
        >
          <span className="absolute -bottom-4 right-1 text-[8px] font-bold font-mono text-amber-300/80 uppercase tracking-wider select-none">
            {platformSafe.label}
          </span>
        </div>
      )}

      {/* Center Crosshair Marker (relative to viewport container) */}
      <div
        className="absolute w-4 h-px bg-accent/40"
        style={{
          left: displayWidth / 2 - 8,
          top: displayHeight / 2,
        }}
      />
      <div
        className="absolute h-4 w-px bg-accent/40"
        style={{
          left: displayWidth / 2,
          top: displayHeight / 2 - 8,
        }}
      />
    </div>
  );
};
