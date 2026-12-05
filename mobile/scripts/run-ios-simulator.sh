#!/usr/bin/env bash
# Build, bundle, install, and launch ClypraMobileSpike.app on the macOS iOS Simulator.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
MOBILE_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd "$MOBILE_ROOT/.." && pwd)"

SIM_SDK="$(xcrun --sdk iphonesimulator --show-sdk-path)"
INCLUDE_DIR="$MOBILE_ROOT/crates/clypra-engine-ffi/include"
SWIFT_DIR="$MOBILE_ROOT/ios-spike/Sources"
FFI_LIB="$MOBILE_ROOT/target/aarch64-apple-ios-sim/debug/libclypra_engine_ffi.a"
APP_BUNDLE="$MOBILE_ROOT/target/ios-spike-sim/ClypraMobileSpike.app"
SCREENSHOT_PATH="$MOBILE_ROOT/target/ios-spike-sim/simulator.png"

if [ ! -f "$FFI_LIB" ]; then
  bash "$SCRIPT_DIR/build-ios.sh" debug iphonesimulator
fi

rm -rf "$APP_BUNDLE"
mkdir -p "$APP_BUNDLE"

echo "Compiling ClypraMobileSpike for arm64 iOS Simulator..."
xcrun --sdk iphonesimulator swiftc \
  -target arm64-apple-ios15.0-simulator \
  -sdk "$SIM_SDK" \
  -I "$INCLUDE_DIR" \
  -parse-as-library \
  -o "$APP_BUNDLE/ClypraMobileSpike" \
  "$SWIFT_DIR/ClypraEngineBridge.swift" \
  "$SWIFT_DIR/MetalSurfaceView.swift" \
  "$SWIFT_DIR/SpikeHarnessView.swift" \
  "$SWIFT_DIR/ClypraMobileSpikeApp.swift" \
  "$FFI_LIB" \
  -Xlinker -lz \
  -Xlinker -lbz2 \
  -Xlinker -liconv \
  -framework Metal \
  -framework QuartzCore \
  -framework CoreVideo \
  -framework CoreMedia \
  -framework CoreFoundation \
  -framework VideoToolbox \
  -framework AudioToolbox \
  -framework AVFoundation \
  -framework Security

cp "$MOBILE_ROOT/ios-spike/Info.plist" "$APP_BUNDLE/Info.plist"
printf 'APPL????' > "$APP_BUNDLE/PkgInfo"

if [ -f "$REPO_ROOT/tests/fixtures/test-effect-fixture.mov" ]; then
  cp "$REPO_ROOT/tests/fixtures/test-effect-fixture.mov" "$APP_BUNDLE/test-effect-fixture.mov"
fi

codesign --force --sign - "$APP_BUNDLE"

# Pick any available booted or shutdown iPhone simulator
BOOTED_UDID="$(xcrun simctl list devices booted -j | python3 -c "
import json, sys
data = json.load(sys.stdin)
for runtime, devs in data.get('devices', {}).items():
    for d in devs:
        if d.get('state') == 'Booted':
            print(d['udid'])
            sys.exit(0)
" || true)"

if [ -z "$BOOTED_UDID" ]; then
  TARGET_UDID="$(xcrun simctl list devices available -j | python3 -c "
import json, sys
data = json.load(sys.stdin)
for runtime, devs in data.get('devices', {}).items():
    for d in devs:
        if d.get('isAvailable'):
            print(d['udid'])
            sys.exit(0)
" || true)"
  if [ -z "$TARGET_UDID" ]; then
    TARGET_UDID="$(xcrun simctl create "Clypra-iPhone-16" "com.apple.CoreSimulator.SimDeviceType.iPhone-16" "com.apple.CoreSimulator.SimRuntime.iOS-18-6")"
  fi
  echo "Booting iOS Simulator $TARGET_UDID..."
  xcrun simctl boot "$TARGET_UDID"
  xcrun simctl bootstatus "$TARGET_UDID" -b
else
  TARGET_UDID="$BOOTED_UDID"
fi

open -a Simulator || true

echo "Installing and launching com.clypra.mobile.spike on $TARGET_UDID..."
xcrun simctl terminate "$TARGET_UDID" com.clypra.mobile.spike 2>/dev/null || true
xcrun simctl install "$TARGET_UDID" "$APP_BUNDLE"
xcrun simctl launch "$TARGET_UDID" com.clypra.mobile.spike

sleep 6
xcrun simctl io "$TARGET_UDID" screenshot "$SCREENSHOT_PATH"
echo "Captured Simulator screenshot: $SCREENSHOT_PATH"
xcrun simctl spawn "$TARGET_UDID" log show --last 30s --predicate 'eventMessage CONTAINS "ClypraMobileSpike"' --style compact || true
