#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MOBILE_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd "$MOBILE_ROOT/.." && pwd)"
APP_DIR="$MOBILE_ROOT/android-app"
OUT_DIR="$MOBILE_ROOT/target/android-app"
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

echo "==> Building Rust clypra-engine-ffi ($PROFILE)..."
CARGO_NET_OFFLINE=true bash "$SCRIPT_DIR/build-android.sh" "$PROFILE"

RUST_SO="$MOBILE_ROOT/target/aarch64-linux-android/$PROFILE/libclypra_engine_ffi.so"
rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR/classes" "$OUT_DIR/dex" "$OUT_DIR/apk/lib/arm64-v8a" "$OUT_DIR/assets"

cp "$RUST_SO" "$OUT_DIR/apk/lib/arm64-v8a/libclypra_engine_ffi.so"
if [[ -d "$APP_DIR/assets" ]]; then
  cp -R "$APP_DIR/assets/." "$OUT_DIR/assets/"
fi
FIXTURE_SRC="$REPO_ROOT/tests/fixtures/test-effect-fixture.mov"
if [[ -f "$FIXTURE_SRC" ]]; then
  cp "$FIXTURE_SRC" "$OUT_DIR/assets/test-effect-fixture.mov"
fi

echo "==> Compiling JNI bridge..."
"$CC" -shared -fPIC -O2 \
  -I"$MOBILE_ROOT/crates/clypra-engine-ffi/include" \
  "$APP_DIR/jni/clypra_android_jni.c" \
  -L"$OUT_DIR/apk/lib/arm64-v8a" -lclypra_engine_ffi \
  -landroid -llog \
  -o "$OUT_DIR/apk/lib/arm64-v8a/libclypra_android_jni.so"

echo "==> Compiling Java sources..."
javac --release 11 -g:none \
  -classpath "$PLATFORM_JAR" \
  -d "$OUT_DIR/classes" \
  "$APP_DIR/src/com/clypra/mobile/app/ui/Theme.java" \
  "$APP_DIR/src/com/clypra/mobile/app/ui/ThumbnailCache.java" \
  "$APP_DIR/src/com/clypra/mobile/app/ui/UiComponents.java" \
  "$APP_DIR/src/com/clypra/mobile/app/ui/RulerView.java" \
  "$APP_DIR/src/com/clypra/mobile/app/ui/FilmstripView.java" \
  "$APP_DIR/src/com/clypra/mobile/app/ui/TimelineClip.java" \
  "$APP_DIR/src/com/clypra/mobile/app/ui/TimelineView.java" \
  "$APP_DIR/src/com/clypra/mobile/app/ClypraEngine.java" \
  "$APP_DIR/src/com/clypra/mobile/app/HomeActivity.java" \
  "$APP_DIR/src/com/clypra/mobile/app/EditorActivity.java"

echo "==> Converting classes to DEX..."
"$BUILD_TOOLS/d8" \
  --lib "$PLATFORM_JAR" \
  --min-api 24 \
  --output "$OUT_DIR/dex" \
  $(find "$OUT_DIR/classes" -name '*.class')

echo "==> Packaging APK with aapt2..."
"$BUILD_TOOLS/aapt2" link \
  -I "$PLATFORM_JAR" \
  --manifest "$APP_DIR/AndroidManifest.xml" \
  -A "$OUT_DIR/assets" \
  -o "$OUT_DIR/unaligned.apk"

cp "$OUT_DIR/dex/classes.dex" "$OUT_DIR/apk/classes.dex"
(cd "$OUT_DIR/apk" && zip -q -r "$OUT_DIR/unaligned.apk" classes.dex lib)

"$BUILD_TOOLS/zipalign" -f -p 4 "$OUT_DIR/unaligned.apk" "$OUT_DIR/aligned.apk"

KEYSTORE="$MOBILE_ROOT/android-app/debug.keystore"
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

FINAL_APK="$OUT_DIR/ClypraMobile.apk"
"$BUILD_TOOLS/apksigner" sign \
  --ks "$KEYSTORE" \
  --ks-pass pass:android \
  --key-pass pass:android \
  --out "$FINAL_APK" \
  "$OUT_DIR/aligned.apk"

echo "==> Built APK: $FINAL_APK"
