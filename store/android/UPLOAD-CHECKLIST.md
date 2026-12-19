# Google Play: what Srini does, in order

Everything you need is in this folder. The upload key and its properties file are NOT here and never go into the
repo (they live in `.local/` of your main checkout and in `C:\Users\srini\nivasgo-signing\`; keep a second copy
somewhere safe, losing the upload key means a support request to Google to reset it).

Files built for this release (name = `nivasgo-<version>-<versionCode>`):

- `.local/release/nivasgo-1.0.0-1.aab` upload this to Play
- `.local/release/nivasgo-1.0.0-1.apk` install on your own phone first (`adb install -r`)
- Both point at QA (`https://qa.nivasgo.com`). For the real store release rebuild with the production address:
  `pnpm android:release play-aab --api=prod` and bump `versionCode` in `apps/mobile/app.json` (every upload needs a
  higher one).

## 0. Before you start (5 minutes)

1. Install the `.apk` on your phone and log in once (tenant search, then owner mode) so you know the build works.
2. The contact email for the store listing is `nivasgo.in@gmail.com` (Play shows it publicly; it must be a mailbox read daily).
3. Check https://nivasgo.com/delete-account and https://nivasgo.com/legal/privacy open in a private window without
   logging in. Both are web pages from this PR / main: the delete page only exists once this PR is deployed.

## 1. Create the app

Play Console, Create app.

- App name: `NivasGo: PG, Hostel, Co-living`
- Default language: English (India) en-IN
- App (not game), Free
- Accept the declarations (Developer Program Policies, US export laws).

## 2. Play App Signing with the upload key

- Setup, App integrity, App signing: choose "Use Google-generated key" (the default). Google keeps the app signing key;
  the key you hold is only the upload key.
- The first `.aab` you upload is checked against your upload certificate. If Play asks for the certificate: it
  is produced from the keystore with `keytool -list -v -keystore <your .jks>`; you never upload the .jks itself.

## 3. Store listing, per language

Main store listing, English (India): paste from `listing-en-IN.md` (name, short, full description).

- App icon: `icon-512.png`
- Feature graphic: `feature/en.png` (1024x500; one line of text in English)
- Phone screenshots (2 to 8): `captioned/en/` (all seven; the raw ones are in `screenshots/raw/en/`)
- Category: House & Home. Contact email `nivasgo.in@gmail.com`, website https://nivasgo.com, privacy policy https://nivasgo.com/legal/privacy.

Then Manage translations (or "Add languages"), add Telugu (te-IN) and Hindi (hi-IN): paste `listing-te-IN.md` and
`listing-hi-IN.md`, upload `captioned/te/` and `captioned/hi/` as that language's phone screenshots and `feature/te.png` /
`feature/hi.png` as its feature graphic (the app in those shots is switched to that language). The icon has no words: reuse it.

## 4. App content (Policy, App content)

Use `play-console-answers.md`, in this order:

1. Privacy policy: https://nivasgo.com/legal/privacy
2. Ads: No ads
3. App access: "All or some functionality is restricted". Add one set of instructions (see "App access" below).
4. Content rating: questionnaire answers in the file; save and apply.
5. Target audience: 18 and over only.
6. Data safety: fill the table from the file; the account deletion URL is https://nivasgo.com/delete-account.
7. Government apps: No. Financial features: follow the file. Health: No.
8. News app: No. Advertising ID: No (the app does not use it).

## App access (what to type, passwords only in the Play form)

- Tenant: "On the first screen choose Log in, then Create an account. Choose Looking for a place, enter any name, an
  email you can read, a 10-digit mobile number and a password of 8 or more characters, tick the terms. The home screen
  then works: search, open a listing, Schedule visit, Request to book."
- Owner: "Log in with the reviewer owner account below. Today, Residents, Payments and the Bed map are in the owner
  console: it opens from the Account tab, Owner mode." Create that reviewer account yourself on the environment the build
  points at (QA), give it a throw-away property with a few demo beds, and paste its email and password only into the
  Play Console form. Never use a real owner or a real resident's data.
- Note for reviewers: "Payments are made to the property owner by UPI; no real payment is needed to review."

## 5. Release: closed testing first

Testing, Closed testing, Create track (or use the default "Closed testing - Alpha").

1. Create new release. Upload `nivasgo-1.0.0-1.aab`.
2. Release name: `1.0.0 – First release` (Play fills the version in brackets itself).
3. Release notes (en-IN): "First release of NivasGo for Android." Add te-IN and hi-IN lines if you want:
   `<te-IN>మొదటి విడుదల.</te-IN>` `<hi-IN>पहला रिलीज़।</hi-IN>`.
4. Testers tab: create an email list (your test accounts' Google emails, up to 100) or a Google Group; add it to the
   track. Copy the opt-in link and send it to the testers.
5. Countries: India. Save, review the release, then "Start rollout to Closed testing". Review by Google usually takes
   a few days for a new app.

## 6. Production later

Personal developer accounts created after Nov 2023 must run a closed test with at least 12 testers for 14 days before
"Apply for production". Organisation accounts are exempt. Keep the closed track going; when Play unlocks Production,
promote the same release (or build with `--api=prod`, versionCode 2, and upload that).

## 7. After you upload

- Pre-launch report (Play runs the app on test phones): look at crashes, not at layout warnings.
- Push notifications work only in a build made with Firebase's `google-services.json` and with the API's
  `FCM_CREDENTIALS_JSON` set: see "Push notifications" in `docs/runbooks/android-release.md`. The files in this folder were
  built without them, so those builds show no alerts button; everything else works.
