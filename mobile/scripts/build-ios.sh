#!/usr/bin/env bash
# Build clypra-engine and clypra-engine-ffi for aarch64-apple-ios inside the isolated mobile/ workspace.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
MOBILE_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
PROFILE="${1:-debug}"

bash "$SCRIPT_DIR/build-ffmpeg-ios.sh"

IOS_SDK="$(xcrun --sdk iphoneos --show-sdk-path)"
FFMPEG_IOS="$MOBILE_ROOT/.ffmpeg-cache/ios-arm64"

CARGO_FLAGS=(
  --manifest-path "$MOBILE_ROOT/Cargo.toml"
  -p clypra-engine
  -p clypra-engine-ffi
  --target aarch64-apple-ios
)
if [ "$PROFILE" = "release" ]; then
  CARGO_FLAGS+=(--release)
fi

env \
  FFMPEG_DIR="$FFMPEG_IOS" \
  PKG_CONFIG_PATH="$FFMPEG_IOS/lib/pkgconfig" \
  PKG_CONFIG_ALLOW_CROSS=1 \
  IPHONEOS_DEPLOYMENT_TARGET=15.0 \
  SDKROOT="$IOS_SDK" \
  BINDGEN_EXTRA_CLANG_ARGS_aarch64_apple_ios="--target=arm64-apple-ios15.0 -isysroot $IOS_SDK" \
  cargo build "${CARGO_FLAGS[@]}"
