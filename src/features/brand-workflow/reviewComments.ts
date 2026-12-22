/**
 * reviewComments.ts
 *
 * Release 13e: Opt-in review links & timecode-tied reviewer comments.
 * Explicitly requires opt-in consent because sharing a review link sends video
 * off the user's device.
 */

export interface ReviewComment {
  id: string;
  author: string;
  timecodeSeconds: number;
  text: string;
  resolved: boolean;
  createdAt: string;
}

export interface ReviewLinkRequest {
  projectId: string;
  optInCloudUpload: boolean;
}

export function validateReviewLinkOptIn(
  req: ReviewLinkRequest,
): { allowed: boolean; error?: string } {
  if (!req.optInCloudUpload) {
    return {
      allowed: false,
      error:
        "Review links upload a preview video off your device. Explicit opt-in consent is required.",
    };
  }
  return { allowed: true };
}

export function sortReviewCommentsByTimecode(
  comments: readonly ReviewComment[],
): ReviewComment[] {
  return [...comments].sort((a, b) => a.timecodeSeconds - b.timecodeSeconds);
}
