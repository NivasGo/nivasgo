# Mobile device tests (Maestro on an Android emulator)

The app is tested on a real Android emulator with [Maestro](https://maestro.mobile.dev) flows in
`apps/mobile/.maestro`. They run in CI (`.github/workflows/mobile-device.yml`):

- on every pull request whose change can reach the app: `apps/mobile`, `apps/api` (responses), the generated API
  client, `packages/i18n`, design tokens, `packages/config`, workflows, scripts, infra, root `package.json` or the
  lockfile, and any other path. Only a PR made entirely of web/admin, `packages/web-session`, `packages/e2e`,
  `apps/api/tests`, `docs/` or `*.md` changes skips the emulator (`scripts/ci/maestro-needed.sh`; its
  `--self-test` lists the cases). The job then shows "skipped", which counts as passed;
- nightly on `main` (21:30 UTC);
- on release tags (`v*`). Before an EAS release build, push the tag or run it by hand on that commit;
- on demand (Actions → "Mobile on a device" → Run workflow).

Speed: the APK is reused from the cache when the app, its packages, the lockfile and the workflow are unchanged
(an API-only PR skips the 7-8 minute Gradle build); otherwise Gradle builds with its build cache and a cached NDK.
The API image's Docker layers come from the cache CI's e2e job writes.

Retries: if the emulator fails to boot, it is booted once more. Once the flows have started
(`scripts/ci/maestro-device.sh` writes `.maestro-started`), a failure fails the job and is never retried.
One launch retry inside a flow: `subflows/app-ready.yaml` starts the app once more if it is still on the splash
screen after 45 s (Android sometimes kills the new process while removing the old task after `clearState`:
"Destroy timeout of remove-task … failed to attach" in the logcat).

| Flow                   | What it does                                                                                                                                                                                                                                                                                              |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tenant.yaml`          | Demo Tenant logs in with a code, searches "Orchid House", opens it, schedules a visit and requests to book (both from the listing's cost sheet); then filters results by type (PG), opens "More filters", opens Garden View PG, selects a room, taps Notify me on its full room, and opens the cost sheet |
| `owner.yaml`           | Anjali R. (owner of Orchid House) logs in, accepts that request (bed held), records rent                                                                                                                                                                                                                  |
| `owner-ops.yaml`       | Ramesh K. (Sri Sai Hostels, Ashoka Men's PG) scrolls Today until the first open complaint in "Needs you now" is wholly visible, opens Expense claims (receipt thumbnail, opened full size, then All properties) and the Add task calendar; changes nothing                                                |
| `staff.yaml`           | The seeded staff login Ramu +91 90000 19992 sees Bed map · Tasks · More (no Today or Money) and the tasks and complaints assigned to him; changes nothing                                                                                                                                                 |
| `tenant-photos.yaml`   | Demo Tenant: search cards and the Orchid House carousel in 4:3, shortlist, then the same screens in Telugu                                                                                                                                                                                                |
| `photo-editor.yaml`    | Ramesh K.: Today "We fitted your photos", Check crops, editor (drag, zoom, rotate, straighten, switch photo and back, Adjust warning, Auto-fix, Tag, close asks first), Save, Photos list shows "Waiting for review"                                                                                      |
| `photo-gallery.yaml`   | Ramesh K. picks a tall portrait and a 3600x2400 photo from the system picker (fixtures pushed by `maestro-device.sh`), edits both and saves                                                                                                                                                               |
| `photo-editor-te.yaml` | The photo-editor flow in Telugu, up to the Photos list                                                                                                                                                                                                                                                    |

`tenant.yaml` runs first (`config.yaml`); the owner answers the tenant's request. Login codes are read from
Mailpit, where the dev SMS/WhatsApp adapters mirror every message (`scripts/otp.js`). The seed raises no rent
charges, so `owner.yaml` first raises this month's rent through the API (`scripts/raise-rent.js`).

Every POST from the app (login code, Schedule visit, Request to book, Accept, Record payment) must arrive with its
body, or the next wait fails. That is the device-level check for #53; the fast one is
`apps/mobile/test/request-body.test.ts`, which runs the real client on React Native's `Request`.

## Read the CI result

1. Open the PR's **Mobile on a device** check. The job log shows each Maestro step; a failed step names the
   element it waited for. Any 6-digit number in the log is shown as `[code]`, so login codes never appear.
2. Download the artifact **`ci-maestro-<run id>-<attempt>`** (bottom of the run's Summary page). It holds:
   - `ci-tenant-*.png`, `ci-owner-*.png`: screenshots at each step (CI captures, PLAYBOOK H1);
   - `report.xml`: JUnit result per flow;
   - `debug/`: Maestro's own log, the commands it ran, and a screenshot of the screen at a failure.
3. On a failure the job also prints the last 200 lines of the API and worker logs (metadata only).

## Run a flow locally

Run this only when no other test run is using the stack (PLAYBOOK N1): the flows log in, clear Mailpit and
create requests.

1. One-time: Android Studio with an emulator (API 34, x86_64, e.g. Pixel 6), JDK 17, and Maestro
   (`curl -fsSL https://get.maestro.mobile.dev | bash` in Git Bash or WSL). Start the emulator with
   `emulator -avd <name> -gpu swiftshader_indirect` so screenshots are not blank (PLAYBOOK 65).
2. A fresh stack: `pnpm dev`, then `pnpm --filter @nivasgo/api seed:reset` (the tenant may have at most 5 open
   requests, and the owner flow expects the tenant's new request).
3. Build and install the app as CI does (Git Bash, from the repo root):

   ```bash
   cd apps/mobile
   export APP_VARIANT=preview EXPO_PUBLIC_API_URL=http://10.0.2.2:8000
   pnpm exec expo prebuild --platform android --no-install --clean
   # Plain HTTP to the local API: add android:usesCleartextTraffic="true" to <application> in
   # android/app/src/main/AndroidManifest.xml (CI does this with sed; store builds never do).
   (cd android && ./gradlew assembleRelease -PreactNativeArchitectures=x86_64)
   cd ../..
   ```

4. Run all flows: `bash scripts/ci/maestro-device.sh` (installs the APK, then `maestro test apps/mobile/.maestro`).
   One flow: `maestro test -e SHOT_PREFIX=local-fresh apps/mobile/.maestro/tenant.yaml`.
   Screenshots are named `local-fresh-*` and land in `maestro-output/` (or `~/.maestro/tests/<run>/`).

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

Windows can't build the release APK: React Native's native build paths pass 260 characters (ninja "still
dirty" loops, then "Filename longer than 260 characters"), even from `C:\ngb`. Build it in Actions instead:

1. `gh workflow run phone-apk.yml --ref main` (or a branch), then
   `gh run download <run id> -n phone-apk -D C:\ngb\apk`. About 15 Actions minutes; the artifact is kept 3 days.
2. `pnpm local:up` (no `--phone` needed), then on the phone over USB:
   `adb reverse tcp:8200 tcp:8200`, `adb reverse tcp:9200 tcp:9200`,
   `adb install -r C:\ngb\apk\nivasgo-preview-arm64-<sha>.apk`.
3. Log in as in "Phone runs with a password". Delete `C:\ngb\apk` at the end of the run.

## Change a flow

- Select elements by the app's real English strings (the wording table in CLAUDE.md), accessibility labels, or a
  `testID` where a label is ambiguous (`tab-*`, `mobile-input`, `code-input`, `book-consent`, `request-submit`).
  A testID never changes how a screen looks.
- Wait with `extendedWaitUntil` (explicit timeouts), never fixed sleeps.
- A changed string in `packages/i18n` can break a flow: search `apps/mobile/.maestro` for the old text.

## Actions minutes (private repository)

GitHub Actions is free for public repositories. Since the repository became private (2026-12-04), every job
counts against the organisation's minutes, and standard runners for private repositories are smaller
(2 vCPUs instead of 4), so jobs take longer.

Measured on 2026-12-04, as GitHub bills them (each job rounded up to a whole minute):

| Run                               | Minutes                              |
| --------------------------------- | ------------------------------------ |
| One CI run (9 jobs; E2E is 13)    | about 28                             |
| One device run (this workflow)    | about 15–17                          |
| CI runs in the week to 2026-12-04 | 218 (some cancelled by a newer push) |

At that pace CI alone uses roughly 15,000–20,000 minutes a month, and the nightly device run adds about 500.
The GitHub Free plan includes 2,000 minutes a month for private repositories, and GitHub Team 3,000; minutes
beyond that are billed per minute. Ways to cut it, in order: fewer pushes per PR (push when a change is
ready, not after each commit), the device job weekly instead of nightly, and path filters so docs-only
changes skip the API and E2E jobs.

Branch protection and rulesets on a private repository need a paid plan (GitHub Team or above). On GitHub
Free, `main` loses its required checks when the repository becomes private.
