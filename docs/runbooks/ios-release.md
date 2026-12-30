# iOS release runbook

Phase 1 (2026-12-28): get the app running in the iOS simulator. There is no Apple account, signing, TestFlight or Expo
account yet. This page holds the decisions and steps for the store release. Android: android-release.md.

## Build

- **Where.** On the office Mac (Intel) with Xcode 26.6, used through `DEVELOPER_DIR` for our commands only; the
  default Xcode is left alone. Expo SDK 58 needs Xcode 26.4 or later (26.3 fails in Swift on `expo-modules-jsi`).
  Xcode 27 needs an Apple silicon Mac. No iOS builds on GitHub Actions.
- **Day to day.** One Debug simulator build with expo-dev-client (`APP_VARIANT=preview`, this Mac's architecture
  only), JavaScript from Metro; screen fixes reload without a rebuild. Rebuild only for native, config-plugin or
  native dependency changes (incremental; the CocoaPods and Xcode caches stay).
  - Build (from `apps/mobile/ios`, after `npx expo prebuild --platform ios --no-install` and `pod install`):
    `DEVELOPER_DIR=/Applications/Xcode-26.6.0.app/Contents/Developer xcodebuild -workspace NivasGopreview.xcworkspace
-scheme NivasGopreview -configuration Debug -sdk iphonesimulator -destination 'generic/platform=iOS Simulator'
-derivedDataPath build ARCHS=x86_64 CODE_SIGN_IDENTITY=- CODE_SIGNING_REQUIRED=NO`.
  - **Sign ad hoc (`CODE_SIGN_IDENTITY=-`), never `CODE_SIGNING_ALLOWED=NO`.** Unsigned, the app has no entitlements:
    the keychain refuses it and expo-secure-store cannot keep the login.
  - **Prebuild regenerates `ios/` when a config plugin's options change** and deletes `Pods` and `build` (a full
    rebuild, about 45 min on the Intel Mac). For Info.plist-only checks, look at the generated file instead.
  - The dev client opens Metro (`http://localhost:8091`) by itself on iOS (`defaultLaunchURL`, non-production only).
  - Simulator runtime: Xcode 26.6 needs iOS 26.5 (`xcodebuild -downloadPlatform iOS -architectureVariant universal`).
    If it stalls at 99.6 %, the image is complete: add it with `xcrun simctl runtime add <the .dmg under
/System/Library/AssetsV2/downloadDir/…iOSSimulatorRuntime…/AssetData/Restore/>`.
  - Maestro flows for iOS: `apps/mobile/.maestro/ios/` (password from `.local/demo-password.txt` as
    `MAESTRO_DEMO_PASSWORD`, never printed). iOS has no Maestro `back`: flows tap the on-screen back controls.
  - Committing screenshots on the Mac: the OCR hook runs tesseract in Docker, and Colima shares only the home
    folder, so commit with `TMPDIR` under `~/Documents/nivasgo-worktrees/` (and `~/.local/bin` on `PATH`).
  - Fast Refresh did not reach the dev client on the simulator: after a JS change, relaunch the app
    (`xcrun simctl terminate`/`launch`) before checking it.
- **API.** `EXPO_PUBLIC_API_URL=http://localhost:8200` for `pnpm local:up` (the simulator shares the Mac's network),
  or `https://qa.nivasgo.com/api`. `app.config.ts` allows plain http (`NSAllowsLocalNetworking`) in development
  builds, in a preview build only when its API is localhost, and never in production.
- **Final check.** A Release simulator build against the local stack (`-configuration Release`, same flags; about
  26 min on the Intel Mac), then `apps/mobile/.maestro/ios/release-check.yaml` on iPhone SE and iPhone 17.
- **Store builds.** For now they also run on this Mac: archive with Xcode 26.6 once the Apple account exists (see
  Signing below).
- **Upload rules.**
  - Since April 2026, uploads must be built with Xcode 26 or later and the iOS 26 SDK.
  - From April 2027, Apple requires the iOS 27 SDK (Xcode 27), which needs an Apple silicon Mac. Plan that Mac
    before then.

## Checked on screen (simulator, 28 Dec 2026)

Demo accounts on the local stack; Debug dev client unless it says Release. Screenshots: docs/qa/2026-12-28-ios/.

- **Sizes and languages.** iPhone 17 en: every agreed tenant and owner screen. iPhone SE te: the same. iPhone 17
  Pro Max en, iPhone 17 hi, and iPhone SE te at the largest accessibility text size: home, Move-in calendar, search,
  filters, listing, request to book, UPI pay, owner Today, Pending rent, photo editor. Nothing sits under the
  Dynamic Island, home indicator or tab bar, and the developer menu covers nothing. That first pass claimed "nothing
  hidden", but it missed the Telugu bug below because the shots were judged at small size: zoom into headings.
- **Telugu clipped at the top on iOS (found in review, fixed here).** Vowel signs above the letter were cut off in
  headings, buttons, chips, tab labels and body text ("బాకీ అద్దె", "నివాసితులు", "పాస్‌వర్డ్ రీసెట్ చేయండి"); Android
  drew them. Cause: Hind Guntur's own line is 1.89 em (hhea ascent 1.11 + descent 0.77), but the type scale gave
  Telugu 1.35 (headings) and 1.6 (body), and iOS cuts off whatever the line height leaves out. Fix, in one place
  (`src/type-core.ts`, `FONT_LINE`): on iOS a Telugu or Hindi line is never less than the font's own line (Telugu
  1.888, Noto Sans Devanagari 1.304, which Hindi's ratios already exceed). Text sizes and web are unchanged. Android
  clipped them too, at normal size ("బాకీ" as "బాకి", "ఫోటోలు" as "ఫోటొలు"; Android check on #297), so since the fluid
  UI PR Android uses the same lines, text centred.
  `test/type.test.ts` reads the hhea metrics of the font files and checks every role, weight and width.
- **Release build** (iPhone 17 and iPhone SE, English): opens on home with no dev launcher, login survives closing and
  reopening (keychain via expo-secure-store; needs ad-hoc signing), short tenant and owner pass, no Get alerts
  button, UPI with no UPI app. The Debug build kept the login too.
- **QA** (`https://qa.nivasgo.com/api`, no login): home, search, a listing and Account load ("API connected").
- **No "Get alerts on this phone" button** on iOS (tenant Account → Notifications, owner Today). Notifications on
  iPhone says only "Alerts aren't available on iPhone yet."; it never points to a store or promises SMS.
- **UPI pay with no UPI app:** Open UPI app shows "No UPI app opened…" directly under the button, Show QR draws the
  QR, Copy UPI ID copies it. Never marked paid.
- **Owner Money, a month behind:** "So far this month" with "Loss ₹32,489" in red, like the web (`money.loss`);
  never "Profit" over a loss and never "-₹".
- **Photo editor guard:** edit → ✕ → Discard, then leave owner mode or log out: no question. Edit → Save → leave
  owner mode: no question. The editor is a hidden tab inside owner mode, so the iOS edge swipe does nothing there,
  with or without edits (nothing is lost); the swipe-back question could not be shown on screen.
- **Edge swipe and back controls:** listing (‹ visible; the swipe goes back, to Home rather than Search), request
  to book (the same visible ‹ now, which opens that listing; swipe does nothing), UPI pay, resident, Pending rent,
  Photos (‹ visible; swipe does nothing on the owner screens).
- **Later, not in phase 1:** owner screens don't swipe back (the ‹ works); swiping back from a listing goes to Home,
  not Search (tabs go back to the first tab).
- **Fixed here:** the filters sheet footer at the largest text size (Show results was squeezed into a clipped
  four-line pill; the two buttons now stack full width only at that size).
- **Choice chips wrap** (room on Request to book, decline reason on owner Requests): a long label goes onto more
  lines, so the price or reason is never cut, at every text size and language.
- **Seen, not changed (shared design):** filter chips and the listing bar end in "…" when long. At the largest text
  size "Who's staying" on home becomes "ఎవరు ఉం…", and the Telugu Tuesday label wraps in the calendar.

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
  phone" and no Get alerts button (`src/push.tsx`, in code).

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
  - Keep them in the Mac's keychain, never in the repo.
  - Set `APPLE_TEAM_ID` on the web servers so `/.well-known/apple-app-site-association` stops answering 404.
- **TestFlight.**
  1. Archive (Release, `APP_VARIANT=production`, `--api=prod`).
  2. Upload with `xcrun altool` or Transporter.
  3. Answer export compliance.
  4. Add internal testers.
  5. Complete App Privacy, the review notes (demo account, deletion path) and screenshots (6.9" and 6.5" iPhone).

## Deep links in a Release build (checked 29 Dec 2026)

`nivasgo://` links open the right screen in a Release build (no development client), with the app closed and
with it already open. This was checked on the 375 simulator with `xcrun simctl openurl` and on an iPhone SE
(iOS 26.5) with demo data, for `listing/<slug>`, `bookings`, `pay/<token>`, `i/<token>`,
`reset-password?token=`, `payment/<ref>` and `owner/requests`. Nothing was paid.

- Only the paths in `apps/mobile/src/links.ts` open a screen. Any other path opens Home, Account or Today, as
  designed. These include nested app routes such as `/account/*`, `/request/*`, `/payment/choose` and most owner
  tabs. The 28 Dec phone check tried those routes and reported them as "nested routes don't open". The
  development client was not the cause.
- The first time a simulator gets `simctl openurl`, iOS asks "Open in “NivasGo”?". Tap Open; it doesn't ask
  again.
- Found and fixed on the phone: with the app closed, an owner request link logged the owner out. At launch, the
  session restore and the owner screen's first call each rotated the same refresh token. The API refused the
  second rotation as reuse, and the app deleted its token. The launch restore now goes through the shared
  rotation (`src/session.tsx`, `test/session-refresh.test.ts`). After 14 link opens the phone stayed logged in.
- A simulator build made with `CODE_SIGNING_ALLOWED=NO` can't use the keychain, so it never restores a session.
  Check logged-in flows on a signed build.

## What only a real iPhone can verify

- Universal links from SMS, WhatsApp and email open the app (`/pay/*`, `/i/*`, `/reset-password`, listings,
  owner screens); `/payment/*` stays in the browser.
- Pay by UPI opens a real UPI app, and returning from it shows the app as you left it.
- Push delivery once it is built: lock-screen text stays generic.
- The camera (CCTV check, receipts) and the photo picker; Face ID / passcode lock behaviour with secure-store
  ("this device only").
- Keyboard, notch and home-indicator spacing on a physical device, and the large-text settings.
- Offline queue: airplane mode, an owner action, back online, sent once.
