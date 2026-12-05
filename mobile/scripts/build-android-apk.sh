#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MOBILE_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd "$MOBILE_ROOT/.." && pwd)"
SPIKE_DIR="$MOBILE_ROOT/android-spike"
OUT_DIR="$MOBILE_ROOT/target/android-spike"
PROFILE="${1:-debug}"

ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
BUILD_TOOLS="$ANDROID_HOME/build-tools/34.0.0"
PLATFORM_JAR="$ANDROID_HOME/platforms/android-34/android.jar"
NDK_DIR="$ANDROID_HOME/ndk/27.0.12077973"
HOST_TAG="darwin-x86_64"
if [[ ! -d "$NDK_DIR/toolchains/llvm/prebuilt/$HOST_TAG" ]]; then
  HOST_TAG="darwin-arm64"
fi
CC="$NDK_DIR/toolchains/llvm/prebuilt/$HOST_TAG/bin/aarch64-linux-android24-clang"

if [[ ! -x "$CC" ]]; then
  echo "ERROR: NDK clang not found at $CC" >&2
  exit 1
fi
if [[ ! -f "$PLATFORM_JAR" ]]; then
  echo "ERROR: Android platform jar not found at $PLATFORM_JAR" >&2
  exit 1
fi

echo "==> Building Rust clypra-engine-ffi ($PROFILE)..."
CARGO_NET_OFFLINE=true bash "$SCRIPT_DIR/build-android.sh" "$PROFILE"

RUST_SO="$MOBILE_ROOT/target/aarch64-linux-android/$PROFILE/libclypra_engine_ffi.so"
if [[ ! -f "$RUST_SO" ]]; then
  echo "ERROR: Missing $RUST_SO" >&2
  exit 1
fi

rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR/classes" "$OUT_DIR/dex" "$OUT_DIR/apk/lib/arm64-v8a" "$OUT_DIR/assets"

cp "$RUST_SO" "$OUT_DIR/apk/lib/arm64-v8a/libclypra_engine_ffi.so"

# Copy sample fixture if available
FIXTURE_SRC="$REPO_ROOT/src-tauri/tests/fixtures/test-effect-fixture.mov"
if [[ -f "$FIXTURE_SRC" ]]; then
  cp "$FIXTURE_SRC" "$OUT_DIR/assets/test-effect-fixture.mov"
fi

echo "==> Compiling JNI bridge..."
"$CC" -shared -fPIC -O2 \
  -I"$MOBILE_ROOT/crates/clypra-engine-ffi/include" \
  "$SPIKE_DIR/jni/clypra_android_jni.c" \
  -L"$OUT_DIR/apk/lib/arm64-v8a" -lclypra_engine_ffi \
  -landroid -llog \
  -o "$OUT_DIR/apk/lib/arm64-v8a/libclypra_android_jni.so"

echo "==> Compiling Java sources..."
javac --release 11 \
  -classpath "$PLATFORM_JAR" \
  -d "$OUT_DIR/classes" \
  "$SPIKE_DIR/src/com/clypra/mobile/spike/MainActivity.java"

echo "==> Converting classes to DEX..."
"$BUILD_TOOLS/d8" \
  --lib "$PLATFORM_JAR" \
  --min-api 24 \
  --output "$OUT_DIR/dex" \
  $(find "$OUT_DIR/classes" -name '*.class')

echo "==> Packaging APK with aapt2..."
"$BUILD_TOOLS/aapt2" link \
  -I "$PLATFORM_JAR" \
  --manifest "$SPIKE_DIR/AndroidManifest.xml" \
  -A "$OUT_DIR/assets" \
  -o "$OUT_DIR/unaligned.apk"

cp "$OUT_DIR/dex/classes.dex" "$OUT_DIR/apk/classes.dex"
(cd "$OUT_DIR/apk" && zip -q -r "$OUT_DIR/unaligned.apk" classes.dex lib)

"$BUILD_TOOLS/zipalign" -f -p 4 "$OUT_DIR/unaligned.apk" "$OUT_DIR/aligned.apk"

KEYSTORE="$OUT_DIR/debug.keystore"
if [[ ! -f "$KEYSTORE" ]]; then
  keytool -genkeypair -v \
    -keystore "$KEYSTORE" \
    -storepass android \
    -alias androiddebugkey \
    -keypass android \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -dname "CN=Android Debug,O=Android,C=US" >/dev/null 2>&1
fi

FINAL_APK="$OUT_DIR/ClypraMobileSpike.apk"
"$BUILD_TOOLS/apksigner" sign \
  --ks "$KEYSTORE" \
  --ks-pass pass:android \
  --key-pass pass:android \
  --out "$FINAL_APK" \
  "$OUT_DIR/aligned.apk"

echo "==> Built APK: $FINAL_APK"

ADB="$ANDROID_HOME/platform-tools/adb"
if [[ -x "$ADB" ]]; then
  DEVICE_COUNT=$("$ADB" devices | awk 'NR>1 && $2=="device" {count++} END {print count+0}')
  if [[ "$DEVICE_COUNT" -gt 0 ]]; then
    echo "==> Installing and launching on connected Android device..."
    "$ADB" install -r "$FINAL_APK"
    "$ADB" shell am start -n com.clypra.mobile.spike/.MainActivity
  else
    echo "==> No Android device connected via adb. Connect your phone with USB debugging enabled and run:"
    echo "    $ADB install -r \"$FINAL_APK\""
    echo "    $ADB shell am start -n com.clypra.mobile.spike/.MainActivity"
  fi
fi
