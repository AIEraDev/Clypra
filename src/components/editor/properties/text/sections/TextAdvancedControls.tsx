/**
 * TextAdvancedControls.tsx
 *
 * Readable placement controls surfaced under the Basic text workflow.
 */

import React from "react";
import type { TextClip } from "@/types";
import { TextPlacementSection } from "./TextPlacementSection";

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
    </div>
  );
};
