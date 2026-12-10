# Pixel Dissolve — Dev Validation Kit (Phase 2)

## Launch in Dev Mode
```bash
CLYPRA_DEV=1 pnpm tauri dev
```

## Manual Validation Checklist
1. **Effects Tab**: Open **Effects → Video → Stylize** and confirm **Pixel Dissolve** is the only video effect listed and displays its shader-generated thumbnail.
2. **Apply to Clip**: Add **Pixel Dissolve** onto an Effect track above a video clip.
3. **Sliders & Bounds**: Select the effect clip and test all 3 sliders in **Effect Settings**:
   - `Intensity`: `0..100%`
   - `Speed`: `0..1.2` cycles/s (verify hard-capped at `1.2`)
   - `Block Size`: `8..64` px
4. **Intensity 0 = No Effect**: Set `Intensity` to `0%` and confirm the video frame matches the un-effected original.
5. **Timeline Edits + Undo/Redo**: Trim, split, and move the effect clip, then Undo (`Cmd+Z`) and Redo (`Cmd+Shift+Z`) — confirm no crashes or stale preview frames.
6. **Stacked Video Tracks**: Place **Pixel Dissolve** above two stacked video tracks and confirm it composites cleanly.
7. **60 s Playback**: Play a 60-second timeline with the effect clip active; confirm smooth playback with no freezes or A/V drift.
8. **5 s Export & Frame Match**: Export a 5-second clip and compare exported frames against the preview at `t = 1s`, `2.5s`, `4s`.
9. **Save, Quit, Reopen (Offline)**: Save the project, quit the app, reopen the saved project, and confirm **Pixel Dissolve** and its parameters restore cleanly.
10. **Language Switch**: Switch app language and confirm **Pixel Dissolve** parameter labels localize cleanly.
11. **Image Overlay in Export**: Add an image overlay alongside **Pixel Dissolve** and confirm both render in the exported MP4.
