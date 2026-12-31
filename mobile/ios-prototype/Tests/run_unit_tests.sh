#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
IOS_SRC="$SCRIPT_DIR/../Sources"
OUT="/tmp/clypra-ios-unit-tests"
swiftc \
  "$IOS_SRC/ProjectModels.swift" \
  "$IOS_SRC/CatalogModels.swift" \
  "$IOS_SRC/Logic/ProjectQueryLogic.swift" \
  "$IOS_SRC/Editor/TimelineRules.swift" \
  "$IOS_SRC/SubtitleTools.swift" \
  "$IOS_SRC/Persistence/ProjectPersistence.swift" \
  "$IOS_SRC/Persistence/DiagnosticsExporter.swift" \
  "$IOS_SRC/Persistence/UnifiedMobileCache.swift" \
  "$IOS_SRC/Logic/StorageMetricsLogic.swift" \
  "$IOS_SRC/Platform/AppUpdateManager.swift" \
  "$IOS_SRC/Engine/ExportPreflight.swift" \
  "$IOS_SRC/Engine/KineticChoreographyRuntime.swift" \
  "$IOS_SRC/Engine/ClymatteFileReader.swift" \
  "$SCRIPT_DIR/UnitTests.swift" \
  -parse-as-library \
  -o "$OUT"
"$OUT"
