#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
IOS_PROTO="$SCRIPT_DIR/../ios-prototype"
SDK_PATH="$(xcrun --sdk iphonesimulator --show-sdk-path)"
OUT_DIR="$SCRIPT_DIR/../target/ios-prototype"
APP_BUNDLE="$OUT_DIR/Clypra.app"
mkdir -p "$OUT_DIR" "$APP_BUNDLE"

echo "==> Typechecking & compiling Clypra iOS SwiftUI app for iOS Simulator (arm64)..."
xcrun swiftc \
  -sdk "$SDK_PATH" \
  -target arm64-apple-ios17.0-simulator \
  -parse-as-library \
  -o "$OUT_DIR/ClypraMobilePrototype" \
  "$IOS_PROTO/Sources/ThemeTokens.swift" \
  "$IOS_PROTO/Sources/ClypraIcons.swift" \
  "$IOS_PROTO/Sources/CatalogModels.swift" \
  "$IOS_PROTO/Sources/EngineBridge.swift" \
  "$IOS_PROTO/Sources/PlatformServices.swift" \
  "$IOS_PROTO/Sources/ProjectModels.swift" \
  "$IOS_PROTO/Sources/ThemeTransition.swift" \
  "$IOS_PROTO/Sources/SplashOverlay.swift" \
  "$IOS_PROTO/Sources/PrototypeStore.swift" \
  "$IOS_PROTO/Sources/SpotlightSearchOverlay.swift" \
  "$IOS_PROTO/Sources/HomeViews.swift" \
  "$IOS_PROTO/Sources/EditorViews.swift" \
  "$IOS_PROTO/Sources/ClypraMobilePrototypeApp.swift"

echo "==> Packaging Clypra.app simulator bundle..."
cp "$OUT_DIR/ClypraMobilePrototype" "$APP_BUNDLE/Clypra"
cp "$IOS_PROTO/Resources/GoogleSansFlex.ttf" "$APP_BUNDLE/GoogleSansFlex.ttf"
cp "$IOS_PROTO/Resources/clypra_mark.png" "$APP_BUNDLE/clypra_mark.png"

if [ -f "$IOS_PROTO/Resources/AppIcon60x60@3x.png" ]; then
  cp "$IOS_PROTO/Resources/AppIcon60x60@3x.png" "$APP_BUNDLE/AppIcon60x60@3x.png"
  cp "$IOS_PROTO/Resources/AppIcon60x60@2x.png" "$APP_BUNDLE/AppIcon60x60@2x.png"
fi

cat > "$APP_BUNDLE/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key>
  <string>Clypra</string>
  <key>CFBundleIdentifier</key>
  <string>com.deenminder.clypra.mobile</string>
  <key>CFBundleName</key>
  <string>Clypra</string>
  <key>CFBundleDisplayName</key>
  <string>Clypra</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>0.3.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>MinimumOSVersion</key>
  <string>17.0</string>
  <key>UIDeviceFamily</key>
  <array>
    <integer>1</integer>
    <integer>2</integer>
  </array>
  <key>UILaunchScreen</key>
  <dict>
    <key>UIColorName</key>
    <string></string>
  </dict>
  <key>UIAppFonts</key>
  <array>
    <string>GoogleSansFlex.ttf</string>
  </array>
  <key>CFBundleIcons</key>
  <dict>
    <key>CFBundlePrimaryIcon</key>
    <dict>
      <key>CFBundleIconFiles</key>
      <array>
        <string>AppIcon60x60</string>
      </array>
    </dict>
  </dict>
</dict>
</plist>
PLIST

echo "==> Built iOS Simulator app bundle: $APP_BUNDLE"
