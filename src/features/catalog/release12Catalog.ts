/**
 * release12Catalog.ts
 *
 * Release 12a (Catalog map & targets), 12c (Quality gate), 12d (New categories),
 * 12g (Font licensing), 12i (3-tier authorization), and 12j (Capability gap reports).
 */

import { TEXT_PERF_BUDGET } from "@/core/render/textPerfBudget";

export const CATALOG_TARGETS = {
  effectsPerCategory: 30,
  templatesPerCategory: 20,
  animationsPerCategory: 40,
  captionStylesTotal: 24,
} as const;

export const RELEASE_12_NEW_CATEGORIES = [
  "lyrics-karaoke",
  "podcast-interview",
  "tutorial-steps",
  "product-promo",
  "sale-discount",
  "comedy-meme",
  "horror-suspense",
  "wedding",
  "travel",
  "trailer-titles",
  "education",
  "holiday",
] as const;

export interface CatalogItemQualityInput {
  id: string;
  previewMatchesExport: boolean;
  measuredFrameMs: number;
  readableOnLightAndDark: boolean;
  hasThumbnail: boolean;
  hasLoopingPreview: boolean;
  fontLicense?: string;
  capabilityVersion?: string;
}

/**
 * Release 12c + 12g: Quality gate that every catalog item must pass before shipping.
 */
export function validateCatalogItemQualityGate(
  item: CatalogItemQualityInput,
): { passed: boolean; failures: string[] } {
  const failures: string[] = [];
  if (!item.previewMatchesExport) {
    failures.push("Preview and export do not match.");
  }
  if (item.measuredFrameMs > TEXT_PERF_BUDGET.maxTextRasterBudgetMs) {
    failures.push(
      `Frame time (${item.measuredFrameMs.toFixed(1)}ms) exceeds Release 8j budget (${TEXT_PERF_BUDGET.maxTextRasterBudgetMs}ms).`,
    );
  }
  if (!item.readableOnLightAndDark) {
    failures.push("Item is not verified readable on both light and dark video.");
  }
  if (!item.hasThumbnail) {
    failures.push("Missing thumbnail.");
  }
  if (!item.hasLoopingPreview) {
    failures.push("Missing looping preview.");
  }
  if (!item.fontLicense || !item.fontLicense.trim()) {
    failures.push("Missing recorded open/bundled font license (12g).");
  }
  return { passed: failures.length === 0, failures };
}

export type CatalogAction =
  | "generate-preview"
  | "save-private"
  | "stage-local"
  | "publish-shared";

export type ActorRole = "user" | "claude" | "maintainer";

/**
 * Release 12i: 3-tier authorization policy.
 * - Any user can generate & preview, and save to their own private library with approval.
 * - Only maintainers can stage locally or publish to the shared catalog (never from app, never by Claude).
 */
export function checkCatalogAuthorization(options: {
  action: CatalogAction;
  actor: ActorRole;
  userApproved?: boolean;
  hasAdminToken?: boolean;
  fromApp?: boolean;
}): { allowed: boolean; reason?: string } {
  const { action, actor, userApproved, hasAdminToken, fromApp } = options;

  if (action === "generate-preview") {
    return { allowed: true };
  }
  if (action === "save-private") {
    if (actor === "claude") {
      return { allowed: false, reason: "Claude cannot save without explicit user approval." };
    }
    if (!userApproved) {
      return { allowed: false, reason: "Explicit user approval is required after live preview." };
    }
    return { allowed: true };
  }
  if (action === "stage-local") {
    if (actor !== "maintainer") {
      return { allowed: false, reason: "Only maintainers can stage on the local catalog." };
    }
    return { allowed: true };
  }
  // publish-shared
  if (fromApp || actor !== "maintainer" || !hasAdminToken) {
    return {
      allowed: false,
      reason: "Publishing to the shared catalog is restricted to maintainers with an admin token outside the app.",
    };
  }
  return { allowed: true };
}

export interface CapabilityGapReport {
  missingCapabilityType: "renderer" | "animation-property" | "template-node" | "easing" | "font";
  capabilityName: string;
  nearestSupportedFallback: string;
  requiredOrder: readonly string[];
}

/**
 * Release 12j: Structured gap report instead of faking an unsupported capability.
 */
export function createCapabilityGapReport(
  missingCapabilityType: CapabilityGapReport["missingCapabilityType"],
  capabilityName: string,
  nearestSupportedFallback: string,
): CapabilityGapReport {
  return {
    missingCapabilityType,
    capabilityName,
    nearestSupportedFallback,
    requiredOrder: [
      "generator-validation-rules",
      "editor-renderer",
      "export-and-native-parity",
      "tests",
      "catalog-items",
    ],
  };
}
