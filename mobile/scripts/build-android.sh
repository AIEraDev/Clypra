#!/usr/bin/env bash
# Build clypra-engine-ffi + JNI bridge for Android arm64-v8a and stage into jniLibs/.
# Usage: build-android.sh [debug|release]

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
MOBILE_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
PROFILE="${1:-release}"
API_LEVEL="${ANDROID_API_LEVEL:-24}"
RUST_TARGET="aarch64-linux-android"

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

bash "$SCRIPT_DIR/build-ffmpeg-android.sh"
FFMPEG_ANDROID="$MOBILE_ROOT/.ffmpeg-cache/android-arm64"

CARGO_FLAGS=(
  --manifest-path "$MOBILE_ROOT/Cargo.toml"
  -p clypra-engine
  -p clypra-engine-ffi
  --target "$RUST_TARGET"
)
if [ "$PROFILE" = "release" ]; then
  CARGO_FLAGS+=(--release)
fi

echo "==> Building Rust clypra-engine-ffi ($PROFILE, $RUST_TARGET)..."
env \
  FFMPEG_DIR="$FFMPEG_ANDROID" \
  PKG_CONFIG_PATH="$FFMPEG_ANDROID/lib/pkgconfig" \
  PKG_CONFIG_ALLOW_CROSS=1 \
  CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$CC" \
  CARGO_TARGET_AARCH64_LINUX_ANDROID_AR="$AR" \
  CARGO_TARGET_AARCH64_LINUX_ANDROID_RUSTFLAGS="-C link-arg=-Wl,-z,max-page-size=16384" \
  CC_aarch64_linux_android="$CC" \
  CXX_aarch64_linux_android="$CXX" \
  AR_aarch64_linux_android="$AR" \
  BINDGEN_EXTRA_CLANG_ARGS_aarch64_linux_android="--target=aarch64-linux-android${API_LEVEL} --sysroot=$SYSROOT" \
  ANDROID_NDK_HOME="$NDK_DIR" \
  cargo build "${CARGO_FLAGS[@]}"

RUST_SO="$MOBILE_ROOT/target/$RUST_TARGET/$PROFILE/libclypra_engine_ffi.so"
DST_DIR="$MOBILE_ROOT/android-prototype/app/src/main/jniLibs/arm64-v8a"
mkdir -p "$DST_DIR"
cp "$RUST_SO" "$DST_DIR/libclypra_engine_ffi.so"

echo "==> Compiling JNI bridge (libclypra_android_jni.so)..."
"$CC" -shared -fPIC -O2 \
  -Wl,-z,max-page-size=16384 \
  -I"$MOBILE_ROOT/crates/clypra-engine-ffi/include" \
  "$MOBILE_ROOT/android-app/jni/clypra_android_jni.c" \
  -L"$DST_DIR" -lclypra_engine_ffi \
  -landroid -llog \
  -o "$DST_DIR/libclypra_android_jni.so"

cp "$SYSROOT/usr/lib/aarch64-linux-android/libc++_shared.so" "$DST_DIR/libc++_shared.so"

echo "==> Staged Android arm64-v8a native libs into $DST_DIR"
ls -lh "$DST_DIR"
