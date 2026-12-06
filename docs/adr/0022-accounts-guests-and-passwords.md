# 0022 — Accounts: mobile codes, email + password, sign-up and guest requests

**Status:** Proposed (2026-12-01); amended 2026-12-05 (password login on mobile, below), PR #12 `feature/accounts-and-guest-requests`, labelled
`needs-srini-review`. Amends [0013](0013-authentication-and-roles.md) (login) for everything except
tokens, roles and TOTP.

## Amendment 2026-12-05: password login on mobile (Srini)

**Why.** Every mobile login cost an SMS (₹0.25 each on the DLT route), and people waited for codes. Srini
asked for passwords on the Mobile tab too, with codes kept only where they prove something.

**Log in** is still "Mobile | Email".

- **Mobile** is mobile + password (`POST /auth/password/login {phone, password}`). It sends no SMS.
  - "Use a code instead" is the old code login. It is the fallback, and the way in for a new number.
  - "Forgot password?" goes to the reset page.
- **Email** is unchanged: email + password.
- **Failures.** Anything wrong is the same 401 `login_failed` after the same work: an unknown number or
  email, a wrong password, no password set, or the cool-down. The screen says "Mobile number or password
  is incorrect" (or "Email or…").
- **Limits.** Per IP (`PASSWORD_LOGIN_PER_IP_HOURLY`) and per number or email
  (`PASSWORD_LOGIN_PER_ID_HOURLY`). After 5 failures for a number or email there is a 15-minute
  cool-down, with no permanent lockout. It is audited as `auth.password_cooldown`. An email cool-down
  also emails the owner, as before.
- **Hashing and rules** are unchanged: argon2id, NFKC, the offline common/breached list, and no personal
  words.

**Codes are only for:**

- the first check of a number (sign-up, guest requests);
- a password reset;
- changing the mobile or email;
- "Confirm it's you";
- an optional fallback at login.

**Sign-up** verifies the mobile with one code and sets a password in the same form. Owners must set one.
Tenants may skip it and keep logging in with codes. A password no longer needs an email; with an email
it is still required. "Finish creating your account" is the same.

**Existing users** without a password see "Set a password to log in faster" after logging in
(`Me.password_prompt`).

- "Set password" opens Account → Password. A fresh code login counts as "Confirm it's you", so this
  needs nothing more.
- "Not now" (`POST /me/password-prompt/dismiss`) hides it for 7 days, on every device.

**Forgot password, Mobile tab.**

- `POST /auth/password/forgot {phone}` sends a 6-digit code of the new purpose `reset`.
  - It goes only to an active account's own mobile, bound to that user.
  - The answer is always the same.
- `POST /auth/password/reset-code {phone, code, password}` sets the password.
  - The password rules are checked before the code is spent.
  - Every other session ends, the person is told, and this device is logged in.
  - The failed-password count for that number is cleared.
- A login code is not a reset code, and a reset code is not a login code.

**Guests** still give no password on the form and use one code. They now **stay signed in** on that
browser after the request (Srini, 2026-12-05: the confirmation must not ask them to log in; migration
039 removed the one-time guest tickets that 038 had added for this).

- Both guests and signed-in tenants land on Bookings & visits (`/bookings?sent=1&ref=…`), which shows
  what was sent (room, rent, move-in and booking amount, or the visit time), when the owner usually
  replies, and what happens next.
- An account with no password sees "Set a password to track this request" there. It uses the normal
  `POST /me/password`: the session was just confirmed with a code, so no other proof is needed.

**"New device logged in"** now goes by email (a verified one) and by push (if the app is signed in). It
goes by SMS → WhatsApp only when the account has neither, so a password login is never followed by an
SMS for a person who has email or the app.

**SMS counter.** `GET /admin/sms-usage` (admin console → "SMS sent", any platform role) shows SMS sent per
IST day and per message, at `SMS_COST_PAISE` each (default 25 = ₹0.25). It shows counts only: no numbers
and no text.

**Unchanged.** Platform and authority roles still need TOTP after any password, mobile or email; a
password alone never opens the admin console (tested). The admin console logs in with a code + TOTP.

## Context

Until now the only way in was a code to a mobile number, and a person had to log in before saving a
listing or sending a request. That loses people at the moment they are most interested.

The first version of this decision used codes for email too (no passwords anywhere). **Srini changed
it (2026-12-01): email login uses a password, mobile login uses a code.** His reasons:

- **Owners expect email + password.** PG owners run a business and use the owner console like other
  business software.
- **Indian users expect mobile codes.** Tenants, wardens and staff are used to logging in with a code
  sent to their phone.

So each channel works the way its users expect. The extra risk of storing passwords is handled by the
rules below: argon2id, a list of common passwords, a cool-down, resets that end every session, and no
password or hash ever logged or exported.

**Srini's review (2026-12-02) added step-up re-authentication**: a stolen session (a copied cookie or
refresh token) must not be able to take over an account. It also asked for NFKC-normalised passwords
(Telugu keyboards can produce different code points for the same text) and for the reset link's token
to stay out of referrers and the address bar.

## Decision

**Log in** (web `/login`, `/owner/login`, the app) offers "Mobile | Email".

- **Mobile.** A 6-digit code (SMS via DLT, WhatsApp fallback). Codes last 10 minutes; 5 wrong tries
  lock a code; only an HMAC is stored. Requests are rate-limited per phone and per IP. The request
  always answers "We've sent a code" and always sends it. A number with no account goes on to "Finish
  creating your account": a 15-minute one-time ticket (stored hashed), then a name, and optionally an
  email with a password.
- **Email.** Email + password. It works only for a **verified** email on an account that has a
  password set.
  - Anything wrong (unknown email, unverified email, no password, wrong password, cool-down) gets the
    same 401 "Email or password is incorrect" after the same work: an unknown email is checked
    against a dummy hash.
  - Rate-limited per IP.
  - After 5 failures for an email there is a 15-minute cool-down for that email, with the same message
    and no permanent lockout. The account's owner gets an email ("email login paused… reset your
    password") and the audit log records it.

**Passwords** (`app/security/passwords.py`).

- **Hashing.** argon2id (argon2-cffi). Parameters come from `ARGON2_TIME_COST`, `ARGON2_MEMORY_KIB` and
  `ARGON2_PARALLELISM`; tune them to ~100–250 ms per hash on the API box with
  `python -m scripts.tune_argon2`. A hash made with older parameters is replaced at the next login.
- **Rules.**
  - 8–128 characters, any characters (Telugu too), no composition rules.
  - Every password is NFKC-normalised before the policy check, hashing and verifying, so the same text
    typed in NFC or NFD (or with compatibility forms such as full-width Latin) is the same password.
  - Refused: common or breached passwords from an offline list, and the person's own email, mobile
    number or name. The list is bundled with the code: the 8+ character entries of the NCSC
    "100k most used passwords" list (SecLists, MIT licence). No external call is made.
  - The forms show a strength hint, never a meter that blocks.
- **Never exposed.** A password or hash is never logged, returned, audited or exported. The log
  filter redacts `*password` values and argon2 hashes as a safety net, and validation errors never
  echo submitted values.
- **Forgot password.**
  - The answer is always "If there's an account, we've sent a link".
  - The link carries a random 32-byte token, stored as SHA-256. It is single-use and lasts 30
    minutes. Requests are rate-limited per email and per IP.
  - The reset page is served with `Referrer-Policy: no-referrer` (so is `/verify-email`). The server
    never reads the token: the page takes it from the address bar, removes it with
    `history.replaceState` at once and keeps it in memory until submit.
  - Or: log in with a mobile code and set a password from Account.
- **Set, change or reset.**
  - Setting a first password or changing it needs "Confirm it's you" (below). A change can also give
    the current password or a code to the person's own mobile in the same step.
  - A reset or change ends every other session and its refresh tokens.
  - The person is told by SMS/WhatsApp and email, and `audit_log` records it.

**Sign up** (`/signup`, `/owner/signup` from "List your PG", the app).

- **The form.** Name, mobile (verified by code on the same screen), and email. A password is
  required whenever an email is given.
- **Tenants vs owners.** The email is optional for tenants. Owners must give email + password and
  continue straight to adding their PG.
- **An existing number** just logs in. Its name and verified email are never overwritten by a form.
  A password is added only if the account has none.
- **An email that already belongs to another account** is never revealed on screen. The page says
  "Check your email" either way. That inbox gets "You already have an account. Log in or reset your
  password", and nothing is attached to the new sign-up.
- **Owners' listings.** A listing goes live only when its business has an owner with a verified
  mobile and email. Publish reports `owner_email` as missing, and a trigger
  (`listing_needs_verified_owner`) refuses it in the database too.

**One account per person.**

- `users` keeps exactly one verified mobile and at most one verified email (unique index).
- **Unverified emails.** An email typed on a form is saved unverified, with a code + one-time link (24
  hours) sent to it. An unverified email never logs anyone in and never receives request updates.
- **One code path.** There is no separate guest or sign-up table; every path uses `app/accounts.py`.

**Guest requests** (unchanged by the password decision).

- **Choice.** On Schedule visit / Request to book, a visitor chooses "Log in" or "Continue as guest".
- **Form.** Name, mobile and email (all required), the mobile code on the same screen, and no
  password.
- **Account.** The verified mobile gets a tenant account, or the existing one is used.
- **Session.** Since 2026-12-05 the guest stays signed in after the request (see the amendment above);
  before that the session was ended at once and the page said to log in with the number.
- **Updates.** SMS and email updates link to the request (`/bookings?id=…`), and viewing it needs a
  login.

**Public without login.** Search, listings, the map, photos, visit times and reviews were already
public. The shortlist now works without login too: it is kept on the device and merged into the
account at login (`POST /me/shortlist/merge`).

**Changing contact details.**

- A code goes to the new mobile or email (an email also gets a link), and nothing changes until it
  is verified.
- A change (a new mobile, or a new email replacing a verified one) needs "Confirm it's you", ends
  every other session, tells the old one and is audited. A verify link keeps the session that asked
  for the change.
- **Add email** asks for a password too when the account has none (and so needs "Confirm it's you").
- Sign-up, guest and owner onboarding forms only ever add a **first** email; they never start a change
  of a verified one.
- Taking an address or number another account has verified is refused, but only after the code
  proves control of it.

**Step-up re-authentication, "Confirm it's you"** (`app/security/reauth.py`).

- **What needs it.** Changing the mobile number; adding or changing an email when the account already
  has a verified one; setting the first password; changing the password; the self-service erasure
  request.
- **The rule.** The session must have proved its user in the last **10 minutes**
  (`auth_sessions.reauth_at`). Logging in counts, so a fresh login goes straight through. Otherwise the
  API answers 403 `reauth_required`.
- **How.** `POST /me/reauth` with the current password, or with a code from `POST /me/reauth/code`.
  That code goes to the account's **current** mobile; the number is never taken from the request.
  It has its own purpose (`reauth`) and is bound to the user, so a login code or a code proving a new
  number never counts.
- **Limits and audit.** 5 attempts per user per 15 minutes, plus a per-IP limit. Every success
  (`auth.reauth`) and failure (`auth.reauth_failed`) is audited with the method, never the password or
  code.
- **Apps.** The web and the app show "Confirm it's you" (password, or a code to my mobile) when the
  API answers `reauth_required`, then retry the action.

**Unchanged.**

- Platform and authority roles need TOTP in the session after a password or a mobile code. A password
  alone never opens the admin console; this is tested.
- The admin console never creates accounts and keeps its strict cookie.
- Tokens, refresh rotation and role grants are as in ADR 0013.

## Consequences

- **A new dependency.** argon2-cffi; ARGON2_* must be tuned on the production box.
- **Breach notification.** We now hold password hashes. A leak would be a reportable breach, though
  argon2id with tuned parameters makes the hashes expensive to crack.
- **Templates to register.**
  - SES (no registration): `account.verify_email`, `account.exists`, `account.password_reset`,
    `account.login_cooldown`, `account.email_changed`.
  - DLT + WhatsApp: `account.phone_changed`, `account.password_changed` and `account.password_set`.
    Amended 2026-12-05: the password notices (a first password too, except at sign-up) go by verified
    email and app push; SMS (WhatsApp fallback) only when the account has neither (`devices.tell_account`).
  - The OTP text now says 10 minutes. The 9 tenant request updates gained a `{link}` variable and
    must be registered again.
- **Erasure** deletes the password hash, reset tokens, email codes, verify links and signup tickets,
  and clears the verified email. The data export never includes the hash.
- **Admin lookup** by exact email as well as exact phone (both logged).
- **A stolen session** can still read what the account can read, until it expires or is revoked. It
  cannot change the mobile, the email or the password, or ask for erasure, without the password or the
  account's phone. Changing any of these logs out every other device.
- **Friction.** Someone who logged in more than 10 minutes ago is asked to confirm before these
  changes; in practice that is once per visit to the Account page.
