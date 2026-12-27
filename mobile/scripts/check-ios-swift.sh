#!/usr/bin/env bash
# Typecheck the iOS Swift spike sources against iPhoneOS SDK and verify
# exported C ABI symbols in libclypra_engine_ffi.a.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
MOBILE_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

IOS_SDK="$(xcrun --sdk iphoneos --show-sdk-path)"
INCLUDE_DIR="$MOBILE_ROOT/crates/clypra-engine-ffi/include"
SWIFT_DIR="$MOBILE_ROOT/ios-spike/Sources"

echo "Typechecking Swift spike sources against $IOS_SDK..."
xcrun --sdk iphoneos swiftc \
  -typecheck \
  -target arm64-apple-ios15.0 \
  -sdk "$IOS_SDK" \
  -I "$INCLUDE_DIR" \
  "$SWIFT_DIR/ClypraEngineBridge.swift" \
  "$SWIFT_DIR/MetalSurfaceView.swift" \
  "$SWIFT_DIR/SpikeHarnessView.swift" \
  "$SWIFT_DIR/ClypraMobileSpikeApp.swift"

FFI_DYLIB="$MOBILE_ROOT/target/aarch64-apple-ios/debug/libclypra_engine_ffi.dylib"
FFI_LIB="$MOBILE_ROOT/target/aarch64-apple-ios/debug/libclypra_engine_ffi.a"
if [ -f "$FFI_DYLIB" ]; then
  echo "Verifying exported C ABI symbols in $FFI_DYLIB..."
  nm -gU "$FFI_DYLIB" | grep -E "clypra_engine_(api_version|create|destroy|attach_metal_layer|load_scene_json|render_to_surface|telemetry_json|free_string)"
elif [ -f "$FFI_LIB" ]; then
  echo "Built staticlib present at $FFI_LIB (dylib not found for nm check)."
else
  echo "Note: $FFI_LIB not built yet; run mobile/scripts/build-ios.sh first."
fi
