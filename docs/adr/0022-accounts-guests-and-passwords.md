# 0022 — Accounts without passwords: email login, sign-up and guest requests

**Status:** Proposed (2026-12-01), PR `feature/accounts-and-guest-requests`, labelled `needs-srini-review`.
Amends [0013](0013-authentication-and-roles.md) (login) for everything except tokens, roles and TOTP.

## Context

Until now the only way in was a code to a mobile number, and a person had to log in before saving a
listing or sending a request. That loses people at the moment they are most interested, and some
people (especially owners) prefer to use email. We still do not want passwords:

- People reuse them, and a leaked password database is a breach we would have to report.
- Most tenants and owners already prove who they are with their phone every day.
- A code sent to a phone or an inbox is as strong as the usual "forgot password" link, which is what a
  password would fall back to anyway.

## Decision

**No passwords.** Every way in is a 6-digit code to a mobile (SMS via DLT, WhatsApp fallback) or to an
email address (SES, through the outbox):

- Codes last 10 minutes; 5 wrong tries lock a code; a new request replaces the old one.
- Only an HMAC is stored (the existing OTP hashing).
- Requests are rate-limited per phone, per email and per IP.

**One account per person.**

- `users` keeps exactly one verified mobile (unique, as before) and at most one verified email (a
  unique index on verified emails).
- An email typed on a form is saved **unverified**, with a code and a one-time link (24 hours) sent to
  it. An unverified email never logs anyone in and never receives request updates, because it may not
  be that person's. When someone proves an address, unverified copies on other accounts are cleared.
- There is no separate guest or sign-up table. Every path (log in, sign up, guest request, finish
  creating an account) calls the same functions in `app/accounts.py`.

**Log in** (web `/login`, `/owner/login`, the app) offers "Mobile | Email".

- **Same answer either way.** The code request always answers "We've sent a code" and always sends it,
  whether or not an account exists, so the response cannot be used to find out who has an account.
- **Email needs a verified address.** Email login works only for an address verified on an account.
- **No account yet:** "Finish creating your account", with a 15-minute one-time ticket (only its hash
  is stored). The person gives a name. If they started from an email, they also give a mobile and its
  code. If that mobile already has an account, they are logged into it, and the email is added to it.
- **Existing accounts:** whether an account exists is revealed only after the code has been
  verified, that is, only to someone who controls that phone or inbox.

**Sign up** (`/signup`, `/owner/signup` from "List your PG", the app) asks for name, mobile and email.

- The mobile is verified with a code on the same screen.
- A number that already has an account just logs in. Its name and verified email are never
  overwritten by a form.
- Tenants may verify their email later. Owners give one and continue straight to adding their PG.
- **A listing goes live only when its business has an owner with a verified mobile and email.** Publish
  reports `owner_email` as missing, and a trigger (`listing_needs_verified_owner`) refuses it in the
  database too.

**Guest requests.** On Schedule visit / Request to book, a person who is not logged in chooses "Log in"
or "Continue as guest". The guest form asks for name, mobile and email (all required), and the code to
the mobile is entered on the same screen.

- **The account.** Behind the scenes the verified mobile gets a tenant account, or the existing
  account for that number is used.
- **The session.** The request is sent with a session that is ended at once, so a shared computer
  keeps nothing. The page says: "Your requests are saved to +91 XXXXX X1234. Log in with this number
  any time to track them."
- **Updates.** SMS and email updates carry a link to the request (`/bookings?id=…`), which needs a
  login. The URL holds no personal data.

**Public without login.** Search, listings, the map, photos, visit times and reviews were already
public. The shortlist now works without login too: it is kept on the device (browser storage, or the
app's secure store) and merged into the account at login (`POST /me/shortlist/merge`).

**Changing contact details.**

- A code goes to the new mobile or email (for an email, with a link too), bound to the signed-in user.
- Nothing changes until it is verified.
- The old mobile or email is told about the change, and `audit_log` records it.
- Taking an address or number another account has verified is refused, but only after the code
  proves control of it.

**Unchanged.**

- Platform and authority roles still need TOTP in the session, whichever way they logged in (tested
  with email login).
- The admin console never creates accounts, and keeps its strict cookie.
- Tokens, refresh rotation and role grants are as in ADR 0013.

## Consequences

- **More templates to register.** New messages: `auth.email_code`, `account.verify_email`,
  `account.email_changed` (SES) and `account.phone_changed` (DLT + WhatsApp). The tenant request
  updates gained a `{link}` variable, so their DLT and WhatsApp templates must be registered again
  with the URL variable. The OTP text now says 10 minutes.
- **Erasure goes further.** It also deletes email codes, verify links and signup tickets, and clears
  the verified email.
- **Admin lookup.** Admins can find a person by exact email as well as exact phone; both are logged.
- **Email abuse risk.** Anyone can make us send a code to any email address. The per-email (3 per 15
  minutes, 10 per day) and per-IP limits bound this; SES bounces and complaints feed the existing
  suppression list.
- **Guests still give consent.** A guest who already has an account under a different, verified email
  keeps that email. The address typed on the guest form gets a code and link, as a change they can
  confirm. Guests accept the terms with a checkbox, just as sign-up does.
