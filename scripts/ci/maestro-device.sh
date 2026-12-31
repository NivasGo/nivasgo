#!/usr/bin/env bash
# Installs the app on the running Android emulator and runs the Maestro flows in apps/mobile/.maestro.
# Runs on this PC before merging app changes (not in CI): docs/runbooks/mobile-device-tests.md.
#
# Login codes: the flows type the codes they read from Mailpit, and Maestro echoes typed text. Every 6-digit
# number in Maestro's console output and saved files is replaced with [code] before anything is kept, so no
# code reaches the job log or the artifact (CLAUDE.md: never log OTP codes). The demo password (-e DEMO_PASSWORD)
# is replaced with [password] the same way, and Maestro's own run folders (they keep typed text and -e values) are
# deleted when the run ends, passed or failed.
set -euo pipefail

APK="${APK:-apps/mobile/android/app/build/outputs/apk/release/app-release.apk}"
OUT="${MAESTRO_OUT:-maestro-output}"
PREFIX="${SHOT_PREFIX:-local-fresh}"
# The password as a literal sed pattern (its regex characters and the | delimiter escaped).
password_re=$(printf '%s' "${SEED_DEMO_PASSWORD:?SEED_DEMO_PASSWORD is not set}" | sed -e 's/[][\.*^$|(){}?+]/\\&/g')
redact() { sed -E -e 's/\b[0-9]{6}\b/[code]/g' -e "s|$password_re|[password]|g"; }

mkdir -p "$OUT"
# The emulator has booted and the flows begin: from here on a failure is the flows' own, and CI never retries it
# (a wrapper may retry only a failed emulator boot, i.e. when this file does not exist).
if [ -n "${MAESTRO_STARTED_MARKER:-}" ]; then touch "$MAESTRO_STARTED_MARKER"; fi
adb install -r "$APK"
# The google_apis image's launcher hangs on CI and its "Pixel Launcher isn't responding" dialog covers the app
# mid-flow: hide error dialogs and turn the launcher off (the app is started by Maestro, not from the launcher).
adb shell settings put global hide_error_dialogs 1 || true
adb shell pm disable-user --user 0 com.google.android.apps.nexuslauncher || true
# A tall 1200x3600 and a 3600x2400 photo in the gallery for photo-gallery.yaml (the system photo picker lists them).
adb shell mkdir -p /sdcard/Pictures
adb push apps/mobile/.maestro/fixtures/tall-portrait.jpg /sdcard/Pictures/tall-portrait.jpg
adb push apps/mobile/.maestro/fixtures/big-landscape.jpg /sdcard/Pictures/big-landscape.jpg
for f in tall-portrait big-landscape; do
  adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d "file:///sdcard/Pictures/$f.jpg" > /dev/null
done
# Listing photos are served from MinIO at localhost:9100 (MEDIA_PUBLIC_BASE_URL); let the emulator reach it.
adb reverse tcp:9100 tcp:9100

# Every run folder Maestro makes after this marker is ours: removed on exit, once the screenshots are collected.
marker=$(mktemp)
cleanup() {
  if [ -d "$HOME/.maestro/tests" ]; then
    find "$HOME/.maestro/tests" -mindepth 1 -maxdepth 1 -type d -newer "$marker" -exec rm -rf {} +
  fi
  rm -f "$marker"
  find "$OUT" -type f \( -name '*.json' -o -name '*.log' -o -name '*.txt' -o -name '*.xml' -o -name '*.yaml' \) \
    -exec sed -E -i -e 's/\b[0-9]{6}\b/[code]/g' -e "s|$password_re|[password]|g" {} +
}
trap cleanup EXIT

status=0
# The exit status is kept (not hidden) and returned after the output is redacted.
# DEMO_PASSWORD: the seed's demo password for this run (SEED_DEMO_PASSWORD).
maestro test apps/mobile/.maestro \
  -e SHOT_PREFIX="$PREFIX" \
  -e DEMO_PASSWORD="${SEED_DEMO_PASSWORD:?SEED_DEMO_PASSWORD is not set}" \
  --format junit --output "$OUT/report.xml" \
  --test-output-dir "$OUT" \
  --debug-output "$OUT/debug" 2>&1 | redact || status=$?

# The same app at the largest system font size (Settings maximum on Android 14), then back to normal. Runs even
# if the normal pass failed, so its screenshots are there to look at; its own status counts too.
adb shell settings put system font_scale 2.0
maestro test apps/mobile/.maestro/large-font/large-font.yaml   -e SHOT_PREFIX="$PREFIX"   --format junit --output "$OUT/report-large-font.xml"   --test-output-dir "$OUT"   --debug-output "$OUT/debug-large-font" 2>&1 | redact || status=$?
adb shell settings put system font_scale 1.0

# Screenshots can land in Maestro's own run folder (PLAYBOOK 65); collect them next to the report.
if [ -d "$HOME/.maestro/tests" ]; then
  find "$HOME/.maestro/tests" -name "$PREFIX-*.png" -exec cp {} "$OUT/" \;
fi
exit "$status"
