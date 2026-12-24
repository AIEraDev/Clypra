import { useEffect, useSyncExternalStore } from "react";
import { getApiBaseUrl, getApiHeaders } from "@/lib/api/apiUtils";
import type { KeyframeEasing } from "@/types/keyframes";
import type { MotionBehaviorCategory, MotionPresetMeta, MotionSubCategory } from "@/types/motion";
import { textAnimationCacheManager } from "./cache/textAnimationCache";

export type AnimationTrackProperty =
  | "opacity"
  | "scale"
  | "scaleX"
  | "scaleY"
  | "translateX"
  | "translateY"
  | "rotation"
  | "skewX"
  | "tracking"
  | "blur";

export interface AnimationTrackKeyframe {
  progress: number;
  value: number;
  easing?: string | { type: string };
}

export interface RemoteTextAnimationPreset extends MotionPresetMeta {
  id: string;
  phase: MotionBehaviorCategory;
  tracks: Array<{ property: AnimationTrackProperty; keyframes: AnimationTrackKeyframe[] }>;
  minDuration: number;
  maxDuration: number;
  previewLoopDuration: number;
  stagger?: { unit: "character" | "word" | "line" | "none"; overlap: number; order: string };
  procedural?: { type: string; intensity: number; frequency?: number };
  revisionId?: string;
  updatedAt?: number;
  thumbnailUrl?: string;
  previewUrl?: string;
}

// ── Per-phase snapshot ────────────────────────────────────────────────────────

export interface PhaseSnapshot {
  presets: RemoteTextAnimationPreset[];
  status: "idle" | "loading" | "ready" | "error";
  error?: string;
}

// ── Merged catalog snapshot (external store shape) ────────────────────────────

export interface AnimationCatalogSnapshot {
  /** Flat merge of all fetched-phase presets + individually downloaded presets. */
  presets: RemoteTextAnimationPreset[];
  /** Per-phase granular status for UI loading/error states. */
  phases: Record<MotionBehaviorCategory, PhaseSnapshot>;
  /** Overall derived status. */
  status: "idle" | "loading" | "ready" | "error";
}

// ── Module-level state ────────────────────────────────────────────────────────

const IDLE_PHASE: PhaseSnapshot = { presets: [], status: "idle" };

const phaseSnapshots: Record<MotionBehaviorCategory, PhaseSnapshot> = {
  in: { ...IDLE_PHASE },
  out: { ...IDLE_PHASE },
  loop: { ...IDLE_PHASE },
};

/**
 * In-memory cache for individually downloaded preset revisions.
 * Keyed by preset id. Populated when a user clicks a preset card or on preload.
 */
const downloadedPresets = new Map<string, RemoteTextAnimationPreset>();

/** In-flight deduplication per phase — prevents duplicate network calls. */
const phaseRequests: Partial<Record<MotionBehaviorCategory, Promise<void>>> = {};

const listeners = new Set<() => void>();

// ── Derived merged snapshot ───────────────────────────────────────────────────

function buildMergedSnapshot(): AnimationCatalogSnapshot {
  const seen = new Set<string>();
  const presets: RemoteTextAnimationPreset[] = [];

  for (const phase of ["in", "out", "loop"] as MotionBehaviorCategory[]) {
    for (const p of phaseSnapshots[phase].presets) {
      if (!seen.has(p.id)) {
        seen.add(p.id);
        presets.push(p);
      }
    }
  }

  // Layer in disk-cached manifests so full tracks are available on startup
  for (const [cacheKey, p] of textAnimationCacheManager.manifests.entries()) {
    const id = cacheKey.split("@")[0];
    if (!seen.has(id)) {
      seen.add(id);
      presets.push(p);
    } else {
      const idx = presets.findIndex((x) => x.id === id);
      if (idx !== -1 && p.tracks.length > 0) {
        presets[idx] = p;
      }
    }
  }

  // Layer in session-downloaded presets
  for (const p of downloadedPresets.values()) {
    if (!seen.has(p.id)) {
      seen.add(p.id);
      presets.push(p);
    } else {
      const idx = presets.findIndex((x) => x.id === p.id);
      if (idx !== -1 && p.tracks.length > 0) {
        presets[idx] = p;
      }
    }
  }

  const statuses = [phaseSnapshots.in.status, phaseSnapshots.out.status, phaseSnapshots.loop.status];
  const status: AnimationCatalogSnapshot["status"] =
    statuses.some((s) => s === "loading") ? "loading"
    : statuses.some((s) => s === "ready") ? "ready"
    : statuses.some((s) => s === "error") ? "error"
    : "idle";

  return { presets, phases: { ...phaseSnapshots }, status };
}

let mergedSnapshot: AnimationCatalogSnapshot = buildMergedSnapshot();

function emit() {
  mergedSnapshot = buildMergedSnapshot();
  listeners.forEach((l) => l());
}

// ── Normalization helpers ─────────────────────────────────────────────────────

function phaseOf(value: unknown): MotionBehaviorCategory | null {
  return value === "in" || value === "out" || value === "loop" ? value : null;
}

function categoryOf(value: unknown): MotionSubCategory {
  if (typeof value === "string") {
    const lower = value.toLowerCase();
    if (lower === "3d") return "3D";
    if (lower === "glitch") return "Glitch";
    if (lower === "motion") return "Motion";
  }
  return "Basic";
}

function iconForPreset(name: string, tags: string[]): string {
  const text = `${name} ${tags.join(" ")}`.toLowerCase();
  if (text.includes("zoom") || text.includes("scale")) return "ZoomIn";
  if (text.includes("flip") || text.includes("turn") || text.includes("rotation")) return "RotateCw";
  if (text.includes("wave") || text.includes("water") || text.includes("float")) return "Waves";
  if (text.includes("fade") || text.includes("shine")) return "Sun";
  if (text.includes("glitch") || text.includes("pixel") || text.includes("cyber")) return "Zap";
  if (text.includes("slide") || text.includes("flying") || text.includes("rush")) return "ArrowUp";
  return "Sparkles";
}

export function normalizePreset(value: unknown): RemoteTextAnimationPreset | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const phase = phaseOf(raw.phase ?? raw.category);
  if (!phase || typeof raw.id !== "string" || typeof raw.name !== "string") return null;
  // If tracks is not an array and no revisionId exists, the preset has neither tracks nor a way to fetch them
  if (
    !Array.isArray(raw.tracks) &&
    typeof raw.revisionId !== "string" &&
    typeof raw.activeVersion !== "string"
  ) {
    return null;
  }
  const tags = Array.isArray(raw.tags) ? raw.tags.filter((tag): tag is string => typeof tag === "string") : [];
  const tracks = Array.isArray(raw.tracks)
    ? (raw.tracks.filter((track): track is RemoteTextAnimationPreset["tracks"][number] =>
        !!track &&
        typeof track === "object" &&
        typeof (track as { property?: unknown }).property === "string" &&
        Array.isArray((track as { keyframes?: unknown }).keyframes),
      ) as RemoteTextAnimationPreset["tracks"])
    : [];

  const thumbnailUrl = typeof raw.thumbnailUrl === "string" ? raw.thumbnailUrl : undefined;
  const previewUrl =
    typeof raw.previewUrl === "string"
      ? raw.previewUrl
      : typeof raw.previewVideoUrl === "string"
        ? raw.previewVideoUrl
        : undefined;

  return {
    id: raw.id,
    name: raw.name,
    phase,
    category: phase,
    subCategory: categoryOf(raw.subCategory ?? raw.category),
    tags,
    description: typeof raw.description === "string" ? raw.description : `${raw.name} ${phase} animation`,
    defaultDuration: typeof raw.defaultDuration === "number" ? raw.defaultDuration : 0.6,
    icon: iconForPreset(raw.name, tags),
    tracks,
    minDuration: typeof raw.minDuration === "number" ? raw.minDuration : 0.1,
    maxDuration: typeof raw.maxDuration === "number" ? raw.maxDuration : 5,
    previewLoopDuration: typeof raw.previewLoopDuration === "number" ? raw.previewLoopDuration : 1.2,
    stagger: raw.stagger as RemoteTextAnimationPreset["stagger"],
    procedural: raw.procedural as RemoteTextAnimationPreset["procedural"],
    revisionId:
      typeof raw.revisionId === "string"
        ? raw.revisionId
        : typeof raw.activeVersion === "string"
          ? raw.activeVersion
          : undefined,
    updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : undefined,
    thumbnailUrl,
    previewUrl,
  };
}

// ── Per-phase lazy fetch ──────────────────────────────────────────────────────

/**
 * Fetch the catalog index for a single phase on demand.
 * - Called when the user opens a tab (In / Out / Loop).
 * - In-flight requests are deduplicated — switching back before a fetch
 *   completes reuses the same Promise.
 * - Already-ready phases are served from the in-memory snapshot without
 *   re-fetching unless `force` is true.
 */
export function mergePhaseAnimationPresets(
  remote: RemoteTextAnimationPreset[],
  phase: MotionBehaviorCategory,
): RemoteTextAnimationPreset[] {
  const ids = new Set(remote.map((preset) => preset.id));
  return [
    ...remote,
    ...getBuiltinTextAnimationPresets(phase).filter((preset) => !ids.has(preset.id)),
  ];
}

export async function fetchAnimationPhase(
  phase: MotionBehaviorCategory,
  force = false,
): Promise<void> {
  // Deduplicate concurrent calls for the same phase.
  const inFlight = phaseRequests[phase];
  if (inFlight) return inFlight;

  // Already loaded this session — skip unless forced.
  if (!force && phaseSnapshots[phase].status === "ready") return;

  const run = (async () => {
    const previous = phaseSnapshots[phase];
    phaseSnapshots[phase] = { ...previous, status: "loading", error: undefined };
    emit();
    try {
      const url = `${getApiBaseUrl()}/text-animations?category=${phase}&fields=summary`;
      let response = await fetch(url, {
        headers: getApiHeaders(),
        credentials: "include",
      });
      if (!response.ok) {
        response = await fetch(`${getApiBaseUrl()}/text-animations/${phase}`, {
          headers: getApiHeaders(),
          credentials: "include",
        });
      }
      if (!response.ok) {
        throw new Error(`Catalog fetch failed for "${phase}" (${response.status})`);
      }
      const payload: unknown = await response.json();
      const items: unknown[] = Array.isArray(payload)
        ? payload
        : Array.isArray((payload as Record<string, unknown>)?.items)
          ? ((payload as Record<string, unknown>).items as unknown[])
          : [];
      const presets = mergePhaseAnimationPresets(
        items.map(normalizePreset).filter(Boolean) as RemoteTextAnimationPreset[],
        phase,
      );
      phaseSnapshots[phase] = { presets, status: "ready" };
    } catch (error) {
      const fallback = getBuiltinTextAnimationPresets(phase);
      if (fallback.length > 0) {
        phaseSnapshots[phase] = {
          presets: mergePhaseAnimationPresets(previous.presets, phase),
          status: "ready",
          error: error instanceof Error ? error.message : "Unable to load animation catalog",
        };
      } else {
        phaseSnapshots[phase] = {
          ...previous,
          status: "error",
          error: error instanceof Error ? error.message : "Unable to load animation catalog",
        };
      }
    } finally {
      phaseRequests[phase] = undefined;
      emit();
    }
  })();

  phaseRequests[phase] = run;
  return run;
}

// ── Individual preset download via revision route ─────────────────────────────

/**
 * Download the full immutable preset definition via the revision route and
 * cache it on disk (via textAnimationCacheManager) and in-memory for this session.
 *
 * Route: GET /text-animations/{category}/{id}/revisions/{revisionId}
 */
export async function downloadAnimationPreset(
  preset: RemoteTextAnimationPreset,
): Promise<RemoteTextAnimationPreset | null> {
  // Return immediately if already cached in-memory with tracks.
  const cached = downloadedPresets.get(preset.id);
  if (cached && cached.tracks.length > 0) return cached;

  const { id, phase, revisionId } = preset;

  if (!revisionId) {
    downloadedPresets.set(id, preset);
    emit();
    return preset;
  }

  // Check disk cache first via textAnimationCacheManager
  if (textAnimationCacheManager.isCached(id, revisionId)) {
    const fromDisk = await textAnimationCacheManager.getManifest(id, revisionId);
    if (fromDisk && fromDisk.tracks.length > 0) {
      downloadedPresets.set(id, fromDisk);
      emit();
      return fromDisk;
    }
  }

  try {
    const full = await textAnimationCacheManager.ensureDownloaded(
      id,
      revisionId,
      async () => {
        const response = await fetch(
          `${getApiBaseUrl()}/text-animations/${phase}/${id}/revisions/${revisionId}`,
          { headers: getApiHeaders(), credentials: "include" },
        );
        if (!response.ok) {
          throw new Error(`Revision fetch failed for "${id}@${revisionId}" (${response.status})`);
        }
        const payload: unknown = await response.json();
        const normalized = normalizePreset(payload);
        if (!normalized) throw new Error(`Invalid revision payload for "${id}"`);
        return normalized;
      },
    );

    downloadedPresets.set(id, full);
    emit();
    return full;
  } catch (error) {
    console.error(`[AnimationCatalog] Failed to download preset "${id}":`, error);
    downloadedPresets.set(id, preset);
    emit();
    return preset;
  }
}

// ── External store API ────────────────────────────────────────────────────────

export function getTextAnimationCatalogSnapshot(): AnimationCatalogSnapshot {
  return mergedSnapshot;
}

export function subscribeToTextAnimationCatalog(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const BUILTIN_CINEMATIC_PRESETS: Record<string, RemoteTextAnimationPreset> = {
  "soft-fade-in": {
    id: "soft-fade-in",
    name: "Soft Fade In",
    category: "in",
    phase: "in",
    subCategory: "Basic",
    tags: ["fade", "soft", "opacity"],
    description: "Whole phrase eases from transparent to settled without movement.",
    icon: "Sun",
    minDuration: 0.3,
    maxDuration: 0.8,
    previewLoopDuration: 1.2,
    defaultDuration: 0.45,
    stagger: { unit: "none", overlap: 0, order: "left-to-right" },
    tracks: [
      {
        property: "opacity",
        keyframes: [
          { progress: 0, value: 0, easing: "easeOutCubic" },
          { progress: 1, value: 1 },
        ],
      },
    ],
  },
  "rise-word-in": {
    id: "rise-word-in",
    name: "Rise Word In",
    category: "in",
    phase: "in",
    subCategory: "Motion",
    tags: ["word", "rise", "stagger"],
    description: "Words rise gently and settle one after another.",
    icon: "ArrowUp",
    minDuration: 0.4,
    maxDuration: 0.9,
    previewLoopDuration: 1.4,
    defaultDuration: 0.6,
    stagger: { unit: "word", overlap: 0.6, order: "left-to-right" },
    tracks: [
      {
        property: "opacity",
        keyframes: [
          { progress: 0, value: 0, easing: "easeOutCubic" },
          { progress: 1, value: 1 },
        ],
      },
      {
        property: "translateY",
        keyframes: [
          { progress: 0, value: 24, easing: "easeOutCubic" },
          { progress: 1, value: 0 },
        ],
      },
    ],
  },
  "slide-left-in": {
    id: "slide-left-in",
    name: "Slide Left In",
    category: "in",
    phase: "in",
    subCategory: "Motion",
    tags: ["slide", "left"],
    description: "Phrase enters from left and decelerates into its authored position.",
    icon: "ArrowUp",
    minDuration: 0.3,
    maxDuration: 0.7,
    previewLoopDuration: 1.2,
    defaultDuration: 0.45,
    stagger: { unit: "none", overlap: 0, order: "left-to-right" },
    tracks: [
      {
        property: "opacity",
        keyframes: [
          { progress: 0, value: 0, easing: "easeOutQuad" },
          { progress: 1, value: 1 },
        ],
      },
      {
        property: "translateX",
        keyframes: [
          { progress: 0, value: -64, easing: "easeOutCubic" },
          { progress: 1, value: 0 },
        ],
      },
    ],
  },
  "blur-in": {
    id: "blur-in",
    name: "Blur In",
    category: "in",
    phase: "in",
    subCategory: "Motion",
    tags: ["blur", "word", "stagger"],
    description: "Words arrive out of focus and sharpen smoothly into place.",
    icon: "Sparkles",
    minDuration: 0.35,
    maxDuration: 0.8,
    previewLoopDuration: 1.5,
    defaultDuration: 0.55,
    stagger: { unit: "word", overlap: 0.65, order: "left-to-right" },
    tracks: [
      {
        property: "blur",
        keyframes: [
          { progress: 0, value: 14, easing: "easeOutCubic" },
          { progress: 1, value: 0 },
        ],
      },
      {
        property: "opacity",
        keyframes: [
          { progress: 0, value: 0, easing: "easeOutCubic" },
          { progress: 1, value: 1 },
        ],
      },
      {
        property: "translateY",
        keyframes: [
          { progress: 0, value: 10, easing: "easeOutCubic" },
          { progress: 1, value: 0 },
        ],
      },
    ],
  },
  "spring-pop-in": {
    id: "spring-pop-in",
    name: "Spring Pop In",
    category: "in",
    phase: "in",
    subCategory: "Motion",
    tags: ["pop", "spring", "character"],
    description: "Characters arrive with restrained scale overshoot.",
    icon: "ZoomIn",
    minDuration: 0.35,
    maxDuration: 0.8,
    previewLoopDuration: 1.5,
    defaultDuration: 0.5,
    stagger: { unit: "character", overlap: 0.72, order: "left-to-right" },
    tracks: [
      {
        property: "scale",
        keyframes: [
          { progress: 0, value: 0.72, easing: "easeOutCubic" },
          { progress: 0.72, value: 1.1, easing: "easeInOut" },
          { progress: 1, value: 1 },
        ],
      },
      {
        property: "opacity",
        keyframes: [
          { progress: 0, value: 0, easing: "easeOut" },
          { progress: 0.4, value: 1 },
          { progress: 1, value: 1 },
        ],
      },
    ],
  },
  "soft-fade-out": {
    id: "soft-fade-out",
    name: "Soft Fade Out",
    category: "out",
    phase: "out",
    subCategory: "Basic",
    tags: ["fade", "soft", "opacity"],
    description: "Phrase fades out in place.",
    icon: "Sun",
    minDuration: 0.2,
    maxDuration: 0.6,
    previewLoopDuration: 1.2,
    defaultDuration: 0.35,
    stagger: { unit: "none", overlap: 0, order: "left-to-right" },
    tracks: [
      {
        property: "opacity",
        keyframes: [
          { progress: 0, value: 1, easing: "easeInCubic" },
          { progress: 1, value: 0 },
        ],
      },
    ],
  },
  "blur-out": {
    id: "blur-out",
    name: "Blur Out",
    category: "out",
    phase: "out",
    subCategory: "Motion",
    tags: ["blur", "word", "stagger"],
    description: "Words softly defocus and fade away.",
    icon: "Sparkles",
    minDuration: 0.25,
    maxDuration: 0.7,
    previewLoopDuration: 1.5,
    defaultDuration: 0.45,
    stagger: { unit: "word", overlap: 0.65, order: "left-to-right" },
    tracks: [
      {
        property: "blur",
        keyframes: [
          { progress: 0, value: 0, easing: "easeInCubic" },
          { progress: 1, value: 14 },
        ],
      },
      {
        property: "opacity",
        keyframes: [
          { progress: 0, value: 1, easing: "easeInCubic" },
          { progress: 1, value: 0 },
        ],
      },
    ],
  },
  "drop-line-out": {
    id: "drop-line-out",
    name: "Drop Line Out",
    category: "out",
    phase: "out",
    subCategory: "Motion",
    tags: ["drop", "line", "stagger"],
    description: "Lines leave downward in sequence.",
    icon: "ArrowUp",
    minDuration: 0.3,
    maxDuration: 0.7,
    previewLoopDuration: 1.4,
    defaultDuration: 0.5,
    stagger: { unit: "line", overlap: 0.55, order: "left-to-right" },
    tracks: [
      {
        property: "opacity",
        keyframes: [
          { progress: 0, value: 1, easing: "easeInCubic" },
          { progress: 1, value: 0 },
        ],
      },
      {
        property: "translateY",
        keyframes: [
          { progress: 0, value: 0, easing: "easeInCubic" },
          { progress: 1, value: 28 },
        ],
      },
    ],
  },
  "tracking-breathe": {
    id: "tracking-breathe",
    name: "Tracking Breathe",
    category: "loop",
    phase: "loop",
    subCategory: "Motion",
    tags: ["tracking", "loop", "breathe"],
    description: "Letter spacing gently expands and contracts around neutral.",
    icon: "Waves",
    minDuration: 0.8,
    maxDuration: 2.0,
    previewLoopDuration: 1.6,
    defaultDuration: 1.6,
    stagger: { unit: "none", overlap: 0, order: "left-to-right" },
    tracks: [
      {
        property: "tracking",
        keyframes: [
          { progress: 0, value: 0, easing: "easeInOut" },
          { progress: 0.5, value: 4, easing: "easeInOut" },
          { progress: 1, value: 0 },
        ],
      },
    ],
  },
  "float-word": {
    id: "float-word",
    name: "Float Word",
    category: "loop",
    phase: "loop",
    subCategory: "Motion",
    tags: ["float", "word", "loop", "stagger"],
    description: "Words drift a few pixels vertically with a quiet phase offset.",
    icon: "Waves",
    minDuration: 1.0,
    maxDuration: 2.4,
    previewLoopDuration: 1.8,
    defaultDuration: 1.8,
    stagger: { unit: "word", overlap: 0.75, order: "alternating" },
    tracks: [
      {
        property: "translateY",
        keyframes: [
          { progress: 0, value: 0, easing: "easeInOut" },
          { progress: 0.5, value: -6, easing: "easeInOut" },
          { progress: 1, value: 0 },
        ],
      },
      {
        property: "opacity",
        keyframes: [
          { progress: 0, value: 1, easing: "easeInOut" },
          { progress: 0.5, value: 0.9, easing: "easeInOut" },
          { progress: 1, value: 1 },
        ],
      },
    ],
  },
};

/** Return the built-in shared text animation presets, optionally filtered by phase. */
export function getBuiltinTextAnimationPresets(
  phase?: MotionBehaviorCategory,
): RemoteTextAnimationPreset[] {
  const all = Object.values(BUILTIN_CINEMATIC_PRESETS);
  return phase ? all.filter((preset) => preset.phase === phase) : all;
}

/** Look up a preset by id — checks downloaded cache first, then disk cache, merged snapshot, then built-in cinematic presets. */
export function getTextAnimationPreset(id: string | undefined): RemoteTextAnimationPreset | undefined {
  if (!id) return undefined;
  const inMem = downloadedPresets.get(id);
  if (inMem && inMem.tracks.length > 0) return inMem;

  for (const [key, p] of textAnimationCacheManager.manifests.entries()) {
    if (key.startsWith(`${id}@`) && p.tracks.length > 0) return p;
  }

  return (
    inMem ??
    mergedSnapshot.presets.find((p) => p.id === id) ??
    BUILTIN_CINEMATIC_PRESETS[id]
  );
}

/** Return all loaded presets for a given phase from the in-memory snapshot. */
export function getTextAnimationPresets(phase: MotionBehaviorCategory): RemoteTextAnimationPreset[] {
  return phaseSnapshots[phase].presets;
}

// ── React hooks ───────────────────────────────────────────────────────────────

/**
 * Returns the snapshot for a single phase and triggers a lazy fetch the first
 * time the phase is accessed when enabled is true.
 */
export function useAnimationPhase(
  phase: MotionBehaviorCategory,
  enabled: boolean = true,
): PhaseSnapshot {
  useSyncExternalStore(
    subscribeToTextAnimationCatalog,
    getTextAnimationCatalogSnapshot,
    getTextAnimationCatalogSnapshot,
  );
  useEffect(() => {
    if (!enabled) return;
    void fetchAnimationPhase(phase);
  }, [phase, enabled]);
  return phaseSnapshots[phase];
}

/**
 * Returns the merged catalog snapshot (all fetched phases + downloaded presets).
 * Used by the compositor / motionPresets compiler which needs cross-phase lookup.
 */
export function useTextAnimationCatalog(): AnimationCatalogSnapshot {
  return useSyncExternalStore(
    subscribeToTextAnimationCatalog,
    getTextAnimationCatalogSnapshot,
    getTextAnimationCatalogSnapshot,
  );
}

export function toKeyframeEasing(value: AnimationTrackKeyframe["easing"]): KeyframeEasing {
  if (typeof value !== "string") return "linear";
  const supported: KeyframeEasing[] = [
    "linear",
    "easeIn",
    "easeOut",
    "easeInOut",
    "easeInQuad",
    "easeOutQuad",
    "easeInCubic",
    "easeOutCubic",
    "easeInBack",
    "easeOutBack",
    "easeInOutBack",
    "easeOutBounce",
    "spring",
    "springSnappy",
    "springBouncy",
    "springGentle",
    "speedHero",
    "speedBullet",
    "speedMontage",
  ];
  return supported.includes(value as KeyframeEasing) ? (value as KeyframeEasing) : "linear";
}

// Initialize disk cache on load
textAnimationCacheManager.initialize().catch(() => {});
