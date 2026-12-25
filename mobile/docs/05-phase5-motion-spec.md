# Phase 5: Motion Specification

> Plain-language guide: Motion is never decoration—every animation tells your eyes *where something came from* or *that your touch worked*. Every motion below uses tokens from [`design-tokens.json`](design-tokens.json), never blocks your next tap, and has an instant/cross-fade fallback when **Reduce Motion** is enabled.

---

## 1. Non-Negotiable Motion Rules
1. **Interruptible**: Every transition can be interrupted mid-flight by a new tap or gesture (zero input blocking).
2. **Zero continuous decorative loops**: Nothing bounces, pulses, or spins forever while idle (skeleton shimmers stop the moment content loads; recording dot pulses only while actively recording).
3. **Frame budget**: Target **≤16.6 ms/frame** at 60 Hz (**≤8.3 ms/frame** at 120 Hz). Animate only GPU-composited properties (`translation`, `scale`, `alpha`)—never trigger full layout re-measurement per frame during springs.
4. **Reduced Motion**: Honor Android `Settings.Global.ANIMATOR_DURATION_SCALE == 0` and iOS `UIAccessibility.isReduceMotionEnabled` (plus in-app Settings toggle).

---

## 2. Signature Motion Moments

| # | Signature Moment | Purpose | Trigger | Parameters (Normal) | Reduced Motion Fallback |
|---|---|---|---|---|---|
| 1 | **Project Card → Editor Expand** | Shows spatial continuity from thumbnail to preview canvas | Tap recent project card | Shared-bounds / hero scale + fade, `320ms`, `decelerate` (`0.0, 0.0, 0.2, 1.0`) | `120ms` opacity cross-fade |
| 2 | **Clip Pick-Up & Drop** | Confirms clip is detached for moving/stacking and seated cleanly | Long-press `200ms` / Release | Pick-up: scale `1.03`, alpha `0.85`, elevation `10dp`, spring `clipLift` (`stiffness 500, damping 0.78`). Drop: spring `snap` (`600, 0.90`) to track slot + green snap guide fade `160ms` | Instant border highlight + `100ms` fade (no scale/lift) |
| 3 | **Split** | Makes the cut immediately legible on the timeline | Tap `Split` in clip toolbar | Two halves separate by `4dp` gap then settle (`160ms`, `standard`), playhead flashes white `120ms` + medium haptic | Instant split + `100ms` playhead highlight |
| 4 | **Trim Magnifier Loupe** | Gives frame-accurate precision without thumb occlusion | Drag left/right trim handle | Appears `120ms` (`scale 0.85 → 1.0`, `alpha 0 → 1`, `decelerate`) floating `28dp` above handle; tracks finger 1:1 with zero lag; dismisses `100ms` | `100ms` opacity fade in/out (no scale) |
| 5 | **Bottom Sheet Springs** | Feels physical and responsive without hiding preview | Tap tool (`Text`, `Audio`, `Filters`, `Export`) or swipe down | Sheet spring (`stiffness 380, damping 0.85`, ~`280ms`); scrim fades `0 → 1` (`160ms`); swipe-down tracks finger 1:1 | `120ms` opacity fade in/out |
| 6 | **Selection Feedback** | Clearly marks active clip and swaps contextual toolbar | Tap any clip | White 2dp border + 7dp trim handles fade in (`160ms`); toolbar cross-fades + `8dp` vertical slide (`160ms`, `standard`) | `120ms` opacity swap (no slide) |
| 7 | **Undo / Redo Feedback** | Reassures user what changed without reading logs | Tap Undo / Redo | Affected clip flashes `accent.soft` overlay (`180ms` fade out) + compact bottom pill (`"Undid Split"`, `1.6s`) | Compact pill only (`120ms` fade) |
| 8 | **Export Progress & Success** | Calm, trustworthy progress + restrained celebration | Start Export / 100% | Progress arc interpolates smoothly (`linear` per tick); at 100%, ring morphs to `semantic.success` checkmark stroke draw (`280ms`, `decelerate`) — no confetti | Numeric percentage + instant static checkmark |
| 9 | **Skeleton Loading** | Prevents layout jump while library/projects load | `loading` / `slow-load` state | Soft horizontal shimmer sweep (`1200ms` linear, stops immediately when data arrives) | Static subtle `surface.raised` blocks (zero animation) |

---

## 3. Frame-Time Measurement Plan (Verified in Phase 7)
- Both Android (Compose `Choreographer.FrameCallback` / `FrameMetrics`) and iOS (`CADisplayLink`) include a toggleable **Frame-Time HUD** inside the Hidden Debug Menu that records `p50`, `p95`, and `p99` frame times (ms) and dropped-frame percentage across:
  1. Home project list scroll (20+ cards)
  2. Multi-track timeline horizontal scrub + pinch-zoom
  3. Every one of the 9 signature animations above
- Measurements will be captured on both a recent device (Galaxy S21/S22 `SM_G9910`) and an emulator/throttled low-end profile and recorded in Phase 7.
