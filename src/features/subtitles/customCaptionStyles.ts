export interface CaptionTypographyStyle {
  fontFamily: string;
  fontSize: number;
  fontWeight: string | number;
  uppercase: boolean;
  fillColor: string;
  hasStroke: boolean;
  strokeColor: string;
  strokeWidth: number;
  hasShadow: boolean;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetY: number;
  hasBackground: boolean;
  backgroundColor: string;
  backgroundPadding: number;
  backgroundRadius: number;
  verticalPosition: "bottom" | "center" | "top";
  align: "center" | "left" | "right";
}

export interface CustomCaptionStyle {
  id: string;
  name: string;
  typography: CaptionTypographyStyle;
  updatedAt: string;
}

const CUSTOM_CAPTION_STYLES_FILE = "caption-styles.json";
const styleChanges = new EventTarget();

export function subscribeCustomCaptionStyles(listener: () => void): () => void {
  styleChanges.addEventListener("change", listener);
  return () => styleChanges.removeEventListener("change", listener);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCaptionTypographyStyle(value: unknown): value is CaptionTypographyStyle {
  if (!isRecord(value)) return false;
  return (
    typeof value.fontFamily === "string" &&
    typeof value.fontSize === "number" && Number.isFinite(value.fontSize) &&
    (typeof value.fontWeight === "string" || typeof value.fontWeight === "number") &&
    typeof value.uppercase === "boolean" &&
    typeof value.fillColor === "string" &&
    typeof value.hasStroke === "boolean" &&
    typeof value.strokeColor === "string" &&
    typeof value.strokeWidth === "number" && Number.isFinite(value.strokeWidth) &&
    typeof value.hasShadow === "boolean" &&
    typeof value.shadowColor === "string" &&
    typeof value.shadowBlur === "number" && Number.isFinite(value.shadowBlur) &&
    typeof value.shadowOffsetY === "number" && Number.isFinite(value.shadowOffsetY) &&
    typeof value.hasBackground === "boolean" &&
    typeof value.backgroundColor === "string" &&
    typeof value.backgroundPadding === "number" && Number.isFinite(value.backgroundPadding) &&
    typeof value.backgroundRadius === "number" && Number.isFinite(value.backgroundRadius) &&
    (value.verticalPosition === "bottom" || value.verticalPosition === "center" || value.verticalPosition === "top") &&
    (value.align === "center" || value.align === "left" || value.align === "right")
  );
}

function isCustomCaptionStyle(value: unknown): value is CustomCaptionStyle {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.updatedAt === "string" &&
    isCaptionTypographyStyle(value.typography)
  );
}

export async function loadCustomCaptionStyles(): Promise<CustomCaptionStyle[]> {
  try {
    const raw = await platform.readAppLocalDataFile(CUSTOM_CAPTION_STYLES_FILE);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(isCustomCaptionStyle) : [];
  } catch {
    return [];
  }
}

export async function saveCustomCaptionStyle(
  name: string,
  typography: CaptionTypographyStyle,
): Promise<CustomCaptionStyle[]> {
  const normalizedName = name.trim();
  if (!normalizedName) throw new Error("A caption design name is required.");
  const generatedId =
    globalThis.crypto?.randomUUID?.() ??
    `custom-caption-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const style: CustomCaptionStyle = {
    id: generatedId,
    name: normalizedName,
    typography: { ...typography },
    updatedAt: new Date().toISOString(),
  };
  const next = [style, ...(await loadCustomCaptionStyles())];
  await platform.writeAppLocalDataFile(CUSTOM_CAPTION_STYLES_FILE, JSON.stringify(next));
  styleChanges.dispatchEvent(new Event("change"));
  return next;
}

export async function deleteCustomCaptionStyle(id: string): Promise<CustomCaptionStyle[]> {
  const next = (await loadCustomCaptionStyles()).filter((style) => style.id !== id);
  await platform.writeAppLocalDataFile(CUSTOM_CAPTION_STYLES_FILE, JSON.stringify(next));
  styleChanges.dispatchEvent(new Event("change"));
  return next;
}
import { platform } from "@/core/platform";

