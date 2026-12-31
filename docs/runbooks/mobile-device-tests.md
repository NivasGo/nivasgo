# Mobile device tests (Maestro on an Android emulator)

The app is tested on a real Android emulator with [Maestro](https://maestro.mobile.dev) flows in
`apps/mobile/.maestro`. They do not run in CI (Srini, 2026-12-20 and 2026-12-22); run them on the PC before merging.

**Before merging any batch that touches `apps/mobile`**, run them on this PC and put the result in the PR: the
flows that ran, passed/failed, and the `local-fresh-*` screenshot paths you looked at. `scripts/ci/maestro-needed.sh`
says whether a change set needs it (`git diff --name-only main... | bash scripts/ci/maestro-needed.sh`).

| Flow                        | What it does                                                                                                                                                                                                                                                                                                     |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tenant.yaml`               | Demo Tenant logs in with a code, searches "Orchid House", opens it, schedules a visit and requests to book (both from the listing's cost sheet); then filters results by type (PG), opens "More filters", opens Garden View PG, selects a room, taps Notify me on its full room, and opens the cost sheet        |
| `owner.yaml`                | Anjali R. (owner of Orchid House) logs in, accepts that request (bed held), records rent                                                                                                                                                                                                                         |
| `owner-meter-readings.yaml` | Anjali R. (Orchid House, metered): Meter readings list (also a property that is not metered), enters and saves one reading, opens a resident's Meter reading card, opens a pay link with an electricity line, then the list and card in Telugu. Needs the seed's fresh Orchid House data; run after `owner.yaml` |
| `owner-ops.yaml`            | Ramesh K. (Sri Sai Hostels, Ashoka Men's PG) scrolls Today until the first open complaint in "Needs you now" is wholly visible, opens Expense claims (receipt thumbnail, opened full size, then All properties) and the Add task calendar; changes nothing                                                       |
| `staff.yaml`                | The seeded staff login Ramu +91 90000 19992 sees Bed map · Tasks · More (no Today or Money) and the tasks and complaints assigned to him; changes nothing                                                                                                                                                        |
| `tenant-photos.yaml`        | Demo Tenant: search cards and the Orchid House carousel in 4:3, shortlist, then the same screens in Telugu                                                                                                                                                                                                       |
| `photo-editor.yaml`         | Ramesh K.: Today "We fitted your photos", Check crops, editor (drag, zoom, rotate, straighten, switch photo and back, Adjust warning, Auto-fix, Tag, close asks first), Save, Photos list shows "Waiting for review"                                                                                             |
| `photo-gallery.yaml`        | Ramesh K. picks a tall portrait and a 3600x2400 photo from the system picker (fixtures pushed by `maestro-device.sh`), edits both and saves                                                                                                                                                                      |
| `photo-editor-te.yaml`      | The photo-editor flow in Telugu, up to the Photos list                                                                                                                                                                                                                                                           |

`tenant.yaml` runs first (`config.yaml`); the owner answers the tenant's request. Login codes are read from
Mailpit, where the dev SMS/WhatsApp adapters mirror every message (`scripts/otp.js`). The seed raises no rent
charges, so `owner.yaml` first raises this month's rent through the API (`scripts/raise-rent.js`).

Every POST from the app (login code, Schedule visit, Request to book, Accept, Record payment) must arrive with its
body, or the next wait fails. That is the device-level check for #53; the fast one is
`apps/mobile/test/request-body.test.ts`, which runs the real client on React Native's `Request`.

## Run a flow locally

Run this only when no other test run is using the stack (PLAYBOOK N1): the flows log in, clear Mailpit and
create requests.

1. One-time: Android Studio with an emulator (API 34, x86_64, e.g. Pixel 6), JDK 17, and Maestro
   (`curl -fsSL https://get.maestro.mobile.dev | bash` in Git Bash or WSL). Start the emulator with
   `emulator -avd <name> -gpu swiftshader_indirect` so screenshots are not blank (PLAYBOOK 65).
2. A fresh stack: `pnpm dev`, then `pnpm --filter @nivasgo/api seed:reset` (the tenant may have at most 5 open
   requests, and the owner flow expects the tenant's new request).
3. Build the test app (Docker, about 10 minutes; Windows paths are too long for a native build):
   `node scripts/android-release.mjs qa-apk --variant=preview --api=local --arch=x86_64`. It writes
   `.local/emulator-check/NivasGo-<version>-preview.apk` (com.nivasgo.app.preview, the local stack's API on
   `10.0.2.2:8200`, no push). With `pnpm local:up` running, pass `-e API_URL=http://localhost:8200
-e MAILPIT_URL=http://localhost:8225` to `maestro test` (see below).

4. Run all flows: `APK=.local/emulator-check/NivasGo-<version>-preview.apk bash scripts/ci/maestro-device.sh`
   (installs the APK, then `maestro test apps/mobile/.maestro`).
   One flow: `maestro test -e SHOT_PREFIX=local-fresh apps/mobile/.maestro/tenant.yaml`.
   Screenshots are named `local-fresh-*` and land in `maestro-output/`. Maestro's run folders under
   `~/.maestro/tests/` hold typed text and `-e` values, so `maestro-device.sh` deletes the ones its run made (and
   replaces the demo password with `[password]` in the kept text files). After a bare `maestro test`, delete its
   run folder yourself.

The scripts use `http://localhost:8000` (API) and `http://localhost:8125` (Mailpit). With other ports, pass
`-e API_URL=… -e MAILPIT_URL=…` to `maestro test`.

## Phone runs with a password

Maestro flows log in with a code. When a manual or scripted phone run logs in with a password, use
`scripts/phone.mjs` (never `adb shell input text` with a password):

1. Put the test password on the last line of `.local/test-passwords.txt` (git-ignored; never argv or env).
2. Tap the Password field, then `node scripts/phone.mjs type-password`. It fails unless the focused field is a
   password field, and clears the field and fails if the password then shows as text anywhere on screen.
3. Tap "Log in", then `node scripts/phone.mjs login-done`. Until it passes (no password field on screen),
   `node scripts/phone.mjs shot <file.png>` refuses; it also refuses whenever a test password shows as text.

`ANDROID_SERIAL` picks the phone. Nothing the script prints can carry a test password or a 6-digit login code (it redacts both and never prints adb output); CI runs `node scripts/phone.mjs --self-test`, which runs it against a fake adb that echoes both and fails if either reaches stdout or stderr. Passwords must be generated
(`Ng-<hex>-Test`: letters, digits, `.`, `_`, `-`); others are refused. The screen check reads the app's window,
not the keyboard, so turn off keyboard suggestions/clipboard on test phones.

## Phone runs with a fresh build

Build it on this PC (Docker): `node scripts/android-release.mjs qa-apk --api=qa` gives a signed
`.local/release/NivasGo-<version>-v<versionCode>.apk` for QA (raise `android.versionCode` first; every build
is kept). Install it with `adb install -r` and log in as in "Phone runs with a password".

## Change a flow

- Select elements by the app's real English strings (the wording table in CLAUDE.md), accessibility labels, or a
  `testID` where a label is ambiguous (`tab-*`, `mobile-input`, `code-input`, `book-consent`, `request-submit`).
  A testID never changes how a screen looks.
- Wait with `extendedWaitUntil` (explicit timeouts), never fixed sleeps.
- A changed string in `packages/i18n` can break a flow: search `apps/mobile/.maestro` for the old text.
