#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_JAVA="$SCRIPT_DIR/../app/src/main/java/com/clypra/mobile/prototype"
KOTLIN_JAR="$(find "$HOME/.gradle/caches" -name "kotlin-compiler-embeddable-2.1.20.jar" | head -n 1)"
STDLIB_JAR="$(find "$HOME/.gradle/caches" -name "kotlin-stdlib-2.1.20.jar" | head -n 1)"
TROVE_JAR="$(find "$HOME/.gradle/caches" -name "trove4j-*.jar" | head -n 1 || true)"
ANNOT_JAR="$(find "$HOME/.gradle/caches" -path "*/org.jetbrains/annotations/*" -name "annotations-*.jar" | sort | tail -n 1 || true)"
if [ -z "$ANNOT_JAR" ]; then
  ANNOT_JAR="$(find "$HOME/.gradle/caches" -name "annotations-*.jar" | grep -v "com.google.android\|com.android.tools" | head -n 1 || true)"
fi
REFLECT_JAR="$(find "$HOME/.gradle/caches" -name "kotlin-reflect-2*.jar" | head -n 1 || true)"
SCRIPT_RT="$(find "$HOME/.gradle/caches" -name "kotlin-script-runtime-2.1.20.jar" | head -n 1 || true)"
DAEMON_JAR="$(find "$HOME/.gradle/caches" -name "kotlin-daemon-embeddable-2.1.20.jar" | head -n 1 || true)"
COROUTINES_JAR="$(find "$HOME/.gradle/caches" -name "kotlinx-coroutines-core-jvm-*.jar" | head -n 1 || true)"

CP="$KOTLIN_JAR:$STDLIB_JAR"
for j in "$TROVE_JAR" "$ANNOT_JAR" "$REFLECT_JAR" "$SCRIPT_RT" "$DAEMON_JAR" "$COROUTINES_JAR"; do
  [ -n "$j" ] && CP="$CP:$j"
done

OUT_JAR="/tmp/clypra-android-unit-tests.jar"
java -cp "$CP" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler \
  -no-stdlib -no-reflect -cp "$STDLIB_JAR" \
  -d "$OUT_JAR" \
  "$SCRIPT_DIR/JsonObjectStub.kt" \
  "$SCRIPT_DIR/CatalogItemStub.kt" \
  "$APP_JAVA/model/ProjectModels.kt" \
  "$APP_JAVA/model/TemplateRendererCompatibility.kt" \
  "$APP_JAVA/logic/ProjectQueryLogic.kt" \
  "$APP_JAVA/logic/StorageMetricsLogic.kt" \
  "$APP_JAVA/model/SubtitleTools.kt" \
  "$APP_JAVA/ui/editor/TimelineRules.kt" \
  "$APP_JAVA/engine/ExportPreflight.kt" \
  "$APP_JAVA/engine/KineticChoreographyRuntime.kt" \
  "$APP_JAVA/engine/ClymatteFileReader.kt" \
  "$APP_JAVA/persistence/DiagnosticsExporter.kt" \
  "$SCRIPT_DIR/UnitTests.kt"
java -cp "$OUT_JAR:$STDLIB_JAR" com.clypra.mobile.prototype.tests.UnitTestsKt
