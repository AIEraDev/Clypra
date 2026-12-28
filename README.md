# Clypra

<div align="center">

![Clypra Showcase Banner](public/clypra.jpg)

**Professional video editing—completely free and open source.**

Clypra is a professional video editor for desktop and mobile. The application code is MIT-licensed: no subscriptions, no mandatory payments, no watermarks, no export paywalls, and no account requirement for core editing.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE) [![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md) [![GitHub issues](https://img.shields.io/github/issues/AIEraDev/clypra)](https://github.com/AIEraDev/clypra/issues) [![GitHub Sponsors](https://img.shields.io/github/sponsors/AIEraDev?label=Sponsors&logo=githubsponsors&color=EA4AAA)](SPONSORS.md)

[Features](#key-features) • [Platforms](#platforms) • [Installation](#installation) • [Development](#development) • [Contributing](CONTRIBUTING.md)

</div>

---

## Product promise

Clypra is free software across desktop and mobile. The editor does not implement subscriptions, payment enforcement, export watermarks, paid export restrictions, or payment-based feature gates. You may use Clypra to create and export personal or commercial work, subject to the licenses of Clypra's code and any third-party media, fonts, templates, or codecs you redistribute.

An account is not required for core desktop editing, project saving, preview, or local export. Optional network services—such as public catalogs, software updates, anonymous performance telemetry where enabled, and private-library sync—are separate from the local editing path.

## Platforms

### Desktop

The Tauri desktop application targets macOS, Windows, and Linux. Its local export path uses the native compositor and the bundled FFmpeg/FFprobe runtime. Downloadable desktop artifacts and their exact target coverage are published in [GitHub Releases](https://github.com/AIEraDev/Clypra/releases).

### Mobile

The repository also contains Capacitor targets for iOS and Android. The mobile source is actively developed, but it is not feature-identical to desktop yet: the Capacitor path currently does not have local video rendering, and its cloud-render service is disabled. Mobile can edit projects and export project files; do not treat mobile video rendering as production-verified until a release build and device test demonstrate it.

## Key features

- 🎬 **Multi-track timeline** — Frame-accurate trimming, layered track arrangement, and undo/redo.
- 🎵 **Audio editing** — Waveforms, clip volume controls, and timeline audio.
- 🎨 **Text and compositing** — Text styling, animated overlays, filters, and effects.
- ⚡ **Native preview and export** — Desktop rendering through Rust, the native compositor, and FFmpeg.
- 📦 **Project portability** — Save and reopen local project files; use platform file and sharing integrations where supported.

Feature availability varies by target. See [the audit report](docs/release/free-open-source-audit.md) for the current desktop/mobile matrix.

## Installation

### Desktop

Download the appropriate installer from [GitHub Releases](https://github.com/AIEraDev/Clypra/releases/latest):

- macOS: Apple Silicon or Intel `.dmg`
- Windows: x64 `.exe` or `.msi` when published
- Linux: matching `.deb`, `.AppImage`, or `.tar.gz` when published

Homebrew installation, when the tap is published, is:

```bash
brew install AIEraDev/tap/clypra
```

### Mobile source builds

Mobile builds are currently source builds from the Capacitor project. From a checkout:

```bash
npm ci
npm run build
npx cap sync ios
npx cap sync android
```

Open the generated native project in Xcode or Android Studio and perform the platform's own build and device verification. No iOS or Android production verification is claimed by this repository until those steps have been completed for the release candidate.

## Development

### Prerequisites

- Node.js 22 and npm
- Rust stable via [rustup](https://rustup.rs/)
- Platform build tools required by Tauri, Capacitor, and the native FFmpeg runtime

### Desktop quick start

```bash
git clone https://github.com/AIEraDev/clypra.git
cd clypra
npm ci
cp .env.example .env
npm run setup:sidecars
npm run tauri dev
```

The API key used by release automation is for optional catalog/backend requests. It is not an account credential and is not a payment entitlement. Core desktop editing and local export remain local code paths.

### Testing and verification

```bash
npm run product:promise:check
npm run docs:check
npm run i18n:check
npm run typecheck
npm test
cargo test --manifest-path src-tauri/Cargo.toml
npm run build
```

The release workflow also validates the bundled FFmpeg/FFprobe sidecars. Packaged desktop smoke tests and target-specific release builds must be run on the relevant operating systems; a successful local compile is not evidence of iOS, Android, Windows, or Linux production behavior.

## Contributing and license

- **Contributing:** Read [CONTRIBUTING.md](CONTRIBUTING.md). Contributions must preserve the free, open-source product promise and must not add payment gates to editing or export.
- **License:** Clypra's own application source is under the [MIT License](LICENSE). Third-party components retain their own licenses; see [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
- **Sponsorship:** Sponsorship is voluntary support for maintenance and community work. It never unlocks editing features or export privileges; see [SPONSORS.md](SPONSORS.md).
