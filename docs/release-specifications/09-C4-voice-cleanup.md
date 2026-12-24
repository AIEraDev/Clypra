# Phase 3 / C4 — Voice Cleanup

Status: Proposed — awaiting review  
Date: 2026-12-24  
Branch: `master`  
Commit inspected: `16973fa3`

## 1. User goal and UI placement

Let editors clean spoken dialogue with one-click presets (**Podcast Warmth**, **Broadcast Crisp**, **Noisy Room Rescue**) plus fine controls (noise reduction, 3-band EQ, de-esser) inside the existing **Audio** inspector section (`AudioFXSection.tsx`). Do **not** move voice cleanup into the Audio media-library tab.

## 2. Verified current architecture

**VERIFIED IN CODE:**
- `src/features/polish/voiceCleanup.ts:31-113` defines `VOICE_CLEANUP_PRESETS` and `buildVoiceCleanupFilterGraph()` generating deterministic FFmpeg filter chains (`highpass=f=80`, `afftdn`, `equalizer` de-esser at 6.5 kHz, and 120 Hz / 1.2 kHz / 8 kHz 3-band EQ).
- `src/components/editor/properties/audio/sections/AudioFXSection.tsx:16, 177-196` already renders the 3 one-click presets, mapping `noiseReduction` and `eq.{low,mid,high}` into `AudioFXConfig`.

## 3. Gaps & proposed scope

1. **Localization (Invariant 12):** Replace hardcoded strings in `AudioFXSection.tsx` (`"Voice Clean-Up Presets"`, `"Reset all FX"`, etc.) with canonical i18n keys across all 9 locales.
2. **Active preset & reset feedback:** Visually highlight the active preset when current `AudioFXConfig` matches it, and keep reset cleanly reverting to `DEFAULT_FX` in a single undoable command.
3. **De-esser parity:** `VOICE_CLEANUP_PRESETS` define `deEsser` (`0.3..0.45`), but `AudioFXSection.tsx:189-195` currently drops `deEsser` when applying a preset. Either persist/wire `deEsser` through `AudioFXConfig` + export filter graph, or clearly scope C4's first slice to NR + 3-band EQ without silently dropping preset values.
4. **No audio decode contention:** Voice cleanup must stay lightweight and never re-trigger eager whole-clip `decode_audio_clip` storms during slider drags (debounce/commit cleanly).

## 4. Non-goals

- Real-time ML neural speech isolation (e.g., RNNoise/Demucs) in this slice.
- Moving controls into the Audio media-library tab.

## 5. Verification & measurements

- Unit tests for `AudioFXSection` preset apply, active highlight, reset, and `buildVoiceCleanupFilterGraph()` parity.
- Verify `audio.decode_clip` timings show no contention spike on preset toggle.
- Check `npm run i18n:check` (all 9 locales) and `npx tsc --noEmit`.
