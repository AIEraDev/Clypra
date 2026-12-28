# Free and open-source product promise audit

## Scope and conclusion

This audit reconciles the Clypra product promise across the desktop application, Capacitor mobile source, documentation, application UI, release configuration, API worker, and Studio authoring tool.

The intended product promise is:

- Clypra editing software is free and open source.
- Core editing, project saving, preview, and desktop local export do not require an account, subscription, payment, or sponsor status.
- Clypra does not add an automatic export watermark.
- Sponsorship is voluntary maintenance support and does not unlock product functionality.
- Desktop and mobile share this promise, but they are not currently feature-identical. Capacitor mobile video rendering is not release-verified.

The repository still contains legacy `isPremium` fields in catalog/API schemas for compatibility. They are metadata, not entitlement enforcement; the Studio authoring controls now always publish them as `false`, and end-user premium badges have been removed.

## Feature matrix

| Capability | Desktop/Tauri evidence | Capacitor/mobile evidence | Promise status |
| --- | --- | --- | --- |
| Create and manage projects | React/Zustand project and timeline stores; local project persistence | Shared editor stores and Capacitor project/file integrations | Code paths exist; mobile physical-device behavior remains unverified |
| Import media | Tauri filesystem and native media paths | Capacitor file/media integrations | Code paths exist; target-device verification remains open |
| Multi-track timeline and trimming | Shared timeline/editor implementation | Shared mobile editor implementation | Available in source; no payment gate found |
| Text, effects, transitions, and audio | Shared editor features and local rendering contracts | Shared editor features and mobile UI paths | Available in source; metadata does not gate use |
| Preview/playback | Native desktop preview/compositor path | Web/Capacitor preview paths | Target-specific behavior must be tested on devices |
| Desktop video export | `src/lib/export/videoExport.ts` invokes Rust; `src-tauri/src/commands/export/mod.rs` uses bundled FFmpeg/FFprobe and atomically finalizes output | Not applicable to Capacitor local rendering | Desktop local export has no payment, subscription, account, or watermark entitlement check |
| Mobile video export | N/A | `src/lib/export/videoExport.ts` explicitly rejects Capacitor local video export; `cloudExport.ts` reports cloud rendering unavailable; `ExportDialog.tsx` offers project-file export fallback | Not yet a rendered-video capability; do not advertise mobile video export as verified |
| Export quality/resolution | Desktop export presets and dimensions are implemented in the export dialog and export pipeline | Mobile UI shares preset/project-file paths, but no local renderer is available | Desktop code path is present; mobile rendered-output quality is unresolved |
| Save/reopen/share | Local stores and platform file/share integrations | Capacitor integrations and project-file path | No account requirement for core local editing; device testing remains open |

## Monetization and access-control audit

Static inspection found no Stripe, App Store/Google Play purchase, billing, payment, subscription-entitlement, or paid-export enforcement in the core editor/export path. The account store describes authentication as optional and supports private-library synchronization; it is not required for core editing.

Confirmed changes:

- Removed end-user premium badges from video effects and transitions.
- Removed the Studio checkboxes that described assets as requiring a Pro subscription.
- Studio still sends `isPremium: false` for API compatibility. This field should be retired or renamed in a future schema migration rather than interpreted as a paid entitlement.
- Renamed the built-in `Premium Subtitle` preset to `Subtitle Highlight`.
- Reworded non-product comments such as “premium export modal” and “premium experience.”
- Added a repository check that rejects known legacy commercial-tier wording in product docs and selected UI files.

Watermark finding: no automatic Clypra watermark injection was found in the desktop export command or export pipeline. The remaining `Watermark` references are playback/render-flow control or user-editable layer concepts, not a mandatory export overlay. This should be rechecked when the mobile renderer is implemented.

## External services and release keys

The Clypra API worker is separate infrastructure for public catalogs, optional private-library synchronization, telemetry, uploads/publishing, and administration. Public catalog reads are unauthenticated; private/admin operations use configured authentication.

Release workflows require `VITE_CLYPRA_API_KEY` and set `CLYPRA_REQUIRE_API_KEY=1` for release-time backend/catalog integration. This is a build/deployment service key, not a payment entitlement and not an end-user account requirement. The mobile cloud-render path is explicitly disabled in source.

Optional AI integrations can use third-party provider credentials and may incur those providers' own costs. They are not required for core local editing or desktop export.

## License and redistribution audit

- `clypra/LICENSE`: MIT.
- `clypra-mobile/LICENSE`: MIT.
- `clypra-studio/LICENSE`: MIT; Studio is an administration/authoring tool, not an end-user paid tier.
- `clypra-api/package.json`: `UNLICENSED`; the API repository has no application LICENSE file. Its README now makes that deployment boundary explicit and no longer claims an MIT badge.
- Shared packages: most package manifests and package-level LICENSE files declare MIT, but the monorepo root has no root LICENSE and not every package directory has an accompanying LICENSE file. Consumers must inspect the specific package and its dependencies.
- Third-party notices identify Tauri as Apache-2.0/MIT, wgpu as MIT/Apache-2.0, Whisper as MIT, and bundled media components/assets with their respective notices.
- `THIRD_PARTY_LICENSES.md` identifies the bundled FFmpeg/FFprobe build as GPL-family with `--enable-gpl --enable-nonfree` provenance. That combination, the exact binary source, and all transitive codec/license obligations require a human/legal release review. This audit does not relicense FFmpeg or certify the complete transitive dependency set.

The MIT promise applies to Clypra code covered by those LICENSE files; third-party media, fonts, templates, codecs, and separately deployed services retain their own terms.

## Documentation and UI changes

Updated desktop and mobile:

- README product promise, platform matrix, install guidance, optional-service boundary, and mobile limitation.
- FAQ, contributor guidance, and sponsor guidance.
- Settings About description in all nine locale catalogs using i18n.
- Canvas-pattern API plan to describe non-gated catalog metadata rather than purchases or premium access control.
- Product-promise checker and regression tests.

Updated Studio/API:

- Removed Studio premium publication controls and badge.
- Clarified that API authentication/admin access is infrastructure access, not editor monetization.
- Preserved compatibility fields while making them non-entitlement metadata.

## Verification

Run from each application repository:

```bash
npm run product:promise:check
npm run test:product-promise
npm run i18n:check
npm run docs:check
npm run typecheck
npm run build
```

The product-promise checker and its tests passed after the consistency edits. The remaining verification commands are the repository's required locale, link, TypeScript, and bundle checks; a passing web bundle does not substitute for an iOS/Android device test.

## Unresolved release discrepancies

1. Capacitor mobile local video rendering is unavailable in source and cloud rendering is disabled. The mobile release promise must remain “free and open source” without claiming production-verified rendered-video export until a local renderer or independently justified service is implemented and tested.
2. No iOS or Android production/store workflow was found in the inspected release workflows; current release automation focuses on desktop artifacts. Physical-device, signing, store, and end-to-end mobile validation remain open.
3. Shared package licensing needs a package-by-package SPDX/license-file review, especially where package metadata says MIT but a package-level LICENSE is absent.
4. FFmpeg/FFprobe provenance and GPL/nonfree build obligations need human/legal review before redistribution claims are finalized.
5. Legacy `isPremium` fields remain in API/catalog schemas for compatibility. They are currently forced false by Studio and not enforced by the editor, but should be removed or renamed through a versioned migration.
6. Optional external AI providers may have their own credentials and pricing. Documentation should continue to distinguish those optional integrations from the free local editor.
7. This audit did not perform physical-device testing, packaged-installer testing, app-store submission testing, or a full transitive SPDX scan.

