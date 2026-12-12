# Per-Clip-Kind Context Menu Matrix

**Source of truth:** `src/core/commands/clipCommands.ts` evaluated at runtime by
`src/core/commands/__tests__/clipCommands.perKind.probe.ts` (real registry, real store mocks,
playhead at 5s inside a 2s–12s clip on an unlocked video track).

Every row below is the literal `isVisible(ctx)` / `isEnabled(ctx)` result recorded by the probe
run — no values were hand-written. Verification column is therefore `verified by run` for all rows.

**Note on the `isEnabled` column:** it records `isEnabled(ctx)` only when `isVisible(ctx)` is true
(invisible commands are not evaluated for enabled state, printed as `—`).

| Clip kind | Commands visible | Commands enabled |
|---|---|---|
| `video` | 30 | 29 |
| `audio` | 27 | 26 |
| `image` | 23 | 22 |
| `text` | 20 | 19 |
| `text-template` | 21 | 19 |
| `sticker` | 22 | 21 |
| `filter` | 20 | 19 |
| `video-effect` | 21 | 20 |
| `body-effect` | 21 | 20 |
| `animated-overlay` | 21 | 20 |
| `smart-overlay` | 21 | 19 |
| `compound` | 22 | 10 |

## Clip kind: `video`

| Command ID | Label | isVisible (run) | isEnabled when visible (run) | Verification |
|---|---|---|---|---|
| `clip.rename` | Rename Clip | true | true | verified by run |
| `clip.group` | Group Clips | false | — | verified by run |
| `clip.ungroup` | Ungroup | false | — | verified by run |
| `clip.cut` | Cut | true | true | verified by run |
| `clip.copy` | Copy | true | true | verified by run |
| `clip.paste` | Paste at Playhead | true | false | verified by run |
| `clip.duplicate` | Duplicate | true | true | verified by run |
| `clip.splitAllAtPlayhead` | Split All at Playhead | true | true | verified by run |
| `clip.splitAtPlayhead` | Split at Playhead | true | true | verified by run |
| `clip.trimStartToPlayhead` | Trim Start to Playhead | true | true | verified by run |
| `clip.trimEndToPlayhead` | Trim End to Playhead | true | true | verified by run |
| `clip.rippleDelete` | Ripple Delete | true | true | verified by run |
| `clip.delete` | Delete / Lift (Leave Gap) | true | true | verified by run |
| `clip.detachAudio` | Detach Audio | true | true | verified by run |
| `clip.toggleMute` | Mute / Unmute | true | true | verified by run |
| `clip.resetAudioGain` | Reset Volume to 100% | true | true | verified by run |
| `clip.swap` | Swap Clips | false | — | verified by run |
| `clip.selectAll` | Select All Clips | true | true | verified by run |
| `clip.deselectAll` | Deselect All | true | true | verified by run |
| `clip.relinkMedia` | Relink Media... | true | true | verified by run |
| `clip.bakeSubjectMask` | Bake Subject Mask (Render in Place) | true | true | verified by run |
| `clip.inspectProperties` | Inspect Properties | true | true | verified by run |
| `clip.freezeFrame` | Freeze Frame at Playhead | true | true | verified by run |
| `clip.reverseClip` | Reverse Clip | true | true | verified by run |
| `clip.setSpeedHalf` | Set Speed 0.5× | true | true | verified by run |
| `clip.setSpeedNormal` | Reset Speed (1×) | true | true | verified by run |
| `clip.setSpeed2x` | Set Speed 2× | true | true | verified by run |
| `clip.slipEarlier` | Slip Content Earlier | true | true | verified by run |
| `clip.slipLater` | Slip Content Later | true | true | verified by run |
| `clip.slideLeft` | Slide Clip Earlier | true | true | verified by run |
| `clip.slideRight` | Slide Clip Later | true | true | verified by run |
| `clip.rollEarlier` | Roll Cut Point Earlier | true | true | verified by run |
| `clip.rollLater` | Roll Cut Point Later | true | true | verified by run |

## Clip kind: `audio`

| Command ID | Label | isVisible (run) | isEnabled when visible (run) | Verification |
|---|---|---|---|---|
| `clip.rename` | Rename Clip | true | true | verified by run |
| `clip.group` | Group Clips | false | — | verified by run |
| `clip.ungroup` | Ungroup | false | — | verified by run |
| `clip.cut` | Cut | true | true | verified by run |
| `clip.copy` | Copy | true | true | verified by run |
| `clip.paste` | Paste at Playhead | true | false | verified by run |
| `clip.duplicate` | Duplicate | true | true | verified by run |
| `clip.splitAllAtPlayhead` | Split All at Playhead | true | true | verified by run |
| `clip.splitAtPlayhead` | Split at Playhead | true | true | verified by run |
| `clip.trimStartToPlayhead` | Trim Start to Playhead | true | true | verified by run |
| `clip.trimEndToPlayhead` | Trim End to Playhead | true | true | verified by run |
| `clip.rippleDelete` | Ripple Delete | true | true | verified by run |
| `clip.delete` | Delete / Lift (Leave Gap) | true | true | verified by run |
| `clip.detachAudio` | Detach Audio | false | — | verified by run |
| `clip.toggleMute` | Mute / Unmute | true | true | verified by run |
| `clip.resetAudioGain` | Reset Volume to 100% | true | true | verified by run |
| `clip.swap` | Swap Clips | false | — | verified by run |
| `clip.selectAll` | Select All Clips | true | true | verified by run |
| `clip.deselectAll` | Deselect All | true | true | verified by run |
| `clip.relinkMedia` | Relink Media... | true | true | verified by run |
| `clip.bakeSubjectMask` | Bake Subject Mask (Render in Place) | false | — | verified by run |
| `clip.inspectProperties` | Inspect Properties | true | true | verified by run |
| `clip.freezeFrame` | Freeze Frame at Playhead | false | — | verified by run |
| `clip.reverseClip` | Reverse Clip | true | true | verified by run |
| `clip.setSpeedHalf` | Set Speed 0.5× | true | true | verified by run |
| `clip.setSpeedNormal` | Reset Speed (1×) | true | true | verified by run |
| `clip.setSpeed2x` | Set Speed 2× | true | true | verified by run |
| `clip.slipEarlier` | Slip Content Earlier | true | true | verified by run |
| `clip.slipLater` | Slip Content Later | true | true | verified by run |
| `clip.slideLeft` | Slide Clip Earlier | true | true | verified by run |
| `clip.slideRight` | Slide Clip Later | true | true | verified by run |
| `clip.rollEarlier` | Roll Cut Point Earlier | true | true | verified by run |
| `clip.rollLater` | Roll Cut Point Later | true | true | verified by run |

## Clip kind: `image`

| Command ID | Label | isVisible (run) | isEnabled when visible (run) | Verification |
|---|---|---|---|---|
| `clip.rename` | Rename Clip | true | true | verified by run |
| `clip.group` | Group Clips | false | — | verified by run |
| `clip.ungroup` | Ungroup | false | — | verified by run |
| `clip.cut` | Cut | true | true | verified by run |
| `clip.copy` | Copy | true | true | verified by run |
| `clip.paste` | Paste at Playhead | true | false | verified by run |
| `clip.duplicate` | Duplicate | true | true | verified by run |
| `clip.splitAllAtPlayhead` | Split All at Playhead | true | true | verified by run |
| `clip.splitAtPlayhead` | Split at Playhead | true | true | verified by run |
| `clip.trimStartToPlayhead` | Trim Start to Playhead | true | true | verified by run |
| `clip.trimEndToPlayhead` | Trim End to Playhead | true | true | verified by run |
| `clip.rippleDelete` | Ripple Delete | true | true | verified by run |
| `clip.delete` | Delete / Lift (Leave Gap) | true | true | verified by run |
| `clip.detachAudio` | Detach Audio | false | — | verified by run |
| `clip.toggleMute` | Mute / Unmute | false | — | verified by run |
| `clip.resetAudioGain` | Reset Volume to 100% | false | — | verified by run |
| `clip.swap` | Swap Clips | false | — | verified by run |
| `clip.selectAll` | Select All Clips | true | true | verified by run |
| `clip.deselectAll` | Deselect All | true | true | verified by run |
| `clip.relinkMedia` | Relink Media... | true | true | verified by run |
| `clip.bakeSubjectMask` | Bake Subject Mask (Render in Place) | true | true | verified by run |
| `clip.inspectProperties` | Inspect Properties | true | true | verified by run |
| `clip.freezeFrame` | Freeze Frame at Playhead | true | true | verified by run |
| `clip.reverseClip` | Reverse Clip | false | — | verified by run |
| `clip.setSpeedHalf` | Set Speed 0.5× | false | — | verified by run |
| `clip.setSpeedNormal` | Reset Speed (1×) | false | — | verified by run |
| `clip.setSpeed2x` | Set Speed 2× | false | — | verified by run |
| `clip.slipEarlier` | Slip Content Earlier | true | true | verified by run |
| `clip.slipLater` | Slip Content Later | true | true | verified by run |
| `clip.slideLeft` | Slide Clip Earlier | true | true | verified by run |
| `clip.slideRight` | Slide Clip Later | true | true | verified by run |
| `clip.rollEarlier` | Roll Cut Point Earlier | true | true | verified by run |
| `clip.rollLater` | Roll Cut Point Later | true | true | verified by run |

## Clip kind: `text`

| Command ID | Label | isVisible (run) | isEnabled when visible (run) | Verification |
|---|---|---|---|---|
| `clip.rename` | Rename Clip | true | true | verified by run |
| `clip.group` | Group Clips | false | — | verified by run |
| `clip.ungroup` | Ungroup | false | — | verified by run |
| `clip.cut` | Cut | true | true | verified by run |
| `clip.copy` | Copy | true | true | verified by run |
| `clip.paste` | Paste at Playhead | true | false | verified by run |
| `clip.duplicate` | Duplicate | true | true | verified by run |
| `clip.splitAllAtPlayhead` | Split All at Playhead | true | true | verified by run |
| `clip.splitAtPlayhead` | Split at Playhead | true | true | verified by run |
| `clip.trimStartToPlayhead` | Trim Start to Playhead | true | true | verified by run |
| `clip.trimEndToPlayhead` | Trim End to Playhead | true | true | verified by run |
| `clip.rippleDelete` | Ripple Delete | true | true | verified by run |
| `clip.delete` | Delete / Lift (Leave Gap) | true | true | verified by run |
| `clip.detachAudio` | Detach Audio | false | — | verified by run |
| `clip.toggleMute` | Mute / Unmute | false | — | verified by run |
| `clip.resetAudioGain` | Reset Volume to 100% | false | — | verified by run |
| `clip.swap` | Swap Clips | false | — | verified by run |
| `clip.selectAll` | Select All Clips | true | true | verified by run |
| `clip.deselectAll` | Deselect All | true | true | verified by run |
| `clip.relinkMedia` | Relink Media... | false | — | verified by run |
| `clip.bakeSubjectMask` | Bake Subject Mask (Render in Place) | false | — | verified by run |
| `clip.inspectProperties` | Inspect Properties | true | true | verified by run |
| `clip.freezeFrame` | Freeze Frame at Playhead | false | — | verified by run |
| `clip.reverseClip` | Reverse Clip | false | — | verified by run |
| `clip.setSpeedHalf` | Set Speed 0.5× | false | — | verified by run |
| `clip.setSpeedNormal` | Reset Speed (1×) | false | — | verified by run |
| `clip.setSpeed2x` | Set Speed 2× | false | — | verified by run |
| `clip.slipEarlier` | Slip Content Earlier | true | true | verified by run |
| `clip.slipLater` | Slip Content Later | true | true | verified by run |
| `clip.slideLeft` | Slide Clip Earlier | true | true | verified by run |
| `clip.slideRight` | Slide Clip Later | true | true | verified by run |
| `clip.rollEarlier` | Roll Cut Point Earlier | true | true | verified by run |
| `clip.rollLater` | Roll Cut Point Later | true | true | verified by run |

## Clip kind: `text-template`

| Command ID | Label | isVisible (run) | isEnabled when visible (run) | Verification |
|---|---|---|---|---|
| `clip.rename` | Rename Clip | true | true | verified by run |
| `clip.group` | Group Clips | false | — | verified by run |
| `clip.ungroup` | Ungroup | false | — | verified by run |
| `clip.cut` | Cut | true | true | verified by run |
| `clip.copy` | Copy | true | true | verified by run |
| `clip.paste` | Paste at Playhead | true | false | verified by run |
| `clip.duplicate` | Duplicate | true | true | verified by run |
| `clip.splitAllAtPlayhead` | Split All at Playhead | true | true | verified by run |
| `clip.splitAtPlayhead` | Split at Playhead | true | true | verified by run |
| `clip.trimStartToPlayhead` | Trim Start to Playhead | true | true | verified by run |
| `clip.trimEndToPlayhead` | Trim End to Playhead | true | true | verified by run |
| `clip.rippleDelete` | Ripple Delete | true | true | verified by run |
| `clip.delete` | Delete / Lift (Leave Gap) | true | true | verified by run |
| `clip.detachAudio` | Detach Audio | false | — | verified by run |
| `clip.toggleMute` | Mute / Unmute | false | — | verified by run |
| `clip.resetAudioGain` | Reset Volume to 100% | false | — | verified by run |
| `clip.swap` | Swap Clips | false | — | verified by run |
| `clip.selectAll` | Select All Clips | true | true | verified by run |
| `clip.deselectAll` | Deselect All | true | true | verified by run |
| `clip.relinkMedia` | Relink Media... | false | — | verified by run |
| `clip.bakeSubjectMask` | Bake Subject Mask (Render in Place) | true | false | verified by run |
| `clip.inspectProperties` | Inspect Properties | true | true | verified by run |
| `clip.freezeFrame` | Freeze Frame at Playhead | false | — | verified by run |
| `clip.reverseClip` | Reverse Clip | false | — | verified by run |
| `clip.setSpeedHalf` | Set Speed 0.5× | false | — | verified by run |
| `clip.setSpeedNormal` | Reset Speed (1×) | false | — | verified by run |
| `clip.setSpeed2x` | Set Speed 2× | false | — | verified by run |
| `clip.slipEarlier` | Slip Content Earlier | true | true | verified by run |
| `clip.slipLater` | Slip Content Later | true | true | verified by run |
| `clip.slideLeft` | Slide Clip Earlier | true | true | verified by run |
| `clip.slideRight` | Slide Clip Later | true | true | verified by run |
| `clip.rollEarlier` | Roll Cut Point Earlier | true | true | verified by run |
| `clip.rollLater` | Roll Cut Point Later | true | true | verified by run |

## Clip kind: `sticker`

| Command ID | Label | isVisible (run) | isEnabled when visible (run) | Verification |
|---|---|---|---|---|
| `clip.rename` | Rename Clip | true | true | verified by run |
| `clip.group` | Group Clips | false | — | verified by run |
| `clip.ungroup` | Ungroup | false | — | verified by run |
| `clip.cut` | Cut | true | true | verified by run |
| `clip.copy` | Copy | true | true | verified by run |
| `clip.paste` | Paste at Playhead | true | false | verified by run |
| `clip.duplicate` | Duplicate | true | true | verified by run |
| `clip.splitAllAtPlayhead` | Split All at Playhead | true | true | verified by run |
| `clip.splitAtPlayhead` | Split at Playhead | true | true | verified by run |
| `clip.trimStartToPlayhead` | Trim Start to Playhead | true | true | verified by run |
| `clip.trimEndToPlayhead` | Trim End to Playhead | true | true | verified by run |
| `clip.rippleDelete` | Ripple Delete | true | true | verified by run |
| `clip.delete` | Delete / Lift (Leave Gap) | true | true | verified by run |
| `clip.detachAudio` | Detach Audio | false | — | verified by run |
| `clip.toggleMute` | Mute / Unmute | false | — | verified by run |
| `clip.resetAudioGain` | Reset Volume to 100% | false | — | verified by run |
| `clip.swap` | Swap Clips | false | — | verified by run |
| `clip.selectAll` | Select All Clips | true | true | verified by run |
| `clip.deselectAll` | Deselect All | true | true | verified by run |
| `clip.relinkMedia` | Relink Media... | true | true | verified by run |
| `clip.bakeSubjectMask` | Bake Subject Mask (Render in Place) | true | true | verified by run |
| `clip.inspectProperties` | Inspect Properties | true | true | verified by run |
| `clip.freezeFrame` | Freeze Frame at Playhead | false | — | verified by run |
| `clip.reverseClip` | Reverse Clip | false | — | verified by run |
| `clip.setSpeedHalf` | Set Speed 0.5× | false | — | verified by run |
| `clip.setSpeedNormal` | Reset Speed (1×) | false | — | verified by run |
| `clip.setSpeed2x` | Set Speed 2× | false | — | verified by run |
| `clip.slipEarlier` | Slip Content Earlier | true | true | verified by run |
| `clip.slipLater` | Slip Content Later | true | true | verified by run |
| `clip.slideLeft` | Slide Clip Earlier | true | true | verified by run |
| `clip.slideRight` | Slide Clip Later | true | true | verified by run |
| `clip.rollEarlier` | Roll Cut Point Earlier | true | true | verified by run |
| `clip.rollLater` | Roll Cut Point Later | true | true | verified by run |

## Clip kind: `filter`

| Command ID | Label | isVisible (run) | isEnabled when visible (run) | Verification |
|---|---|---|---|---|
| `clip.rename` | Rename Clip | true | true | verified by run |
| `clip.group` | Group Clips | false | — | verified by run |
| `clip.ungroup` | Ungroup | false | — | verified by run |
| `clip.cut` | Cut | true | true | verified by run |
| `clip.copy` | Copy | true | true | verified by run |
| `clip.paste` | Paste at Playhead | true | false | verified by run |
| `clip.duplicate` | Duplicate | true | true | verified by run |
| `clip.splitAllAtPlayhead` | Split All at Playhead | true | true | verified by run |
| `clip.splitAtPlayhead` | Split at Playhead | true | true | verified by run |
| `clip.trimStartToPlayhead` | Trim Start to Playhead | true | true | verified by run |
| `clip.trimEndToPlayhead` | Trim End to Playhead | true | true | verified by run |
| `clip.rippleDelete` | Ripple Delete | true | true | verified by run |
| `clip.delete` | Delete / Lift (Leave Gap) | true | true | verified by run |
| `clip.detachAudio` | Detach Audio | false | — | verified by run |
| `clip.toggleMute` | Mute / Unmute | false | — | verified by run |
| `clip.resetAudioGain` | Reset Volume to 100% | false | — | verified by run |
| `clip.swap` | Swap Clips | false | — | verified by run |
| `clip.selectAll` | Select All Clips | true | true | verified by run |
| `clip.deselectAll` | Deselect All | true | true | verified by run |
| `clip.relinkMedia` | Relink Media... | false | — | verified by run |
| `clip.bakeSubjectMask` | Bake Subject Mask (Render in Place) | false | — | verified by run |
| `clip.inspectProperties` | Inspect Properties | true | true | verified by run |
| `clip.freezeFrame` | Freeze Frame at Playhead | false | — | verified by run |
| `clip.reverseClip` | Reverse Clip | false | — | verified by run |
| `clip.setSpeedHalf` | Set Speed 0.5× | false | — | verified by run |
| `clip.setSpeedNormal` | Reset Speed (1×) | false | — | verified by run |
| `clip.setSpeed2x` | Set Speed 2× | false | — | verified by run |
| `clip.slipEarlier` | Slip Content Earlier | true | true | verified by run |
| `clip.slipLater` | Slip Content Later | true | true | verified by run |
| `clip.slideLeft` | Slide Clip Earlier | true | true | verified by run |
| `clip.slideRight` | Slide Clip Later | true | true | verified by run |
| `clip.rollEarlier` | Roll Cut Point Earlier | true | true | verified by run |
| `clip.rollLater` | Roll Cut Point Later | true | true | verified by run |

## Clip kind: `video-effect`

| Command ID | Label | isVisible (run) | isEnabled when visible (run) | Verification |
|---|---|---|---|---|
| `clip.rename` | Rename Clip | true | true | verified by run |
| `clip.group` | Group Clips | false | — | verified by run |
| `clip.ungroup` | Ungroup | false | — | verified by run |
| `clip.cut` | Cut | true | true | verified by run |
| `clip.copy` | Copy | true | true | verified by run |
| `clip.paste` | Paste at Playhead | true | false | verified by run |
| `clip.duplicate` | Duplicate | true | true | verified by run |
| `clip.splitAllAtPlayhead` | Split All at Playhead | true | true | verified by run |
| `clip.splitAtPlayhead` | Split at Playhead | true | true | verified by run |
| `clip.trimStartToPlayhead` | Trim Start to Playhead | true | true | verified by run |
| `clip.trimEndToPlayhead` | Trim End to Playhead | true | true | verified by run |
| `clip.rippleDelete` | Ripple Delete | true | true | verified by run |
| `clip.delete` | Delete / Lift (Leave Gap) | true | true | verified by run |
| `clip.detachAudio` | Detach Audio | false | — | verified by run |
| `clip.toggleMute` | Mute / Unmute | false | — | verified by run |
| `clip.resetAudioGain` | Reset Volume to 100% | false | — | verified by run |
| `clip.swap` | Swap Clips | false | — | verified by run |
| `clip.selectAll` | Select All Clips | true | true | verified by run |
| `clip.deselectAll` | Deselect All | true | true | verified by run |
| `clip.relinkMedia` | Relink Media... | false | — | verified by run |
| `clip.bakeSubjectMask` | Bake Subject Mask (Render in Place) | true | true | verified by run |
| `clip.inspectProperties` | Inspect Properties | true | true | verified by run |
| `clip.freezeFrame` | Freeze Frame at Playhead | false | — | verified by run |
| `clip.reverseClip` | Reverse Clip | false | — | verified by run |
| `clip.setSpeedHalf` | Set Speed 0.5× | false | — | verified by run |
| `clip.setSpeedNormal` | Reset Speed (1×) | false | — | verified by run |
| `clip.setSpeed2x` | Set Speed 2× | false | — | verified by run |
| `clip.slipEarlier` | Slip Content Earlier | true | true | verified by run |
| `clip.slipLater` | Slip Content Later | true | true | verified by run |
| `clip.slideLeft` | Slide Clip Earlier | true | true | verified by run |
| `clip.slideRight` | Slide Clip Later | true | true | verified by run |
| `clip.rollEarlier` | Roll Cut Point Earlier | true | true | verified by run |
| `clip.rollLater` | Roll Cut Point Later | true | true | verified by run |

## Clip kind: `body-effect`

| Command ID | Label | isVisible (run) | isEnabled when visible (run) | Verification |
|---|---|---|---|---|
| `clip.rename` | Rename Clip | true | true | verified by run |
| `clip.group` | Group Clips | false | — | verified by run |
| `clip.ungroup` | Ungroup | false | — | verified by run |
| `clip.cut` | Cut | true | true | verified by run |
| `clip.copy` | Copy | true | true | verified by run |
| `clip.paste` | Paste at Playhead | true | false | verified by run |
| `clip.duplicate` | Duplicate | true | true | verified by run |
| `clip.splitAllAtPlayhead` | Split All at Playhead | true | true | verified by run |
| `clip.splitAtPlayhead` | Split at Playhead | true | true | verified by run |
| `clip.trimStartToPlayhead` | Trim Start to Playhead | true | true | verified by run |
| `clip.trimEndToPlayhead` | Trim End to Playhead | true | true | verified by run |
| `clip.rippleDelete` | Ripple Delete | true | true | verified by run |
| `clip.delete` | Delete / Lift (Leave Gap) | true | true | verified by run |
| `clip.detachAudio` | Detach Audio | false | — | verified by run |
| `clip.toggleMute` | Mute / Unmute | false | — | verified by run |
| `clip.resetAudioGain` | Reset Volume to 100% | false | — | verified by run |
| `clip.swap` | Swap Clips | false | — | verified by run |
| `clip.selectAll` | Select All Clips | true | true | verified by run |
| `clip.deselectAll` | Deselect All | true | true | verified by run |
| `clip.relinkMedia` | Relink Media... | false | — | verified by run |
| `clip.bakeSubjectMask` | Bake Subject Mask (Render in Place) | true | true | verified by run |
| `clip.inspectProperties` | Inspect Properties | true | true | verified by run |
| `clip.freezeFrame` | Freeze Frame at Playhead | false | — | verified by run |
| `clip.reverseClip` | Reverse Clip | false | — | verified by run |
| `clip.setSpeedHalf` | Set Speed 0.5× | false | — | verified by run |
| `clip.setSpeedNormal` | Reset Speed (1×) | false | — | verified by run |
| `clip.setSpeed2x` | Set Speed 2× | false | — | verified by run |
| `clip.slipEarlier` | Slip Content Earlier | true | true | verified by run |
| `clip.slipLater` | Slip Content Later | true | true | verified by run |
| `clip.slideLeft` | Slide Clip Earlier | true | true | verified by run |
| `clip.slideRight` | Slide Clip Later | true | true | verified by run |
| `clip.rollEarlier` | Roll Cut Point Earlier | true | true | verified by run |
| `clip.rollLater` | Roll Cut Point Later | true | true | verified by run |

## Clip kind: `animated-overlay`

| Command ID | Label | isVisible (run) | isEnabled when visible (run) | Verification |
|---|---|---|---|---|
| `clip.rename` | Rename Clip | true | true | verified by run |
| `clip.group` | Group Clips | false | — | verified by run |
| `clip.ungroup` | Ungroup | false | — | verified by run |
| `clip.cut` | Cut | true | true | verified by run |
| `clip.copy` | Copy | true | true | verified by run |
| `clip.paste` | Paste at Playhead | true | false | verified by run |
| `clip.duplicate` | Duplicate | true | true | verified by run |
| `clip.splitAllAtPlayhead` | Split All at Playhead | true | true | verified by run |
| `clip.splitAtPlayhead` | Split at Playhead | true | true | verified by run |
| `clip.trimStartToPlayhead` | Trim Start to Playhead | true | true | verified by run |
| `clip.trimEndToPlayhead` | Trim End to Playhead | true | true | verified by run |
| `clip.rippleDelete` | Ripple Delete | true | true | verified by run |
| `clip.delete` | Delete / Lift (Leave Gap) | true | true | verified by run |
| `clip.detachAudio` | Detach Audio | false | — | verified by run |
| `clip.toggleMute` | Mute / Unmute | false | — | verified by run |
| `clip.resetAudioGain` | Reset Volume to 100% | false | — | verified by run |
| `clip.swap` | Swap Clips | false | — | verified by run |
| `clip.selectAll` | Select All Clips | true | true | verified by run |
| `clip.deselectAll` | Deselect All | true | true | verified by run |
| `clip.relinkMedia` | Relink Media... | false | — | verified by run |
| `clip.bakeSubjectMask` | Bake Subject Mask (Render in Place) | true | true | verified by run |
| `clip.inspectProperties` | Inspect Properties | true | true | verified by run |
| `clip.freezeFrame` | Freeze Frame at Playhead | false | — | verified by run |
| `clip.reverseClip` | Reverse Clip | false | — | verified by run |
| `clip.setSpeedHalf` | Set Speed 0.5× | false | — | verified by run |
| `clip.setSpeedNormal` | Reset Speed (1×) | false | — | verified by run |
| `clip.setSpeed2x` | Set Speed 2× | false | — | verified by run |
| `clip.slipEarlier` | Slip Content Earlier | true | true | verified by run |
| `clip.slipLater` | Slip Content Later | true | true | verified by run |
| `clip.slideLeft` | Slide Clip Earlier | true | true | verified by run |
| `clip.slideRight` | Slide Clip Later | true | true | verified by run |
| `clip.rollEarlier` | Roll Cut Point Earlier | true | true | verified by run |
| `clip.rollLater` | Roll Cut Point Later | true | true | verified by run |

## Clip kind: `smart-overlay`

| Command ID | Label | isVisible (run) | isEnabled when visible (run) | Verification |
|---|---|---|---|---|
| `clip.rename` | Rename Clip | true | true | verified by run |
| `clip.group` | Group Clips | false | — | verified by run |
| `clip.ungroup` | Ungroup | false | — | verified by run |
| `clip.cut` | Cut | true | true | verified by run |
| `clip.copy` | Copy | true | true | verified by run |
| `clip.paste` | Paste at Playhead | true | false | verified by run |
| `clip.duplicate` | Duplicate | true | true | verified by run |
| `clip.splitAllAtPlayhead` | Split All at Playhead | true | true | verified by run |
| `clip.splitAtPlayhead` | Split at Playhead | true | true | verified by run |
| `clip.trimStartToPlayhead` | Trim Start to Playhead | true | true | verified by run |
| `clip.trimEndToPlayhead` | Trim End to Playhead | true | true | verified by run |
| `clip.rippleDelete` | Ripple Delete | true | true | verified by run |
| `clip.delete` | Delete / Lift (Leave Gap) | true | true | verified by run |
| `clip.detachAudio` | Detach Audio | false | — | verified by run |
| `clip.toggleMute` | Mute / Unmute | false | — | verified by run |
| `clip.resetAudioGain` | Reset Volume to 100% | false | — | verified by run |
| `clip.swap` | Swap Clips | false | — | verified by run |
| `clip.selectAll` | Select All Clips | true | true | verified by run |
| `clip.deselectAll` | Deselect All | true | true | verified by run |
| `clip.relinkMedia` | Relink Media... | false | — | verified by run |
| `clip.bakeSubjectMask` | Bake Subject Mask (Render in Place) | true | false | verified by run |
| `clip.inspectProperties` | Inspect Properties | true | true | verified by run |
| `clip.freezeFrame` | Freeze Frame at Playhead | false | — | verified by run |
| `clip.reverseClip` | Reverse Clip | false | — | verified by run |
| `clip.setSpeedHalf` | Set Speed 0.5× | false | — | verified by run |
| `clip.setSpeedNormal` | Reset Speed (1×) | false | — | verified by run |
| `clip.setSpeed2x` | Set Speed 2× | false | — | verified by run |
| `clip.slipEarlier` | Slip Content Earlier | true | true | verified by run |
| `clip.slipLater` | Slip Content Later | true | true | verified by run |
| `clip.slideLeft` | Slide Clip Earlier | true | true | verified by run |
| `clip.slideRight` | Slide Clip Later | true | true | verified by run |
| `clip.rollEarlier` | Roll Cut Point Earlier | true | true | verified by run |
| `clip.rollLater` | Roll Cut Point Later | true | true | verified by run |

## Clip kind: `compound`

| Command ID | Label | isVisible (run) | isEnabled when visible (run) | Verification |
|---|---|---|---|---|
| `clip.rename` | Rename Clip | true | true | verified by run |
| `clip.group` | Group Clips | false | — | verified by run |
| `clip.ungroup` | Ungroup | true | true | verified by run |
| `clip.cut` | Cut | true | true | verified by run |
| `clip.copy` | Copy | true | true | verified by run |
| `clip.paste` | Paste at Playhead | true | false | verified by run |
| `clip.duplicate` | Duplicate | true | true | verified by run |
| `clip.splitAllAtPlayhead` | Split All at Playhead | true | false | verified by run |
| `clip.splitAtPlayhead` | Split at Playhead | true | false | verified by run |
| `clip.trimStartToPlayhead` | Trim Start to Playhead | true | false | verified by run |
| `clip.trimEndToPlayhead` | Trim End to Playhead | true | false | verified by run |
| `clip.rippleDelete` | Ripple Delete | true | true | verified by run |
| `clip.delete` | Delete / Lift (Leave Gap) | true | true | verified by run |
| `clip.detachAudio` | Detach Audio | false | — | verified by run |
| `clip.toggleMute` | Mute / Unmute | false | — | verified by run |
| `clip.resetAudioGain` | Reset Volume to 100% | false | — | verified by run |
| `clip.swap` | Swap Clips | false | — | verified by run |
| `clip.selectAll` | Select All Clips | true | true | verified by run |
| `clip.deselectAll` | Deselect All | true | true | verified by run |
| `clip.relinkMedia` | Relink Media... | false | — | verified by run |
| `clip.bakeSubjectMask` | Bake Subject Mask (Render in Place) | true | false | verified by run |
| `clip.inspectProperties` | Inspect Properties | true | true | verified by run |
| `clip.freezeFrame` | Freeze Frame at Playhead | false | — | verified by run |
| `clip.reverseClip` | Reverse Clip | false | — | verified by run |
| `clip.setSpeedHalf` | Set Speed 0.5× | false | — | verified by run |
| `clip.setSpeedNormal` | Reset Speed (1×) | false | — | verified by run |
| `clip.setSpeed2x` | Set Speed 2× | false | — | verified by run |
| `clip.slipEarlier` | Slip Content Earlier | true | false | verified by run |
| `clip.slipLater` | Slip Content Later | true | false | verified by run |
| `clip.slideLeft` | Slide Clip Earlier | true | false | verified by run |
| `clip.slideRight` | Slide Clip Later | true | false | verified by run |
| `clip.rollEarlier` | Roll Cut Point Earlier | true | false | verified by run |
| `clip.rollLater` | Roll Cut Point Later | true | false | verified by run |

## Focus rows resolved by run output

| Clip kind | `clip.bakeSubjectMask` isVisible | `clip.relinkMedia` isVisible | Verification |
|---|---|---|---|
| `video` | true | true | verified by run |
| `audio` | false | true | verified by run |
| `image` | true | true | verified by run |
| `text` | false | false | verified by run |
| `text-template` | true | false | verified by run |
| `sticker` | true | true | verified by run |
| `filter` | false | false | verified by run |
| `video-effect` | true | false | verified by run |
| `body-effect` | true | false | verified by run |
| `animated-overlay` | true | false | verified by run |
| `smart-overlay` | true | false | verified by run |
| `compound` | true | false | verified by run |

Notes:
- `clip.relinkMedia` is positively gated to the file-backed kinds `video`, `audio`, `image`, `sticker`.
- `clip.detachAudio` is positively gated to `video`.
- `clip.toggleMute` / `clip.resetAudioGain` are gated to `video` / `audio` (image clips carry no audio stream).
