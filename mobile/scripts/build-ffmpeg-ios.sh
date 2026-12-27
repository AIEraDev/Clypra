#!/usr/bin/env bash
# Cross-compile static FFmpeg 8.0 for arm64 iOS (iphoneos or iphonesimulator) with VideoToolbox.
# Usage: build-ffmpeg-ios.sh [iphoneos|iphonesimulator]
# Output lives strictly inside mobile/.ffmpeg-cache/ (never touches desktop src-tauri/ffmpeg-static).

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
MOBILE_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
IOS_PLATFORM="${1:-iphoneos}"
MIN_IOS_VERSION="${MIN_IOS_VERSION:-15.0}"
FFMPEG_VERSION="${FFMPEG_VERSION:-8.0}"

case "$IOS_PLATFORM" in
  iphoneos)
    TARGET_DIR="$MOBILE_ROOT/.ffmpeg-cache/ios-arm64"
    VERSION_FLAG="-miphoneos-version-min=$MIN_IOS_VERSION"
    ;;
  iphonesimulator)
    TARGET_DIR="$MOBILE_ROOT/.ffmpeg-cache/ios-sim-arm64"
    VERSION_FLAG="-mios-simulator-version-min=$MIN_IOS_VERSION"
    ;;
  *)
    echo "Unsupported iOS platform '$IOS_PLATFORM' (expected iphoneos or iphonesimulator)" >&2
    exit 1
    ;;
esac

if [ -f "$TARGET_DIR/lib/libavcodec.a" ] && [ -f "$TARGET_DIR/lib/libavformat.a" ]; then
  echo "Static iOS FFmpeg ($IOS_PLATFORM) already cached at: $TARGET_DIR"
  exit 0
fi

IOS_SDK="$(xcrun --sdk "$IOS_PLATFORM" --show-sdk-path)"
IOS_CLANG="$(xcrun --sdk "$IOS_PLATFORM" --find clang)"
IOS_AR="$(xcrun --sdk "$IOS_PLATFORM" --find ar)"
IOS_RANLIB="$(xcrun --sdk "$IOS_PLATFORM" --find ranlib)"
IOS_STRIP="$(xcrun --sdk "$IOS_PLATFORM" --find strip)"

TMP_BUILD_DIR="$(mktemp -d /tmp/ffmpeg-ios-build.XXXXXX)"
cleanup() {
  rm -rf "$TMP_BUILD_DIR"
}
trap cleanup EXIT

FFMPEG_TAR="ffmpeg-${FFMPEG_VERSION}.tar.xz"
FFMPEG_URL="https://ffmpeg.org/releases/${FFMPEG_TAR}"

echo "Downloading ${FFMPEG_URL}..."
curl -fsSL "$FFMPEG_URL" -o "$TMP_BUILD_DIR/$FFMPEG_TAR"

echo "Extracting FFmpeg ${FFMPEG_VERSION}..."
tar -xf "$TMP_BUILD_DIR/$FFMPEG_TAR" -C "$TMP_BUILD_DIR"
cd "$TMP_BUILD_DIR/ffmpeg-${FFMPEG_VERSION}"

ARCH_FLAGS="-arch arm64 -isysroot $IOS_SDK $VERSION_FLAG"

echo "Configuring static FFmpeg for $IOS_PLATFORM arm64 (min iOS $MIN_IOS_VERSION)..."
./configure \
  --prefix="$TARGET_DIR" \
  --enable-cross-compile \
  --target-os=darwin \
  --arch=arm64 \
  --cc="$IOS_CLANG" \
  --cxx="$IOS_CLANG++" \
  --ar="$IOS_AR" \
  --ranlib="$IOS_RANLIB" \
  --strip="$IOS_STRIP" \
  --sysroot="$IOS_SDK" \
  --extra-cflags="$ARCH_FLAGS -DPIC -fPIC" \
  --extra-ldflags="$ARCH_FLAGS" \
  --enable-static \
  --disable-shared \
  --enable-pic \
  --disable-programs \
  --disable-doc \
  --disable-network \
  --disable-autodetect \
  --disable-indevs \
  --disable-outdevs \
  --enable-videotoolbox \
  --enable-audiotoolbox \
  --enable-zlib

CORES="$(sysctl -n hw.ncpu 2>/dev/null || echo 4)"
echo "Compiling static iOS FFmpeg ($IOS_PLATFORM) libraries ($CORES cores)..."
make -j"$CORES"
make install

echo "Static iOS FFmpeg ($IOS_PLATFORM) installed to $TARGET_DIR"
ls -lh "$TARGET_DIR/lib/"*.a
