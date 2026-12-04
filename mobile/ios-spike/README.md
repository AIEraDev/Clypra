# iOS Native Engine Spike Harness

Minimal SwiftUI + `CAMetalLayer` harness for verifying `clypra-engine` on a physical iPhone (ADR-0004 Gates A–C) without touching the shipping desktop app or the frozen Capacitor shell.

## Quick Build Verification (CLI)

1. Build iOS static FFmpeg + `libclypra_engine_ffi.a` (`aarch64-apple-ios`):
   ```bash
   bash mobile/scripts/build-ios.sh
   ```
2. Typecheck Swift spike sources and verify exported C ABI symbols:
   ```bash
   bash mobile/scripts/check-ios-swift.sh
   ```

## Running on a Physical iPhone in Xcode

1. Create a new iOS App target in Xcode (SwiftUI App, minimum deployment target iOS 15.0, remove Xcode's template `@main` file).
2. Add the 4 Swift files in `mobile/ios-spike/Sources/` to the target.
3. Add header search path `$(PROJECT_DIR)/../../crates/clypra-engine-ffi/include` (contains `clypra_engine.h` and `module.modulemap`).
4. Link `mobile/target/aarch64-apple-ios/release/libclypra_engine_ffi.a` (or `debug/`) plus system libraries/frameworks:
   - `Metal`, `QuartzCore`, `CoreVideo`, `CoreMedia`, `CoreFoundation`, `VideoToolbox`, `AudioToolbox`, `AVFoundation`, `Security`
   - `libz.tbd`, `libbz2.tbd`, `libiconv.tbd`
