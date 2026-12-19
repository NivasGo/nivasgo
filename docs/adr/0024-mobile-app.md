# 0024 — Mobile app: session on the device, push, deep links, offline owner actions, EAS builds

**Status:** Proposed (2026-12-02), phase 10 PR `feature/phase-10-mobile`, labelled `needs-srini-review`
(auth/session on device).

## Context

The phone app (Expo, one app with a tenant mode and an owner mode) had search, listings, requests and
the owner inbox. Phase 10 completes it:

- every earlier flow on the phone;
- real push notifications;
- links that open the app;
- owner actions that work with a weak signal (many PGs have poor reception on lower floors);
- build profiles for the stores.

Each of these touches the session or personal data on a device someone may lose, share or sell.

## Decision

**Session on the device.**

- The refresh token lives in the OS keychain/keystore (expo-secure-store, `WHEN_UNLOCKED_THIS_DEVICE_ONLY`).
  The 15-minute access token lives only in memory. The last `/me` is kept beside the refresh token, so an
  owner who opens the app with no network still sees owner mode. Logout removes all three.
- **One refresh at a time.** Parallel calls that find the access token expired share one rotation.
  Rotating the same refresh token twice is what token theft looks like (ADR 0013): it would end the
  session.
- **No network is not a logout.** Only a refusal from the API ends the session on the phone.
- People who work for more than one operator send `X-Operator-Id` for the PG they chose.
- **Logout runs hooks first.** It unregisters this phone's push token and discards the offline queue
  and its photos, after warning if actions are still waiting. Then it ends the session on the server.

**Push (Firebase Cloud Messaging, direct; changed 2026-12-19 from the Expo push service, which needs an Expo account).**

- The app registers its native FCM token; the API's FCM HTTP v1 adapter (`app/notifications/fcm.py`, `PUSH_ADAPTER=fcm`)
  sends with a service-account key from `FCM_CREDENTIALS_JSON`. The channel is still named `push_expo` in the database
  and templates (renaming an enum value buys nothing).

- **The token belongs to a session.** `push_tokens.session_id` is set at `POST /v1/me/push-tokens`.
  Delivery reads the `live_push_tokens` view: the token is not revoked, and its session is neither
  revoked nor expired.
  - So pushes stop when the session ends: logout, other sessions ended after a mobile or email change
    (ADR 0022), a revoked role, or expiry.
  - A CHECK refuses a live token without a session. Tokens registered before this migration are retired;
    the app registers again at its next start.
- `POST /v1/me/push-tokens/unregister` stops pushes to this phone for your account only.
- Expo's `DeviceNotRegistered` revokes the token; no retry.
- **Every visit and booking event also goes as a push** (`push_expo` templates, en/te) when the person is
  signed in to the app. It is in addition to SMS → WhatsApp → email, never instead, because a push can be
  missed.
- **Pushes are generic, because they show on the lock screen.** Each template has its own `push` text
  (`PUSH_*` in the catalog), for example "New request to book. Open NivasGo to reply." Title "NivasGo".
  - No PG name, address, amount, time, resident or tenant name, or phone number.
  - The only variable is the link, and it is not in the text. The details show in the app once opened.
  - A test renders every push-capable template with nothing but the link.
- **The payload carries the event key and, if the message has one, its web link**, and no personal data.
  The push's outbox row stores only that link.
- **The app asks for permission only when the person taps "Get alerts on this phone".** If permission
  was already granted, it registers silently after login.

**Deep links.**

- `nivasgo://…`, and `https://<web domain>/…` for listings, Bookings & visits, owner screens, reviews
  and account, open the matching screen (`apps/mobile/src/links.ts`, unit-tested).
  - Only known paths with well-formed ids are mapped.
  - Links to other hosts are never followed.
  - A tapped push uses the same mapping.
- **Android App Links and iOS universal links** are declared for the web domain in `app.config.ts`. The
  web serves `/.well-known/assetlinks.json` (`ANDROID_CERT_SHA256`) and `apple-app-site-association`
  (`APPLE_TEAM_ID`), and a 404 until those are set.
- **`/payment/*` is not claimed**, so the checkout stays in the browser.
- **Pay links (`/pay/<token>`) are claimed** (Srini, 2026-12-13). A resident's rent or deposit link from SMS or
  WhatsApp opens the app's pay screen when the app is installed, and the web page otherwise. The web page uses the
  link's `?lang=` (the resident's language from move-in) unless the visitor already chose a language.
  - **No second login for that payment.** The link's token is the credential, for that one payment only (its stay,
    payment type and amount). It is 128 random bits, stored only as a hash, and ends when the link is paid, expires
    (`PAY_LINK_DAYS`) or is replaced. A PY- reference alone opens nothing.
  - With the token, anyone holding it can see the owner's UPI ID for that payment and say "I've paid". The owner
    still confirms Received before anything counts as paid.
  - Pay online from the app opens the web pay page in an in-app browser tab, so the link doesn't loop back into
    the app.

**Payments from the app.**

- The app starts the booking-amount payment with the API (ADR 0019, split settlement). It then opens the
  web's `/payment/<ref>/checkout` in an in-app browser, with the gateway values (no secrets) in the URL
  fragment, which is never sent to a server.
- The return page links back with `nivasgo://payment/<ref>`.
- The app waits for the webhook's outcome, as the web does.

**Offline queue (owner actions).**

- **Six actions are queued when the phone is offline:**
  1. rent received by hand;
  2. police verification status;
  3. a resident's notice;
  4. confirming availability;
  5. booking amount received;
  6. the weekly CCTV check, with its photo kept in the app's own storage until uploaded.
- Everything else needs the network (consent codes, move-in, move-out, payments, reviews).
- Each queued action carries an `Idempotency-Key` (a UUID).
  - The API (`app/idempotency.py`, table `idempotency_keys`) runs a key once and returns the stored
    response for a repeat.
  - The same key with a different request gets 422 `idempotency_key_reused`.
  - Two requests with one key at the same moment are serialised by an advisory lock.
  - Keys are kept 7 days and deleted with the account.
- **Sending order.** Items go oldest first.
  - A network problem stops the round, keeping the order.
  - An API refusal (4xx) keeps the item as failed, with its reason, until the owner dismisses it.
  - Nothing is dropped silently.
  - An item older than 6 days is not replayed (`queue_too_old`), because the API would no longer know
    its key.
- **Storage, encrypted.** The queue is stored per account in AsyncStorage as AES-256-GCM ciphertext
  (`src/vault-core.ts`, `@noble/ciphers`).
  - The key is 32 random bytes made once per install and kept in expo-secure-store, "this device only".
  - Each write has a fresh nonce; the storage name is the associated data.
  - Queued CCTV photos are encrypted with the same key; a plain copy exists only for the upload.
  - Anything that does not open (another key after a reinstall or restore, a change) is dropped, never read.
  - Labels hold room and bed, never a resident's name.
- **Backups.** Android auto-backup is off (`allowBackup: false`). AsyncStorage is excluded from iCloud
  backup (`RCTAsyncStorageExcludeFromBackup`). The photo folder can be in an iCloud backup, but only as
  ciphertext whose key never leaves the phone.
- **Cleared on any end of the session the app learns of:** logout, a refresh the API refuses (revoked,
  expired or reused), and the account losing its owner/warden role on a `/me` update.

**Roles in owner mode.**

- Owners and wardens get Today, Requests, Beds, Pending rent and More.
- Staff get the bed map only, with first names (CLAUDE.md).
- The API still decides every access (404 for another operator).

**Builds (EAS).** `eas.json` has three profiles:

- `development`: development client, internal APK;
- `preview`: internal APK;
- `production`: store builds, auto-incremented.

Each selects an EAS environment whose variables are set on expo.dev (`EXPO_PUBLIC_API_URL`,
`EXPO_PUBLIC_WEB_URL`). `APP_VARIANT` gives non-production builds their own app id and
name. Pushes need a development or store build made with Firebase's `google-services.json`: Expo Go cannot receive them on Android.

## Consequences

- **Paid steps, not done.** EAS builds, an Apple developer account and a Play developer account are paid
  or account-bound; they are listed in the go-live config, not set up.
- **What stays on a phone.**
  - In the keychain: the refresh token and `/me` (name, phone, email).
  - In app storage, encrypted: the owner's queued actions (ids, amounts, dates) and CCTV photos until
    they are sent.
  - All are removed at logout, when the API refuses the session, or when the owner/warden role goes.
- **Fallbacks.** Documents, listing and photos, rooms, team, reports and exports stay on the web console.
  The app opens it in the browser.
- **Not tested on real devices in CI.**
  - Unit tests cover deep links, the queue and money parsing.
  - API tests cover push tokens, push delivery and idempotency.
  - Screens are typechecked and linted.
  - A device check is in the runbook.
