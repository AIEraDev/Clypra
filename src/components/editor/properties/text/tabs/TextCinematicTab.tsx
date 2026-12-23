/**
 * TextCinematicTab.tsx
 *
 * Dedicated "Cinematic" sub-tab in the Text Properties panel for Release 8
 * features:
 * - 8a: Focus & Backdrop (keyframeable Text Blur, Video Dim, Video Blur)
 * - 8b: Word Emphasis (mixed-style phrases + sans-plus-serif presets)
 * - 8c: Word Timing (coming/active/past word states + stacked lines)
 */

import React from "react";
import type { TextClip } from "@/types";
import { TextFocusSection } from "../sections/TextFocusSection";
import { TextMixedStyleSection } from "../sections/TextMixedStyleSection";
import { TextWordTimingSection } from "../sections/TextWordTimingSection";
import { TextStylePackSection } from "../sections/TextStylePackSection";
import { TextPlacementSection } from "../sections/TextPlacementSection";
import { TextFinishingSection } from "../sections/TextFinishingSection";
import { TextMotionSection } from "../sections/TextMotionSection";

interface TextCinematicTabProps {
  textClip: TextClip;
  handleUpdate: (key: string, value: any) => void;
  handleUpdateMultiple?: (fields: Record<string, any>) => void;
}

export const TextCinematicTab: React.FC<TextCinematicTabProps> = ({
  textClip,
  handleUpdate,
  handleUpdateMultiple,
}) => {
  return (
    <div className="space-y-3 pt-1">
      {/* Release 8f: 6-Preset Cinematic Style Pack */}
      <TextStylePackSection
        textClip={textClip}
        handleUpdate={handleUpdate}
        handleUpdateMultiple={handleUpdateMultiple}
      />

      <div className="border-t border-border-default my-2" />

      <TextMotionSection textClip={textClip} handleUpdate={handleUpdate} />

      <div className="border-t border-border-default my-2" />

      {/* Release 8a: Focus & Backdrop */}
      <TextFocusSection
        textClip={textClip}
        handleUpdate={handleUpdate}
        handleUpdateMultiple={handleUpdateMultiple}
      />

      <div className="border-t border-border-default my-2" />

      {/* Release 8b: Mixed-Style Word Emphasis */}
      <TextMixedStyleSection
        textClip={textClip}
        handleUpdate={handleUpdate}
        handleUpdateMultiple={handleUpdateMultiple}
      />

      <div className="border-t border-border-default my-2" />

      {/* Release 8c: Word-Timed Text */}
      <TextWordTimingSection
        textClip={textClip}
        handleUpdate={handleUpdate}
      />

      <div className="border-t border-border-default my-2" />

      {/* Release 8d: Readable Placement */}
      <TextPlacementSection
        textClip={textClip}
        handleUpdate={handleUpdate}
        handleUpdateMultiple={handleUpdateMultiple}
      />

      <div className="border-t border-border-default my-2" />

      {/* Release 8k: Text Finishing */}
      <TextFinishingSection
        textClip={textClip}
        handleUpdate={handleUpdate}
      />
    </div>
  );
};
