# Phase 2 / B5 — Proxy Validation

Status: Proposed — awaiting review  
Date: 2026-12-24  
Branch: `master`  
Commit inspected: `557395f2`

## 1. User goal and UI placement

Ensure proxy editing is reliable: detect missing or corrupt proxies before decode, fall back cleanly to the original source media without black frames or crashes, and reflect accurate proxy status inside Settings (`CacheSettings.tsx`) and timeline clip indicators.

## 2. Verified current architecture

**VERIFIED IN CODE:**
- `src/core/media/proxyPolicy.ts` defines OS-aware proxy profiles (`macos`, `windows`, `linux`), resolutions (`540p`, `720p`), media categories, and `shouldGenerateProxyForAsset`.
- `src/components/settings/CacheSettings.tsx:901,1155-1156` exposes proxy cache controls and guidance.

## 3. Gaps & proposed end-to-end scope

1. Validate proxy file existence, non-zero size, and readability before handing a proxy path to Rust decode/preview.
2. On missing or corrupt proxy, quarantine/clear the stale proxy entry and fall back seamlessly to the original `MediaAsset.path` (never blocking preview or export).
3. Ensure export always uses original full-resolution source media, never proxy files (unless explicitly requested).
4. Localize proxy status and recovery messages across all 9 locales.

## 4. Verification & measurements

- Unit tests for missing/corrupt proxy fallback and quarantine behavior.
- Confirm export never consumes proxy paths when full-resolution source media exists.
- Verify `npm run i18n:check` and `npx tsc --noEmit`.
