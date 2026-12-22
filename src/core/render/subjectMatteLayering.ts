/**
 * subjectMatteLayering.ts
 *
 * Release 8e: Text behind the subject, composited using Clypra's existing
 * baked subject-matte format (.clymatte), strictly behind a feature flag that
 * falls back cleanly to text in front.
 */

export interface SubjectMatteResolution {
  mode: "behind-subject" | "in-front";
  mattePath?: string;
  featherPx: number;
  fallbackReason?: "flag-disabled" | "not-requested" | "missing-matte";
}

let _textBehindSubjectFlag = false;

export function isTextBehindSubjectEnabled(): boolean {
  return _textBehindSubjectFlag;
}

export function setTextBehindSubjectEnabled(enabled: boolean): void {
  _textBehindSubjectFlag = Boolean(enabled);
}

/**
 * Resolve whether a text layer should composite behind the subject using a
 * baked `.clymatte` matte or fall back to standard in-front rendering.
 */
export function resolveTextSubjectLayering(options: {
  behindSubject?: boolean;
  subjectFeather?: number;
  mattePath?: string | null;
  flagOverride?: boolean;
}): SubjectMatteResolution {
  const featherPx = Math.max(0, Math.min(20, options.subjectFeather ?? 4));
  const enabled =
    options.flagOverride !== undefined
      ? options.flagOverride
      : _textBehindSubjectFlag;

  if (!enabled) {
    return { mode: "in-front", featherPx, fallbackReason: "flag-disabled" };
  }
  if (!options.behindSubject) {
    return { mode: "in-front", featherPx, fallbackReason: "not-requested" };
  }
  if (!options.mattePath || !options.mattePath.endsWith(".clymatte")) {
    return { mode: "in-front", featherPx, fallbackReason: "missing-matte" };
  }

  return {
    mode: "behind-subject",
    mattePath: options.mattePath,
    featherPx,
  };
}
