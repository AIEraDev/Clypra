#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MOBILE_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
SRC_DIR="$MOBILE_ROOT/target/android-app/apk/lib/arm64-v8a"
DST_DIR="$MOBILE_ROOT/android-prototype/app/src/main/jniLibs/arm64-v8a"

if [[ ! -f "$SRC_DIR/libclypra_engine_ffi.so" || ! -f "$SRC_DIR/libclypra_android_jni.so" ]]; then
  echo "Native .so libraries not found in $SRC_DIR" >&2
  echo "Run: CARGO_NET_OFFLINE=true bash mobile/scripts/build-android-app.sh release" >&2
  exit 1
fi

mkdir -p "$DST_DIR"
cp "$SRC_DIR/libclypra_engine_ffi.so" "$DST_DIR/"
cp "$SRC_DIR/libclypra_android_jni.so" "$DST_DIR/"
echo "==> Staged arm64-v8a native libs into $DST_DIR"
ls -lh "$DST_DIR"
