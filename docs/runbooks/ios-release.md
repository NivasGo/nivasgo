# iOS release runbook

Phase 1 (2026-12-28): the app runs in the iOS simulator. There is no Apple account, signing, TestFlight or Expo
account yet. This page holds the decisions and steps for the store release. Android: android-release.md.

## Build

- **Where.** The office Mac is Intel with Xcode 26.3. Expo SDK 58 needs Xcode 26.4 or later, and Xcode 27 won't
  run on Intel. So builds run in `.github/workflows/ios-simulator.yml`: by hand only, on the standard `macos-26`
  runner with Xcode 26.6. The output is a universal simulator `.app`, kept 1 day.
- **Dispatch.** `gh workflow run ios-simulator.yml --ref <branch> -f api=local|qa`.
  - `local` (the default) talks to `pnpm local:up` on the Mac: API `http://localhost:8200`, web `:3200`. The
    simulator shares the Mac's network.
  - `qa` talks to `https://qa.nivasgo.com`.
  - `app.config.ts` allows plain http (`NSAllowsLocalNetworking`) only when the API is localhost, and the workflow
    fails a `qa` build that allows it.
- **Install it on the Mac.** `gh run download <run-id> -n NivasGo-preview-simulator-<api>`, unzip, then
  `xcrun simctl install <device> NivasGopreview.app`.
- **Store builds.** Use the same workflow plus an archive step once the Apple account exists (see Signing below).
- **Upload rule.** Since April 2026, uploads must be built with Xcode 26 or later and the iOS 26 SDK. The runner
  meets this.

## Decisions

**Push: send through APNs directly from our API (recommended), not Firebase on iOS.**

- On iOS, `expo-notifications` returns an APNs token, but the API sends only through FCM.
- The two ways to close that gap:

  |            | Firebase on iOS                                                                                                    | APNs direct                                                                               |
  | ---------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
  | App        | Add the Firebase iOS SDK (`@react-native-firebase/messaging`), `GoogleService-Info.plist` and its privacy manifest | No new SDK: keep the APNs token                                                           |
  | API        | No change                                                                                                          | New adapter `app/notifications/apns.py` (token-based `.p8` key, HTTP/2), next to `fcm.py` |
  | Database   | No change                                                                                                          | Additive migration: a token kind (`fcm`/`apns`) on `push_tokens`                          |
  | Apple side | APNs key uploaded to Firebase                                                                                      | APNs key in SSM                                                                           |

- **Why APNs direct.**
  - It keeps a large third-party SDK, and its data flows, out of the iOS app.
  - It uses the adapter pattern we already have.
  - Apple doesn't charge for it.
- Both ways need the same Apple Developer account and APNs key. Until push exists, iOS shows "not available on this
  phone" and no Get alerts button (`src/push.tsx`, checked on screen in phase 1).

**Export compliance.**

- The app uses the OS's HTTPS. It also encrypts its offline queue on the phone with AES-GCM from `@noble/ciphers`
  (`src/vault-core.ts`). That is a standard algorithm, it protects only the app's own data, and the key lives in the
  keychain.
- In App Store Connect, answer: uses encryption → **standard encryption algorithms in addition to Apple's OS**.
- Release in **India only** at first. France has its own import declaration, and protected storage may fall under it.
- Set `ITSAppUsesNonExemptEncryption` in `app.config.ts` only after App Store Connect has accepted that first
  answer. Use the value Apple's form leads to, and don't set it before that.
- Srini confirms the answer at the first upload. The developer, not Apple, is liable for a wrong exemption claim.

**Account deletion (Guideline 5.1.1(v)): the current flow qualifies, with two checks.**

- Account → Privacy → "Delete my account" files a request (`POST /v1/me/data-requests`, kind `erasure`). It needs
  "Confirm it's you", an admin completes it, and the app shows "We will finish it by {date}".
- Apple accepts a manual process that takes a reasonable time if the app:
  - says how long it takes;
  - confirms when deletion is done;
  - says what is kept for legal reasons.
- **Before submitting, check:**
  1. Owners reach the same screen from owner mode → Account → Your data (`owner/account.tsx`, in code; check it
     on screen).
  2. The confirmation message is sent when the admin finishes, and the refusal reasons (`erasure_blocked`) name
     what the law makes us keep.
- In the review notes, give the path to the button and the 30-day timeline.

## App privacy answers (App Store Connect) and the privacy manifest

- **Privacy manifest.** Expo writes `PrivacyInfo.xcprivacy` at prebuild. It declares no tracking and the
  required-reason APIs our libraries use: UserDefaults, file timestamp and system boot time. Before the first
  upload, check the generated file in Xcode's privacy report (Product → Archive → Generate Privacy Report).
- **App Privacy, data linked to the person, none of it used for tracking.**
  - Contact info: name, phone, email.
  - User content: photos (complaints, listings, consent forms), messages (complaints, requests).
  - Identifiers: user ID.
  - Financial info: payment records. NivasGo never takes card or bank details: UPI runs in the person's own app,
    online payments run on the gateway's page.
  - Sensitive info: ID documents at move-in, entered by owners.
- **Not collected.** Location: the position stays on the phone and only the nearest locality is used. Also no
  analytics or crash reporting.

## Build number and signing

- **Version.** `version` in `app.json` (1.0.0) is what people see. Add `ios.buildNumber` in `app.json` ("1") and
  raise it for every upload, as with Android's `versionCode`.
- **Signing.** Needs the Apple Developer Program (paid; Srini's decision): Team ID, an App ID `com.nivasgo.app`
  with Associated Domains and Push, a distribution certificate, and an App Store provisioning profile.
  - Keep them as GitHub secrets, used only by a separate `ios-release.yml` (by hand, never on PR).
  - Set `APPLE_TEAM_ID` on the web servers so `/.well-known/apple-app-site-association` stops answering 404.
- **TestFlight.**
  1. Archive (Release, `APP_VARIANT=production`, `--api=prod`).
  2. Upload with `xcrun altool` or Transporter.
  3. Answer export compliance.
  4. Add internal testers.
  5. Complete App Privacy, the review notes (demo account, deletion path) and screenshots (6.9" and 6.5" iPhone).

## What only a real iPhone can verify

- Universal links from SMS, WhatsApp and email open the app (`/pay/*`, `/i/*`, `/reset-password`, listings,
  owner screens); `/payment/*` stays in the browser.
- Pay by UPI opens a real UPI app, and returning from it shows the app as you left it.
- Push delivery once it is built: lock-screen text stays generic.
- The camera (CCTV check, receipts) and the photo picker; Face ID / passcode lock behaviour with secure-store
  ("this device only").
- Keyboard, notch and home-indicator spacing on a physical device, and the large-text settings.
- Offline queue: airplane mode, an owner action, back online, sent once.
