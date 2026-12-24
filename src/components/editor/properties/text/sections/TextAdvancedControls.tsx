/**
 * TextAdvancedControls.tsx
 *
 * Readable placement and mixed-style phrase controls surfaced under the Basic
 * text workflow.
 */

import React from "react";
import type { TextClip } from "@/types";
import { TextPlacementSection } from "./TextPlacementSection";
import { TextMixedStyleSection } from "./TextMixedStyleSection";
import { TextWordTimingSection } from "./TextWordTimingSection";

interface TextAdvancedControlsProps {
  textClip: TextClip;
  handleUpdate: (key: string, value: any) => void;
  handleUpdateMultiple?: (fields: Record<string, any>) => void;
}

export const TextAdvancedControls: React.FC<TextAdvancedControlsProps> = ({
  textClip,
  handleUpdate,
  handleUpdateMultiple,
}) => {
  return (
    <div className="space-y-3 pt-1">
      {/* Release 8d / A5: Readable Placement */}
      <TextPlacementSection
        textClip={textClip}
        handleUpdate={handleUpdate}
        handleUpdateMultiple={handleUpdateMultiple}
      />

      <div className="border-t border-border-default my-2" />

      {/* Release 8b / A3: Mixed-Style Word Emphasis */}
      <TextMixedStyleSection
        textClip={textClip}
        handleUpdate={handleUpdate}
        handleUpdateMultiple={handleUpdateMultiple}
      />

      <div className="border-t border-border-default my-2" />

      {/* Release 8c / A4: Word-Timed Text */}
      <TextWordTimingSection
        textClip={textClip}
        handleUpdate={handleUpdate}
      />
    </div>
  );
};
