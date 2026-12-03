#!/usr/bin/env node
/**
 * Generates Rust and TypeScript devlog category/level tables from `devlog.categories.json`.
 * Pass `--check` in CI to verify generated files are up to date.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "../..");
const specPath = path.join(rootDir, "devlog.categories.json");
const rustOutPath = path.join(rootDir, "src-tauri/src/diagnostics/dev_log_categories.rs");
const tsOutPath = path.join(rootDir, "src/lib/devLogCategories.ts");

const spec = JSON.parse(fs.readFileSync(specPath, "utf8"));
const checkOnly = process.argv.includes("--check");

// Validate append-only sequential IDs
const levelMap = new Map(spec.levels.map((l) => [l.name, l.id]));
spec.categories.forEach((cat, idx) => {
  if (cat.id !== idx) {
    throw new Error(`Category '${cat.name}' has id=${cat.id}, expected ${idx} (IDs must be append-only sequential).`);
  }
  if (!levelMap.has(cat.defaultLevel)) {
    throw new Error(`Category '${cat.name}' has unknown defaultLevel '${cat.defaultLevel}'.`);
  }
});

const rustLines = [
  "// AUTO-GENERATED from devlog.categories.json — DO NOT EDIT.",
  "// Run `node scripts/devlog/generate-categories.mjs` to regenerate.",
  "",
  `pub const DEVLOG_SCHEMA_VERSION: u32 = ${spec.schemaVersion};`,
  `pub const NUM_CATEGORIES: usize = ${spec.categories.length};`,
  "",
  "#[repr(u8)]",
  "#[derive(Copy, Clone, Debug, Eq, PartialEq, Ord, PartialOrd)]",
  "pub enum DevLogLevel {",
  ...spec.levels.map(
    (l) => `    ${l.name.charAt(0).toUpperCase() + l.name.slice(1)} = ${l.id},`,
  ),
  "}",
  "",
  "impl DevLogLevel {",
  "    pub const fn as_str(self) -> &'static str {",
  "        match self {",
  ...spec.levels.map(
    (l) => `            Self::${l.name.charAt(0).toUpperCase() + l.name.slice(1)} => "${l.name}",`,
  ),
  "        }",
  "    }",
  "",
  "    pub fn from_u8(v: u8) -> Self {",
  "        match v {",
  ...spec.levels.map(
    (l) => `            ${l.id} => Self::${l.name.charAt(0).toUpperCase() + l.name.slice(1)},`,
  ),
  "            _ => Self::Off,",
  "        }",
  "    }",
  "",
  "    pub fn from_name(name: &str) -> Option<Self> {",
  "        match name.trim().to_ascii_lowercase().as_str() {",
  ...spec.levels.map(
    (l) => `            "${l.name}" => Some(Self::${l.name.charAt(0).toUpperCase() + l.name.slice(1)}),`,
  ),
  "            _ => None,",
  "        }",
  "    }",
  "}",
  "",
  "#[repr(u8)]",
  "#[derive(Copy, Clone, Debug, Eq, PartialEq)]",
  "pub enum DevLogCategory {",
  ...spec.categories.map((c) => `    ${c.rustVariant} = ${c.id},`),
  "}",
  "",
  "impl DevLogCategory {",
  "    pub const fn as_str(self) -> &'static str {",
  "        match self {",
  ...spec.categories.map((c) => `            Self::${c.rustVariant} => "${c.name}",`),
  "        }",
  "    }",
  "",
  "    pub const fn default_level(self) -> DevLogLevel {",
  "        match self {",
  ...spec.categories.map(
    (c) =>
      `            Self::${c.rustVariant} => DevLogLevel::${
        c.defaultLevel.charAt(0).toUpperCase() + c.defaultLevel.slice(1)
      },`,
  ),
  "        }",
  "    }",
  "",
  "    pub fn from_u8(v: u8) -> Option<Self> {",
  "        match v {",
  ...spec.categories.map((c) => `            ${c.id} => Some(Self::${c.rustVariant}),`),
  "            _ => None,",
  "        }",
  "    }",
  "",
  "    pub fn from_name(name: &str) -> Option<Self> {",
  "        match name.trim().to_ascii_lowercase().as_str() {",
  ...spec.categories.map((c) => `            "${c.name}" => Some(Self::${c.rustVariant}),`),
  "            _ => None,",
  "        }",
  "    }",
  "}",
  "",
  "pub const CATEGORY_NAMES: [&str; NUM_CATEGORIES] = [",
  ...spec.categories.map((c) => `    "${c.name}",`),
  "];",
  "",
  "pub const CATEGORY_DEFAULT_LEVELS: [u8; NUM_CATEGORIES] = [",
  ...spec.categories.map((c) => `    ${levelMap.get(c.defaultLevel)},`),
  "];",
  "",
];

const tsLines = [
  "// AUTO-GENERATED from devlog.categories.json — DO NOT EDIT.",
  "// Run `node scripts/devlog/generate-categories.mjs` to regenerate.",
  "",
  `export const DEVLOG_SCHEMA_VERSION = ${spec.schemaVersion} as const;`,
  `export const DEVLOG_NUM_CATEGORIES = ${spec.categories.length} as const;`,
  "",
  "export const DEVLOG_LEVELS = {",
  ...spec.levels.map((l) => `  ${l.name}: ${l.id},`),
  "} as const;",
  "",
  "export type DevLogLevelName = keyof typeof DEVLOG_LEVELS;",
  "export type DevLogLevelId = (typeof DEVLOG_LEVELS)[DevLogLevelName];",
  "",
  "export const DEVLOG_LEVEL_NAMES: readonly DevLogLevelName[] = [",
  ...spec.levels.map((l) => `  "${l.name}",`),
  "] as const;",
  "",
  "export const DEVLOG_CATEGORIES = {",
  ...spec.categories.map((c) => `  ${c.name}: ${c.id},`),
  "} as const;",
  "",
  "export type DevLogCategoryName = keyof typeof DEVLOG_CATEGORIES;",
  "export type DevLogCategoryId = (typeof DEVLOG_CATEGORIES)[DevLogCategoryName];",
  "",
  "export const DEVLOG_CATEGORY_NAMES: readonly DevLogCategoryName[] = [",
  ...spec.categories.map((c) => `  "${c.name}",`),
  "] as const;",
  "",
  "export const DEVLOG_CATEGORY_DEFAULT_LEVELS: readonly DevLogLevelId[] = [",
  ...spec.categories.map((c) => `  ${levelMap.get(c.defaultLevel)},`),
  "] as const;",
  "",
];

const rustContent = rustLines.join("\n");
const tsContent = tsLines.join("\n");

if (checkOnly) {
  const existingRust = fs.existsSync(rustOutPath) ? fs.readFileSync(rustOutPath, "utf8") : "";
  const existingTs = fs.existsSync(tsOutPath) ? fs.readFileSync(tsOutPath, "utf8") : "";
  if (existingRust !== rustContent || existingTs !== tsContent) {
    console.error("devlog generated category files are out of date. Run: node scripts/devlog/generate-categories.mjs");
    process.exit(1);
  }
  console.log("devlog generated category files are up to date.");
} else {
  fs.mkdirSync(path.dirname(rustOutPath), { recursive: true });
  fs.mkdirSync(path.dirname(tsOutPath), { recursive: true });
  fs.writeFileSync(rustOutPath, rustContent, "utf8");
  fs.writeFileSync(tsOutPath, tsContent, "utf8");
  console.log("Generated dev_log_categories.rs and devLogCategories.ts");
}
