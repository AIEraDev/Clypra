# Mobile Store Deployment (Google Play & Apple App Store)

This guide covers one-time store setup, GitHub Actions secrets, and how to ship Android and iOS builds from [`.github/workflows/mobile-release.yml`](../../.github/workflows/mobile-release.yml).

## Shared Identifiers & Versioning

| Field | Value / Source |
| --- | --- |
| Android `applicationId` | `com.clypra.mobile` |
| iOS `PRODUCT_BUNDLE_IDENTIFIER` | `com.clypra.mobile` |
| Version (`versionName` / `MARKETING_VERSION`) | `mobile/VERSION` (or tag `mobile-vX.Y.Z` / workflow input `version`) |
| Build number (`versionCode` / `CURRENT_PROJECT_VERSION`) | `GITHUB_RUN_NUMBER` (monotonic, overridable via `build_number`) |

---

## 1. One-Time Store Setup

### Google Play Console
1. Create the app in Google Play Console with package name **`com.clypra.mobile`**.
2. Upload the **first signed `.aab` manually** (Google Play requires the first bundle to be created in the Console before API uploads work). You can grab the signed `.aab` from the GitHub Release created by this workflow.
3. In Google Cloud Console (linked to Play Console → **Users and permissions**):
   - Create a Service Account and generate a JSON key.
   - Invite the service account email in Play Console with **Release manager** (or **Release to testing tracks** + **Manage testing tracks**) permission on `com.clypra.mobile`.
4. Store the full JSON contents in GitHub Secret `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`.

### Apple App Store Connect
1. Register App ID **`com.clypra.mobile`** in Apple Developer Portal.
2. Create the matching app record in App Store Connect.
3. Generate an **App Store Connect API Key** (Users and Access → Integrations → App Store Connect API → Team Keys, role: **App Manager**).
4. Note the **Key ID**, **Issuer ID**, **Team ID** (Apple Developer Membership page), and download the `.p8` file once.
5. Add all 4 secrets to GitHub (below). Xcode uses automatic signing (`-allowProvisioningUpdates`) with this key — no manual provisioning profiles to rotate.

---

## 2. GitHub Repository Secrets

Add these under **GitHub Repo → Settings → Secrets and variables → Actions**:

| Secret | Platform | Description |
| --- | --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Android | Base64 of `clypra-release.jks` (`base64 -i ~/Keys/clypra-release.jks \| pbcopy`) |
| `ANDROID_KEYSTORE_PASSWORD` | Android | Keystore password |
| `ANDROID_KEY_ALIAS` | Android | Key alias (e.g. `clypra`) |
| `ANDROID_KEY_PASSWORD` | Android | Key password |
| `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` | Android | Raw JSON contents of the Play Console service account key |
| `APP_STORE_CONNECT_API_KEY_ID` | iOS | App Store Connect API Key ID (10-char string) |
| `APP_STORE_CONNECT_ISSUER_ID` | iOS | App Store Connect Issuer ID (UUID) |
| `APP_STORE_CONNECT_API_KEY_P8` | iOS | Full contents of `AuthKey_<ID>.p8` (including `BEGIN`/`END` lines) |
| `APPLE_TEAM_ID` | iOS | 10-character Apple Developer Team ID |
| `CLOUDFLARE_API_TOKEN` | Both (optional) | Cloudflare API token with R2 write permission to auto-sync `mobile-updates/latest.json` |
| `CLOUDFLARE_ACCOUNT_ID` | Both (optional) | Cloudflare Account ID for R2 sync |

### Optional Repository Variables (Settings → Secrets and variables → Actions → Variables)

Once initial Play Store / App Store review completes, set these variables so every `mobile-v*` tag push releases hands-free without editing YAML:

| Variable | Default | Production Value |
| --- | --- | --- |
| `GOOGLE_PLAY_DEFAULT_TRACK` | `internal` | `production` |
| `GOOGLE_PLAY_DEFAULT_STATUS` | `draft` | `completed` |
| `ANDROID_STORE_URL` | *(empty)* | `https://play.google.com/store/apps/details?id=com.clypra.mobile` |
| `IOS_STORE_URL` | *(empty)* | `https://apps.apple.com/app/id<APP_ID>` |
| `IOS_AUTO_SUBMIT` | `false` | `true` *(runs `mobile/scripts/asc-submit.mjs --submit`)* |

> All upload steps are **independently guarded**: if Play, App Store Connect, or Cloudflare R2 secrets are not configured yet, that step emits a `::notice::` and skips cleanly without failing the rest of the release.

---

## 3. Triggering a Release

### Tag push (recommended for production / beta milestones)
```bash
# Update mobile/VERSION first, merge to master, then:
git tag mobile-v0.1.1
git push origin mobile-v0.1.1
```
Default behavior: builds & signs Android `.apk` + `.aab`, publishes GitHub Release + `mobile-latest.json`, uploads `.aab` to Play `internal` (`draft`), builds iOS `.ipa` via XcodeGen + static Rust FFmpeg (`libclypra_engine_ffi.a`), and uploads to TestFlight.

### Manual `workflow_dispatch`
Go to **Actions → Publish Mobile Release → Run workflow**:
- `version`: optional semver override (defaults to `mobile/VERSION`).
- `build_number`: optional positive integer override (defaults to `GITHUB_RUN_NUMBER`). **Must strictly increase** on every upload to Play Store and TestFlight.
- `android_track`: `internal` | `alpha` | `beta` | `production` | `none`.
- `play_status`:
  - `draft` — required while the app is still in draft state before initial Play review.
  - `completed` — switch to this once Play approves the app for live rollouts.
- `ios_destination`: `testflight` | `none`.

---

## 4. Android Distribution Flavors (`web` vs `play`)
- **`web` flavor (`assembleWebRelease` → `clypra-android-<ver>.apk`):** Includes `REQUEST_INSTALL_PACKAGES` via `app/src/web/AndroidManifest.xml` and sets `BuildConfig.SELF_UPDATE_ENABLED = true` so direct web APK installs can self-update from `mobile-latest.json`.
- **`play` flavor (`bundlePlayRelease` → `clypra-android-<ver>.aab`):** Omits `REQUEST_INSTALL_PACKAGES` and sets `BuildConfig.SELF_UPDATE_ENABLED = false` for Google Play policy compliance (updates come from Play Store).
- To light up the Worker endpoint `GET /api/v1/app-updates/mobile/latest` (reads `mobile-updates/latest.json` from R2), upload the generated `mobile-latest.json` after each release:
  ```bash
  wrangler r2 object put clypra-assets/mobile-updates/latest.json --remote \
    --file mobile-latest.json --content-type application/json
  ```

## 5. iOS Static Linking Notes
- App Store Connect rejects bare embedded `.dylib` files inside `Frameworks/`.
- Release archives link `libclypra_engine_ffi.a` statically (see [`mobile/ios-prototype/project.yml`](../ios-prototype/project.yml)) alongside the static FFmpeg libs built by `mobile/scripts/build-ios.sh release iphoneos`.
- `ITSAppUsesNonExemptEncryption` is set to `false` in `project.yml` so TestFlight builds clear export compliance automatically.
- Local XcodeGen test: install with `brew install xcodegen` and run `xcodegen generate` inside `mobile/ios-prototype/` after running `bash mobile/scripts/build-ios.sh release iphoneos`.
