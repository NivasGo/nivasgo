# 0022 — Accounts: mobile codes, email + password, sign-up and guest requests

**Status:** Proposed (2026-12-01), PR #12 `feature/accounts-and-guest-requests`, labelled
`needs-srini-review`. Amends [0013](0013-authentication-and-roles.md) (login) for everything except
tokens, roles and TOTP.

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
  - Or: log in with a mobile code and set a password from Account.
- **Set, change or reset.**
  - Setting a first password needs only the logged-in session.
  - Changing it needs the current password or a fresh code to the person's own mobile.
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
- **Session.** The request is sent with a session that is ended at once. The page says: "Your
  requests are saved to +91 XXXXX X1234. Log in with this number any time to track them."
- **Updates.** SMS and email updates link to the request (`/bookings?id=…`), and viewing it needs a
  login.

**Public without login.** Search, listings, the map, photos, visit times and reviews were already
public. The shortlist now works without login too: it is kept on the device and merged into the
account at login (`POST /me/shortlist/merge`).

**Changing contact details.**

- A code goes to the new mobile or email (an email also gets a link), and nothing changes until it
  is verified.
- The old one is told, and the change is audited.
- **Add email** asks for a password too when the account has none.
- Taking an address or number another account has verified is refused, but only after the code
  proves control of it.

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
  - DLT + WhatsApp: `account.phone_changed` and `account.password_changed` (also sent by email).
  - The OTP text now says 10 minutes. The 9 tenant request updates gained a `{link}` variable and
    must be registered again.
- **Erasure** deletes the password hash, reset tokens, email codes, verify links and signup tickets,
  and clears the verified email. The data export never includes the hash.
- **Admin lookup** by exact email as well as exact phone (both logged).
- **Setting a first password** from a logged-in session needs no re-authentication. Someone with a
  stolen session could therefore set one, but email login also needs a verified email. Adding or
  changing an email sends a code to it and tells the old address.
