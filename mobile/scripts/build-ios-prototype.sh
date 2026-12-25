#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
IOS_PROTO="$SCRIPT_DIR/../ios-prototype"
SDK_PATH="$(xcrun --sdk iphonesimulator --show-sdk-path)"
OUT_DIR="$SCRIPT_DIR/../target/ios-prototype"
mkdir -p "$OUT_DIR"

echo "==> Typechecking & compiling Clypra iOS SwiftUI prototype for iOS Simulator (arm64)..."
xcrun swiftc \
  -sdk "$SDK_PATH" \
  -target arm64-apple-ios17.0-simulator \
  -parse-as-library \
  -o "$OUT_DIR/ClypraMobilePrototype" \
  "$IOS_PROTO/Sources/ThemeTokens.swift" \
  "$IOS_PROTO/Sources/CatalogModels.swift" \
  "$IOS_PROTO/Sources/EngineBridge.swift" \
  "$IOS_PROTO/Sources/PlatformServices.swift" \
  "$IOS_PROTO/Sources/ProjectModels.swift" \
  "$IOS_PROTO/Sources/PrototypeStore.swift" \
  "$IOS_PROTO/Sources/HomeViews.swift" \
  "$IOS_PROTO/Sources/EditorViews.swift" \
  "$IOS_PROTO/Sources/ClypraMobilePrototypeApp.swift"

echo "==> Built iOS Simulator binary: $OUT_DIR/ClypraMobilePrototype"
