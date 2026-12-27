# Phase 3: Clypra Mobile Design System

Machine-readable tokens live in [`mobile/docs/design-tokens.json`](design-tokens.json). Every screen in the native Android and iOS prototypes must read exclusively from these tokens—**zero hardcoded hex colors, font sizes, or spacing numbers in screens**.

---

## 1. Color System (Dark & Light Themes — Verified Contrast)

- **Origin (VERIFIED IN CODE)**: Extended directly from desktop `src/store/themeRegistry.ts:27-98` and `mobile/android-app/src/com/clypra/mobile/app/ui/Theme.java:18-41`.
- **Two Accessibility Corrections Applied (RESEARCHED — WCAG 2.2 AA)**:
  1. **Dark muted text** raised slightly from `#788991` to `#8b9ca4` so it maintains **≥4.8:1** contrast even on raised cards (`#1a2028`).
  2. **Primary accent button text**: On dark mode (`#5ab8d4` cyan fill), white text fails WCAG AA (~2.2:1), so `accent.onPrimary` uses dark ink `#0b0e12` (**9.3:1 AAA**, matching desktop `themeRegistry.ts:75`). On light mode (`#2a7d99` teal fill), `accent.onPrimary` uses `#ffffff` (**4.8:1 AA**).
- **Track Semantic Colors**: Each track type has a distinct fill + border so users immediately tell Video (`#28477f`), Overlay (`#3b2d6e`), Audio (`#194d42`), Text (`#5c3d1e`), and Captions (`#4b2e4d`) apart without reading text.

---

## 2. Typography, Spacing, Radius & Elevation

- **Typography**: System UI sans (`Roboto` Android / `SF Pro` iOS) for legibility + System Monospace with tabular numerals for timecodes (`00:00 / 00:17`) so numbers never jitter horizontally during playback.
- **Spacing**: Strict 4dp/pt grid (`2, 4, 8, 12, 16, 24, 32`). Minimum touch target **48dp (Android) / 44pt (iOS)**.
- **Corner Radii**: `0dp` on timeline clips (VERIFIED user preference — crisp edge-to-edge filmstrips), `8dp` buttons, `12dp` cards, `20dp` bottom sheets, `999dp` pills.
- **Elevation**: `0dp` flat, `2dp` cards, `6dp` floating overlays, `10dp` dragged clip lift, `12dp` sheets.

---

## 3. Motion & Haptic Tokens

- **Durations**: `100ms` micro press, `160ms` selection/toggle, `240ms` standard transition, `280ms` sheet open/close, `320ms` hero card-to-editor expand.
- **Springs**: `sheet` (stiffness `380`, damping `0.85` — smooth, no excessive bounce), `clipLift` (`500` / `0.78`), `snap` (`600` / `0.90`).
- **Reduced Motion**: Replaces spatial springs with `120ms` opacity fade or instant swap.
- **Haptics** (with a Settings toggle to disable): Light tick on magnetic snap, medium click on split/trim boundary, crisp confirm on drop, warning pulse on delete.

---

## 4. Reusable Component Library & State Matrix

| Component | Default | Pressed | Selected | Disabled | Loading | Error |
|---|---|---|---|---|---|---|
| **Primary Button** (e.g. Export, Start) | `accent.primary` fill + `accent.onPrimary` text | 92% scale / 88% alpha (100ms) | N/A | 40% alpha, non-clickable | Inline spinner + label `"Working…"` | Shake + inline error banner below |
| **Secondary / Ghost Button** | `surface.raised` + `border.default` | `border.soft` + subtle dim | `accent.primary` border | 40% alpha | Spinner | `semantic.danger` border |
| **Icon Tool Button** (48dp hit target) | `text.primary` icon + 11sp label | Circular ripple / highlight | `accent.primary` icon + label | `text.muted` 40% alpha | Skeleton shimmer | `semantic.danger` badge dot |
| **Project Card** (Home list) | `surface.card` + 16:9/9:16 thumb + metadata | 98% scale highlight | `accent.primary` 2dp border | N/A | Shimmer thumb + 2 gray bars | Warning icon `"Missing media"` + repair action |
| **Timeline Clip Pill** | Track semantic fill + filmstrip/waveform, 0dp radius | Lift + 85% alpha on long-press | 2dp white border + 7dp left/right trim handles | N/A | Shimmer tiles while thumbs load | Red striped edge `"Offline asset"` |
| **Bottom Sheet** | `surface.card`, 20dp top corners, 36×4dp grabber | Dragging tracks finger 1:1 | Active tab pill highlighted | N/A | Skeleton rows inside sheet | Inline recovery card (Retry / Open Settings) |
| **Slider / Adjust Control** | Track `border.default`, fill `accent.primary`, 20dp thumb | Thumb enlarges + live value bubble above finger | Active value in `text.primary` | 40% alpha | N/A | Clamped with haptic stop |
| **Toast / Banner** | `surface.floating` + `border.default` | Dismissible via swipe | N/A | N/A | Indeterminate progress bar | `semantic.danger` accent bar + action button |
| **Empty / Permission / Offline Card** | Centered icon + title + plain-language reason + 1 primary CTA | CTA press state | N/A | N/A | Spinner while retrying | Clear error explanation + fallback CTA |
