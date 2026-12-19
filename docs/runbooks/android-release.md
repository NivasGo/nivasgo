# Android release (Google Play) runbook

Built on this PC, no Expo account or EAS (docs/adr/0024 keeps EAS as an option for later). One script, two targets:

```powershell
pnpm android:release play-aab --api=qa     # signed .aab for Google Play
pnpm android:release qa-apk   --api=qa     # signed .apk for a phone
```

Options: `--api=qa|prod|local|https://host` (the one setting for the server address: it becomes
`EXPO_PUBLIC_API_URL` = `<origin>/api` and `EXPO_PUBLIC_WEB_URL` = `<origin>`; `local` is the emulator's host
`10.0.2.2:8200/3200` over plain HTTP and is refused for the `.aab`), `--arch=arm64-v8a,x86_64`, `--out=<dir>`,
`--no-prebuild`. Output: `<main checkout>/.local/release/nivasgo-<version>-<versionCode>.aab|apk` (git-ignored).

What it does: `expo prebuild --platform android --clean` with `APP_VARIANT=production`, then `gradlew
bundleRelease|assembleRelease`. Release signing comes from the config plugin `apps/mobile/plugins/android-release.js`
(so `--clean` keeps it); it reads the upload key from environment variables the script sets for that one Gradle
process from `<main checkout>/.local/android-signing.properties` (`storeFile`, `keyAlias`, `storePassword`,
`keyPassword`). Nothing secret is printed (every output line is redacted) or committed.

## Versions

`apps/mobile/app.json`: `version` (what people see, 1.0.0) and `android.versionCode` (a whole number that must go up
with every upload to Play). The file name is built from both. The Play release name is typed in the console (first
one: `1.0.0 – First release`).

## Windows

React Native's native build passes 260 characters from a pnpm checkout (ninja "manifest still dirty"; runbook
mobile-device-tests.md), and `subst` drives do not fix it. On Windows the script therefore builds inside a Linux
Docker container: Docker Desktop is the only requirement (no JDK or Android SDK on the host). The first run builds the
image `nivasgo-android-build` from `scripts/android-release.Dockerfile` (JDK 17, Android SDK 36, NDK 27, Node 24) and
creates the volumes `nivasgo-gradle` and `nivasgo-pnpm` (caches; delete them with `docker volume rm` when done).
The sources are staged in `C:\ngb\r`, the keystore is copied into the container for that one run, and the result
is copied to `.local/release/`. A full build takes 15 to 20 minutes. At the end delete `C:\ngb\`.
Off Windows the same script builds on the host (JDK 17 and `ANDROID_HOME` needed).

## The store files

`store/android/` holds the listing text (en, te, hi), icon, feature graphic, screenshots, the Data safety / content
rating answers, the permissions list and `UPLOAD-CHECKLIST.md` (what to click in Play Console). The brand images come
from `packages/ui-tokens/brand/build_brand.py`.

## Known gap

Expo push tokens need an Expo project id (`EAS_PROJECT_ID`); without an Expo account, push notifications do not register.
