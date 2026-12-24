/**
 * Subject-aware text controls.
 *
 * Behind-subject compositing is kept separate from cinematic styling because
 * it is a layer/compositing concern backed by a subject matte artifact.
 */

import React from "react";
import type { TextClip } from "@/types";
import { SubjectMatteSection } from "../sections/SubjectMatteSection";

interface TextSubjectTabProps {
  textClip: TextClip;
  handleUpdate: (key: string, value: any) => void;
}

export const TextSubjectTab: React.FC<TextSubjectTabProps> = ({
  textClip,
  handleUpdate,
}) => (
  <div className="space-y-3 p-2 pt-1">
    <SubjectMatteSection
      textClip={textClip}
      handleUpdate={handleUpdate}
    />
  </div>
);
