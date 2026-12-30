#!/usr/bin/env bash
# Cross-compile static FFmpeg 8.0 for arm64-v8a Android using Android NDK r27+.
# Output lives strictly inside mobile/.ffmpeg-cache/android-arm64 (never touches desktop).

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
MOBILE_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
TARGET_DIR="$MOBILE_ROOT/.ffmpeg-cache/android-arm64"
FFMPEG_VERSION="${FFMPEG_VERSION:-8.0}"
API_LEVEL="${ANDROID_API_LEVEL:-24}"

if [ -f "$TARGET_DIR/lib/libavcodec.a" ] && [ -f "$TARGET_DIR/lib/libavformat.a" ]; then
  echo "Static Android FFmpeg (arm64-v8a) already cached at: $TARGET_DIR"
  exit 0
fi

ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
NDK_DIR="${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-$(ls -d "$ANDROID_HOME/ndk/"* 2>/dev/null | sort -V | tail -n 1 || true)}}"
if [ -z "$NDK_DIR" ] || [ ! -d "$NDK_DIR" ]; then
  echo "ERROR: Android NDK not found under $ANDROID_HOME/ndk (set ANDROID_NDK_HOME)" >&2
  exit 1
fi

HOST_TAG=""
for candidate in linux-x86_64 darwin-arm64 darwin-x86_64; do
  if [ -d "$NDK_DIR/toolchains/llvm/prebuilt/$candidate" ]; then
    HOST_TAG="$candidate"
    break
  fi
done
if [ -z "$HOST_TAG" ]; then
  echo "ERROR: Unsupported NDK host prebuilt directory in $NDK_DIR" >&2
  exit 1
fi

TOOLCHAIN="$NDK_DIR/toolchains/llvm/prebuilt/$HOST_TAG"
SYSROOT="$TOOLCHAIN/sysroot"
CC="$TOOLCHAIN/bin/aarch64-linux-android${API_LEVEL}-clang"
CXX="$TOOLCHAIN/bin/aarch64-linux-android${API_LEVEL}-clang++"
AR="$TOOLCHAIN/bin/llvm-ar"
NM="$TOOLCHAIN/bin/llvm-nm"
RANLIB="$TOOLCHAIN/bin/llvm-ranlib"
STRIP="$TOOLCHAIN/bin/llvm-strip"

TMP_BUILD_DIR="$(mktemp -d /tmp/ffmpeg-android-build.XXXXXX)"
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

echo "Configuring static FFmpeg for Android arm64-v8a (API $API_LEVEL, $HOST_TAG)..."
./configure \
  --prefix="$TARGET_DIR" \
  --enable-cross-compile \
  --target-os=android \
  --arch=aarch64 \
  --cc="$CC" \
  --cxx="$CXX" \
  --ar="$AR" \
  --nm="$NM" \
  --ranlib="$RANLIB" \
  --strip="$STRIP" \
  --sysroot="$SYSROOT" \
  --extra-cflags="-O2 -fPIC -DANDROID" \
  --extra-ldflags="-Wl,-z,max-page-size=16384" \
  --enable-static \
  --disable-shared \
  --enable-pic \
  --disable-programs \
  --disable-doc \
  --disable-network \
  --disable-autodetect \
  --disable-indevs \
  --disable-outdevs \
  --disable-asm \
  --enable-zlib

CORES="$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 4)"
echo "Compiling static Android FFmpeg libraries ($CORES cores)..."
make -j"$CORES"
make install

echo "Static Android FFmpeg installed to $TARGET_DIR"
ls -lh "$TARGET_DIR/lib/"*.a
