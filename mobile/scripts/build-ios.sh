#!/usr/bin/env bash
# Build clypra-engine and clypra-engine-ffi for iOS device or simulator inside mobile/.
# Usage: build-ios.sh [debug|release] [iphoneos|iphonesimulator]

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
MOBILE_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
PROFILE="${1:-debug}"
IOS_PLATFORM="${2:-iphoneos}"

bash "$SCRIPT_DIR/build-ffmpeg-ios.sh" "$IOS_PLATFORM"

IOS_SDK="$(xcrun --sdk "$IOS_PLATFORM" --show-sdk-path)"
case "$IOS_PLATFORM" in
  iphoneos)
    RUST_TARGET="aarch64-apple-ios"
    FFMPEG_IOS="$MOBILE_ROOT/.ffmpeg-cache/ios-arm64"
    CLANG_ARGS="--target=arm64-apple-ios15.0 -isysroot $IOS_SDK"
    BINDGEN_ENV_NAME="BINDGEN_EXTRA_CLANG_ARGS_aarch64_apple_ios"
    ;;
  iphonesimulator)
    RUST_TARGET="aarch64-apple-ios-sim"
    FFMPEG_IOS="$MOBILE_ROOT/.ffmpeg-cache/ios-sim-arm64"
    CLANG_ARGS="--target=arm64-apple-ios15.0-simulator -isysroot $IOS_SDK"
    BINDGEN_ENV_NAME="BINDGEN_EXTRA_CLANG_ARGS_aarch64_apple_ios_sim"
    ;;
  *)
    echo "Unsupported iOS platform '$IOS_PLATFORM'" >&2
    exit 1
    ;;
esac

CARGO_FLAGS=(
  --manifest-path "$MOBILE_ROOT/Cargo.toml"
  -p clypra-engine
  -p clypra-engine-ffi
  --target "$RUST_TARGET"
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
  "$BINDGEN_ENV_NAME=$CLANG_ARGS" \
  cargo build "${CARGO_FLAGS[@]}"
