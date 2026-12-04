#!/usr/bin/env bash
# Installs the app on the running Android emulator and runs the Maestro flows in apps/mobile/.maestro.
# CI: .github/workflows/mobile-device.yml (inside android-emulator-runner). Locally: docs/runbooks/mobile-device-tests.md.
#
# Login codes: the flows type the codes they read from Mailpit, and Maestro echoes typed text. Every 6-digit
# number in Maestro's console output and saved files is replaced with [code] before anything is kept, so no
# code reaches the job log or the artifact (CLAUDE.md: never log OTP codes).
set -euo pipefail

APK="${APK:-apps/mobile/android/app/build/outputs/apk/release/app-release.apk}"
OUT="${MAESTRO_OUT:-maestro-output}"
PREFIX="${SHOT_PREFIX:-local-fresh}"
redact() { sed -E 's/\b[0-9]{6}\b/[code]/g'; }

mkdir -p "$OUT"
adb install -r "$APK"
# Listing photos are served from MinIO at localhost:9100 (MEDIA_PUBLIC_BASE_URL); let the emulator reach it.
adb reverse tcp:9100 tcp:9100

# Screenshot check: Maestro's captures came out all black (7657-byte PNGs) on this runner. Capture the first screen
# with adb too, so the artifact shows whether the emulator renders at all (PLAYBOOK 20 and 65).
if ! adb shell monkey -p "${APP_ID:-in.nivasgo.app.preview}" -c android.intent.category.LAUNCHER 1 > /dev/null 2>&1; then echo "app launch for the screenshot check failed"; fi
sleep 20
adb exec-out screencap -p > "$OUT/$PREFIX-adb-first-screen.png" || echo "adb screencap failed"
adb shell am force-stop "${APP_ID:-in.nivasgo.app.preview}"

status=0
# The exit status is kept (not hidden) and returned after the output is redacted.
maestro test apps/mobile/.maestro \
  -e SHOT_PREFIX="$PREFIX" \
  --format junit --output "$OUT/report.xml" \
  --test-output-dir "$OUT" \
  --debug-output "$OUT/debug" 2>&1 | redact || status=$?

# Screenshots can land in Maestro's own run folder (PLAYBOOK 65); collect them next to the report.
if [ -d "$HOME/.maestro/tests" ]; then
  find "$HOME/.maestro/tests" -name "$PREFIX-*.png" -exec cp {} "$OUT/" \;
fi
find "$OUT" -type f \( -name '*.json' -o -name '*.log' -o -name '*.txt' -o -name '*.xml' -o -name '*.yaml' \) \
  -exec sed -E -i 's/\b[0-9]{6}\b/[code]/g' {} +

exit "$status"
