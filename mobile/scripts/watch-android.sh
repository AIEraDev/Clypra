#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MOBILE_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
APP_SRC="$MOBILE_ROOT/android-app"
APK="$MOBILE_ROOT/target/android-app/ClypraMobile.apk"
ADB="${ANDROID_HOME:-$HOME/Library/Android/sdk}/platform-tools/adb"
PROFILE="${1:-release}"

checksum() {
  find "$APP_SRC" -type f \( -name "*.java" -o -name "*.c" -o -name "AndroidManifest.xml" \) \
    -exec stat -f "%m %N" {} + 2>/dev/null | sort | shasum
}

deploy() {
  echo "==> Change detected, rebuilding ($PROFILE)..."
  if bash "$SCRIPT_DIR/build-android-app.sh" "$PROFILE"; then
    DEV=$("$ADB" devices | awk 'NR>1 && $2=="device" {print $1; exit}')
    if [[ -n "$DEV" ]]; then
      echo "==> Installing & launching on $DEV..."
      "$ADB" -s "$DEV" install -r "$APK"
      "$ADB" -s "$DEV" shell am start -n com.clypra.mobile.app/.HomeActivity
    else
      echo "==> No adb device connected; APK built at $APK"
    fi
  fi
}

echo "Watching $APP_SRC for changes (Ctrl+C to stop)..."
LAST_HASH="$(checksum)"

while true; do
  sleep 1
  CUR_HASH="$(checksum)"
  if [[ "$CUR_HASH" != "$LAST_HASH" ]]; then
    LAST_HASH="$CUR_HASH"
    deploy
  fi
done
