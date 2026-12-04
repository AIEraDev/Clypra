# Clypra

<div align="center">

![Clypra Showcase Banner](public/clypra.jpg)

**Professional video editing—free and open source forever.**

A hardware-accelerated video editor built on Rust, Tauri v2, and React 19. Sub-10ms frame decoding, GPU-native rendering, and a frame-accurate timeline — all free and open source under MIT.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE) [![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md) [![GitHub issues](https://img.shields.io/github/issues/AIEraDev/clypra)](https://github.com/AIEraDev/clypra/issues) [![GitHub stars](https://img.shields.io/github/stars/AIEraDev/clypra)](https://github.com/AIEraDev/clypra/stargazers) [![GitHub Sponsors](https://img.shields.io/github/sponsors/AIEraDev?label=Sponsors&logo=githubsponsors&color=EA4AAA)](SPONSORS.md)

[Features](#key-features) • [Architecture](#architecture) • [⚡ Performance Telemetry](#-production-performance-telemetry--privacy) • [Installation](#installation) • [Development](#development) • [Contributing](CONTRIBUTING.md)

</div>

---

## Overview

Clypra is a **free, open-source video editor** (MIT License) with professional-grade features. Everything is 100% free and open source—no watermarks, no paywalls, no feature limits, and no subscriptions required. The current desktop release line is `1.8.4`.

### Supported Platforms

- **Desktop**: macOS (Apple Silicon & Intel), Windows 10/11, Linux (x86_64 and ARM64)
- **Mobile**: Capacitor targets are retained in the repository; the published release workflow is focused on desktop installers.

---

## Key Features

- 🎬 **Multi-Track Timeline & Editing** — Frame-accurate trimming, multi-layer track arrangement, and complete undo/redo history.
- ⚡ **Hardware-Accelerated Engine** — Sub-10ms decoding latency powered by native Rust, GPU decoding (VideoToolbox, D3D11VA, VAAPI), and FFmpeg.
- 🎵 **High-Fidelity Audio & Waveforms** — Real-time peak + RMS waveform rendering, frame-accurate AV sync, and clip volume controls.
- 🎨 **Text & Visual Compositing** — Custom text styling, animated overlays, filters, and real-time canvas previews.
- 📦 **Multi-Format Import & Export** — Support for MP4, MOV, WebM, MKV, MP3, WAV, PNG, and high-quality ProRes/H.264 export.
- 🛡️ **Zero-Overhead Performance Telemetry** — Production-only frame timing analysis to optimize driver compatibility and cross-OS rendering with zero PII.

---

## ⚡ Production Performance Telemetry & Privacy

To ensure stutter-free 60 FPS playback and diagnose edge-case GPU driver regressions across diverse hardware configurations, Clypra includes a lightweight, non-blocking telemetry collector:

- **What We Collect**: High-level numerical timings (decode $\mu$s, compose $\mu$s, P95 seek latency, dropped frame counts, OS family, and GPU vendor/model).
- **Strict Privacy (Zero PII)**: Zero video frames, media assets, project titles, file paths, or personal user identities are ever accessed or sent.
- **Adaptive Sampling**: Smooth 60 FPS playback is sampled at 1%, while dropped frames ($>5\%$) and driver fallbacks are captured at 100% to isolate regressions without impacting playback frame pacing.
- **Analysis Hub**: Aggregated performance metrics are analyzed by engineers in the [Clypra Studio Admin Console](https://github.com/AIEraDev/clypra-studio) (`/studio/admin`).

For technical details, see the [Performance Telemetry Specification](docs/performance-telemetry.md).

---

## Architecture

Clypra is built with a native Rust/Tauri v2 core for hardware video operations, coupled with a React 19 frontend.

```
┌────────────────────────────────────────────────────────────┐
│                    Frontend (React/TS)                     │
│  ┌──────────────┐  ┌───────────────┐  ┌─────────────────┐  │
│  │  Timeline UI │  │ Preview Canvas│  │ Filmstrip Cache │  │
│  └──────┬───────┘  └──────┬────────┘  └────────┬────────┘  │
│         └─────────────────┴────────────────────┘           │
│                           │                                │
│                    Tauri IPC Layer                         │
└───────────────────────────┼────────────────────────────────┘
                            │
┌───────────────────────────┼────────────────────────────────┐
│                  Backend (Rust/FFmpeg)                     │
│         ┌─────────────────┴──────────────────┐             │
│         │     Decoder Pool (LRU Cache)       │             │
│         │  (VideoToolbox / D3D11VA / VAAPI)  │             │
│         └─────────────┬────────────────────┬─┘             │
│         ┌─────────────▼────────┐  ┌────────▼──────────┐    │
│         │  Frame Decoder       │  │  Export Pipeline  │    │
│         └──────────────────────┘  └───────────────────┘    │
└────────────────────────────────────────────────────────────┘
```

For performance benchmarks and technical deep-dives, see the
[Clypra Runtime Performance Architecture](docs/clypra-runtime-performance-architecture.md),
[Native Performance Contract](docs/performance-contract.md), the
[Performance Telemetry Specification](docs/performance-telemetry.md), and the
[Program Preview Performance Runbook](docs/program-preview-performance-runbook.md).

---

## Installation

Download pre-built binaries from [Latest Releases](https://github.com/AIEraDev/Clypra/releases/latest). Desktop release artifacts are built independently for each supported target.

- **macOS**: Download the Apple Silicon or Intel `.dmg` for your Mac. Homebrew installs are also available when published through the tap: `brew install AIEraDev/tap/clypra`.
- **Windows**: Download either the x64 `.exe` setup installer or the `.msi` package. The `.exe` is the standard interactive installer for Windows users.
- **Linux x86_64/ARM64**: Download the matching `.deb`, `.AppImage` (`chmod +x` and run), or `.tar.gz` artifact.

---

## Development

### Prerequisites

- Node.js 22 and npm
- Rust stable via [`rustup`](https://rustup.rs/)
- Platform build tools required by Tauri and the native FFmpeg sidecars

### Quick Start

```bash
# Clone repository
git clone https://github.com/AIEraDev/clypra.git
cd clypra

# Install dependencies
npm ci

# Setup environment variables
cp .env.example .env

# Run development mode
npm run tauri dev
```

If the native media sidecars are not already available, prepare them before starting the desktop app:

```bash
npm run setup:sidecars
```

### Repository Structure

- `src/` — React 19 + TypeScript frontend (UI, timeline, canvas renderer, Zustand state).
- `src-tauri/` — Native Rust backend (FFmpeg decoder pool, hardware acceleration, Tauri IPC commands).

### Scripts & Testing

```bash
npm run verify:fast          # Fast typecheck, architecture, and preview checks
npm run verify:changed       # Verification targeted at changed files
npm run docs:check           # Validate local Markdown links
npm run i18n:check           # Validate locale key and placeholder parity
npm run build                # Typecheck and production Vite build
cargo test --manifest-path src-tauri/Cargo.toml
```

The full release quality gate is `npm run verify:gate:full`. Packaged desktop smoke checks are available through `npm run verify:desktop` when a target binary is present.

### Catalogs and animations

The editor consumes versioned catalogs from Clypra API. Text effects, text templates, captions, text animations, and media animations are separate API surfaces; captions use the dedicated `/api/v1/captions` path rather than the text-effect picker.

Author and validate catalog bundles in [`clypra-packages`](https://github.com/AIEraDev/clypra-packages), then use the manifest-driven workflow in [`clypra-studio`](https://github.com/AIEraDev/clypra-studio/blob/main/docs/catalog-workflow.md) to stage, verify, and publish them. Catalog bundles and API credentials stay outside Git.

---

## Contributing & License

- **Contributing**: Contributions are welcome! Read [`CONTRIBUTING.md`](./CONTRIBUTING.md) for guidelines and code standards.
- **License**: Clypra is open source under the [MIT License](./LICENSE). FFmpeg dependencies are licensed under LGPL v2.1+.
- **Sponsorship**: Help sustain Clypra by sponsoring on [GitHub Sponsors](https://github.com/sponsors/AIEraDev) or reading [`SPONSORS.md`](./SPONSORS.md).
