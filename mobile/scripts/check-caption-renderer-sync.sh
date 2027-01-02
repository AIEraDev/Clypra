#!/usr/bin/env bash
# Verify all 3 copies of caption-highlight-renderer.js stay byte-identical.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SHARED="$ROOT/shared/text-effect-engine/caption-highlight-renderer.js"
ANDROID="$ROOT/android-prototype/app/src/main/assets/text-effect-engine/caption-highlight-renderer.js"
IOS="$ROOT/ios-prototype/Resources/text-effect-engine/caption-highlight-renderer.js"
cmp -s "$SHARED" "$ANDROID" || { echo "DRIFT: Android copy differs from shared!" >&2; exit 1; }
cmp -s "$SHARED" "$IOS" || { echo "DRIFT: iOS copy differs from shared!" >&2; exit 1; }
echo "OK: caption-highlight-renderer.js in sync across shared, Android, and iOS"
