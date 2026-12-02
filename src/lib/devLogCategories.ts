// AUTO-GENERATED from devlog.categories.json — DO NOT EDIT.
// Run `node scripts/devlog/generate-categories.mjs` to regenerate.

export const DEVLOG_SCHEMA_VERSION = 1 as const;
export const DEVLOG_NUM_CATEGORIES = 11 as const;

export const DEVLOG_LEVELS = {
  off: 0,
  error: 1,
  warn: 2,
  info: 3,
  debug: 4,
  trace: 5,
} as const;

export type DevLogLevelName = keyof typeof DEVLOG_LEVELS;
export type DevLogLevelId = (typeof DEVLOG_LEVELS)[DevLogLevelName];

export const DEVLOG_LEVEL_NAMES: readonly DevLogLevelName[] = [
  "off",
  "error",
  "warn",
  "info",
  "debug",
  "trace",
] as const;

export const DEVLOG_CATEGORIES = {
  general: 0,
  preview: 1,
  decode: 2,
  audio: 3,
  timeline: 4,
  text: 5,
  ipc: 6,
  export: 7,
  process: 8,
  console: 9,
  devlog: 10,
} as const;

export type DevLogCategoryName = keyof typeof DEVLOG_CATEGORIES;
export type DevLogCategoryId = (typeof DEVLOG_CATEGORIES)[DevLogCategoryName];

export const DEVLOG_CATEGORY_NAMES: readonly DevLogCategoryName[] = [
  "general",
  "preview",
  "decode",
  "audio",
  "timeline",
  "text",
  "ipc",
  "export",
  "process",
  "console",
  "devlog",
] as const;

export const DEVLOG_CATEGORY_DEFAULT_LEVELS: readonly DevLogLevelId[] = [
  3,
  3,
  3,
  3,
  3,
  3,
  3,
  3,
  3,
  3,
  3,
] as const;
