#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
IOS_PROTO="$SCRIPT_DIR/../ios-prototype"
MOBILE_VERSION="$(tr -d '[:space:]' < "$SCRIPT_DIR/../VERSION" 2>/dev/null || echo "0.1.0")"
MOBILE_VERSION="${MOBILE_VERSION#v}"
SDK_PATH="$(xcrun --sdk iphonesimulator --show-sdk-path)"
OUT_DIR="$SCRIPT_DIR/../target/ios-prototype"
APP_BUNDLE="$OUT_DIR/Clypra.app"
if [ -f "$SCRIPT_DIR/../target/aarch64-apple-ios-sim/release/libclypra_engine_ffi.dylib" ]; then
  FFI_DIR="$SCRIPT_DIR/../target/aarch64-apple-ios-sim/release"
else
  FFI_DIR="$SCRIPT_DIR/../target/aarch64-apple-ios-sim/debug"
fi
FFI_HEADER="$SCRIPT_DIR/../crates/clypra-engine-ffi/include/clypra_engine.h"
mkdir -p "$OUT_DIR" "$APP_BUNDLE" "$APP_BUNDLE/Frameworks"

echo "==> Copying & preparing libclypra_engine_ffi.dylib for iOS Simulator..."
cp -f "$FFI_DIR/libclypra_engine_ffi.dylib" "$APP_BUNDLE/Frameworks/libclypra_engine_ffi.dylib"
install_name_tool -id "@rpath/libclypra_engine_ffi.dylib" "$APP_BUNDLE/Frameworks/libclypra_engine_ffi.dylib"
codesign --force --sign - "$APP_BUNDLE/Frameworks/libclypra_engine_ffi.dylib"

echo "==> Typechecking & compiling Clypra iOS SwiftUI app for iOS Simulator (arm64)..."
SWIFT_FILES=()
while IFS= read -r file; do
  SWIFT_FILES+=("$file")
done < <(find "$IOS_PROTO/Sources" -name "*.swift" | sort)

xcrun swiftc \
  -sdk "$SDK_PATH" \
  -target arm64-apple-ios17.0-simulator \
  -parse-as-library \
  -import-objc-header "$FFI_HEADER" \
  -L"$APP_BUNDLE/Frameworks" \
  -lclypra_engine_ffi \
  -Xlinker -rpath -Xlinker @executable_path/Frameworks \
  -o "$OUT_DIR/ClypraMobilePrototype" \
  "${SWIFT_FILES[@]}"

echo "==> Packaging Clypra.app simulator bundle..."
cp "$OUT_DIR/ClypraMobilePrototype" "$APP_BUNDLE/Clypra"
cp "$IOS_PROTO/Resources/GoogleSansFlex.ttf" "$APP_BUNDLE/GoogleSansFlex.ttf"
cp "$IOS_PROTO/Resources/clypra_mark.png" "$APP_BUNDLE/clypra_mark.png"
if [ -d "$IOS_PROTO/Resources/text-effect-engine" ]; then
  rm -rf "$APP_BUNDLE/text-effect-engine"
  cp -R "$IOS_PROTO/Resources/text-effect-engine" "$APP_BUNDLE/text-effect-engine"
fi
if [ -d "$IOS_PROTO/Resources/caption-presets" ]; then
  rm -rf "$APP_BUNDLE/caption-presets"
  cp -R "$IOS_PROTO/Resources/caption-presets" "$APP_BUNDLE/caption-presets"
fi

if [ -f "$IOS_PROTO/Resources/AppIcon60x60@3x.png" ]; then
  cp "$IOS_PROTO/Resources/AppIcon60x60@3x.png" "$APP_BUNDLE/AppIcon60x60@3x.png"
  cp "$IOS_PROTO/Resources/AppIcon60x60@2x.png" "$APP_BUNDLE/AppIcon60x60@2x.png"
fi

cat > "$APP_BUNDLE/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key>
  <string>Clypra</string>
  <key>CFBundleIdentifier</key>
  <string>com.clypra.mobile</string>
  <key>CFBundleName</key>
  <string>Clypra</string>
  <key>CFBundleDisplayName</key>
  <string>Clypra</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${MOBILE_VERSION}</string>
  <key>NSPhotoLibraryUsageDescription</key>
  <string>Clypra reads videos and photos you choose to display your recents gallery and import clips into your timeline.</string>
  <key>NSPhotoLibraryAddUsageDescription</key>
  <string>Clypra saves your exported videos directly to your Photos library.</string>
  <key>NSMicrophoneUsageDescription</key>
  <string>Clypra uses your microphone to record voice-overs directly onto your timeline.</string>
  <key>NSCameraUsageDescription</key>
  <string>Clypra uses your camera to capture video clips directly into your projects.</string>
  <key>NSLocalNetworkUsageDescription</key>
  <string>Clypra discovers Clypra Desktop on your local Wi-Fi network so you can send projects and exports directly.</string>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
  <key>LSSupportsOpeningDocumentsInPlace</key>
  <false/>
  <key>CFBundleDocumentTypes</key>
  <array>
    <dict>
      <key>CFBundleTypeName</key>
      <string>Video</string>
      <key>LSHandlerRank</key>
      <string>Alternate</string>
      <key>LSItemContentTypes</key>
      <array>
        <string>public.movie</string>
        <string>public.video</string>
        <string>public.mpeg-4</string>
        <string>com.apple.quicktime-movie</string>
      </array>
    </dict>
    <dict>
      <key>CFBundleTypeName</key>
      <string>Image</string>
      <key>LSHandlerRank</key>
      <string>Alternate</string>
      <key>LSItemContentTypes</key>
      <array>
        <string>public.image</string>
      </array>
    </dict>
  </array>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>MinimumOSVersion</key>
  <string>17.0</string>
  <key>UIDeviceFamily</key>
  <array>
    <integer>1</integer>
    <integer>2</integer>
  </array>
  <key>UIRequiresFullScreen</key>
  <true/>
  <key>UISupportedInterfaceOrientations</key>
  <array>
    <string>UIInterfaceOrientationPortrait</string>
  </array>
  <key>UISupportedInterfaceOrientations~ipad</key>
  <array>
    <string>UIInterfaceOrientationPortrait</string>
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

echo "==> Ad-hoc signing Clypra.app for iOS Simulator..."
codesign --force --sign - "$APP_BUNDLE"

echo "==> Built iOS Simulator app bundle: $APP_BUNDLE"
