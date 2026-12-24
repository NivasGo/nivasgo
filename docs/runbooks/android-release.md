# Android release (Google Play) runbook

Built on this PC, no Expo account or EAS (docs/adr/0024 keeps EAS as an option for later). One script, two targets:

```powershell
pnpm android:release play-aab --api=qa     # signed .aab for Google Play
pnpm android:release qa-apk   --api=qa     # signed .apk for a phone
```

Options: `--api=qa|prod|local|https://host` (the one setting for the server address: it becomes
`EXPO_PUBLIC_API_URL` = `<origin>/api` and `EXPO_PUBLIC_WEB_URL` = `<origin>`; `local` is the emulator's host
`10.0.2.2:8200/3200` over plain HTTP and is refused for the `.aab`), `--arch=arm64-v8a,x86_64`, `--out=<dir>`,
`--no-prebuild`. Output: `<main checkout>/.local/release/NivasGo-<version>-v<versionCode>.aab|apk` (git-ignored) plus `NivasGo-<version>-v<versionCode>.txt` with the commit, API and SHA-256 of each file. The script refuses to overwrite a build, so raise `android.versionCode` in `apps/mobile/app.json` for every new build; every build is kept (older versions are never deleted). `--variant=preview` (with `qa-apk --api=local`) builds the emulator-check app into `.local/emulator-check` instead (mobile-device-tests.md).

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

## Push notifications (Firebase Cloud Messaging, no Expo push service)

The phone gets its own FCM token (`expo-notifications`, `getDevicePushTokenAsync`) and registers it at `POST
/v1/me/push-tokens`; the API sends through the FCM HTTP v1 adapter (`apps/api/app/notifications/fcm.py`, chosen with
`PUSH_ADAPTER=fcm`; `log` is the simulated one). SaaradhiGo does the same with Flutter's `firebase_messaging` and
`firebase_admin` on the server: native FCM token, service-account JSON from an environment variable, a dead token is
forgotten, a refreshed token is registered again, the token is never logged. Nothing here needs an Expo account.

Two files come from Firebase and **neither is ever committed**:

| File                     | Used by                          | Where it goes                                                                |
| ------------------------ | -------------------------------- | ---------------------------------------------------------------------------- |
| `google-services.json`   | the app build (client config)    | `<main checkout>/.local/google-services.json`, or `--google-services=<path>` |
| service-account key JSON | the API (`FCM_CREDENTIALS_JSON`) | SSM parameter `/nivasgo/<env>/FCM_CREDENTIALS_JSON` (one line, SecureString) |

`scripts/android-release.mjs` copies `google-services.json` into the build (the container on Windows) and sets
`GOOGLE_SERVICES_FILE` for `app.config.ts` (`android.googleServicesFile`). Without the file it prints "push
notifications OFF" and builds anyway: the app then shows no alerts button and everything else works.

### Google-side steps (once; needs a Google login)

1. Open https://console.firebase.google.com signed in with the Google account that owns the Play Console. **Add
   project**, name `NivasGo`, Google Analytics off (not needed, and the app stays free of analytics).
2. Project overview, **Add app**, Android: package name `com.nivasgo.app` (exactly; the store build), nickname
   `NivasGo`, no SHA needed for push. Download `google-services.json` and save it as
   `<main checkout>\.local\google-services.json`. (Builds with another `--api` still use this app id; add
   `com.nivasgo.app.preview` the same way only if you build the `preview` variant.)
3. Project settings, **Cloud Messaging**: "Firebase Cloud Messaging API (V1)" must say Enabled (it is on for new
   projects). Do not use the legacy server key.
4. Project settings, **Service accounts**, **Generate new private key**: a JSON file downloads. Turn it into one
   line and store it as a SecureString, then delete the download:
   QA without local AWS access: `gh secret set FCM_CREDENTIALS_JSON --env infra < key.json`, run the infra.yml task
   `fcm-key` (stores it on one line, never printed), then `gh secret delete FCM_CREDENTIALS_JSON --env infra`.
   With AWS access: `aws ssm put-parameter --name /nivasgo/<env>/FCM_CREDENTIALS_JSON --type SecureString --overwrite --value "$(jq -c . key.json)"`.
   QA has `PUSH_ADAPTER=fcm` (envs/qa); prod sets it the same way. Redeploy so the API and worker pick both up.
5. Rebuild the app with the file in place (`pnpm android:release play-aab --api=prod`) and, if that version was already
   uploaded, raise `versionCode` first.
6. Check: sign in on a real phone, Account, "Get alerts on this phone", then Admin, Integrations, send a test push.
   The Integrations page shows `fcm_not_configured`, `fcm_bad_credentials` or `http_<status>` codes if it fails.

The one step only Srini can do is 1 to 4: signing in to Firebase with his Google account and creating the project,
the Android app and the two downloads. Everything after is a file copy or a command.
