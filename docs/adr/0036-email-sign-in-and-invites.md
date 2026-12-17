# 0036: Email + password sign-in; residents and team join by invite link

Status: accepted (Srini, 2026-12-17). Supersedes the mobile-first parts of [0022](0022-accounts-and-guest-requests.md)
until SMS (DLT) is approved; amends [0013](0013-authentication-and-roles.md) (login only; roles, tokens and TOTP stay).

## Context

Every way in today rests on an SMS code: sign-up, mobile login, guest requests, the phone password reset, team
logins and the link between a tenant account and the resident record an owner typed (matched by verified mobile).
DLT registration is not approved yet, so QA has no SMS, nobody can sign in there, and PROD could not launch.

## Decision

1. **Email is the identity.** Every role signs in with email + password (argon2id, the existing rules and limits).
   Email is unique across accounts (case-folded). The mobile number stays everywhere it is today (sign-up, residents,
   team, contact details) but is not used to sign in or to prove who someone is until SMS verification returns.
   - `users.phone` becomes an unverified contact (not unique, nullable for old rows only). `users.phone_verified_at`
     records numbers proven by a code before this change (every existing account) and, later, by SMS again.
     Uniqueness holds only among verified numbers.
2. **One setting, `MOBILE_LOGIN_ENABLED` (default `false`)**, gates everything that needs an SMS: mobile login (code
   and mobile + password), mobile sign-up, the phone password reset, "Confirm it's you" by SMS, guest SMS codes.
   Off: hidden in web and app, refused by the API (`mobile_login_off`). It turns on when DLT is approved.
3. **Admin console: email + password only.** Mobile login is removed from admin completely (code, routes, UI,
   tests), not behind the setting. TOTP stays required for platform and authority roles in production;
   `TOTP_REQUIRED=false` keeps it off on local and QA for every role.
4. **Sign-up:** name, email, password, mobile (contact only, not verified, not for login), terms. Owners also give
   "Property name or legal name", used as the business name when they list their first property. The account
   signs in at once.
   - Sign-up with an email that already has an account answers exactly as a new sign-up does and emails that
     address "You already have an account".
   - Trade-off, stated plainly: because a new account signs in at once, the person signing up learns that the
     address had no account (an existing one gets "check your email" instead). Sign-up can therefore be used to
     test whether an address is registered. We accept that for a simpler first run (Srini's spec, 17 Dec 2026)
     and limit it with the per-IP and per-email sign-up limits. Turnstile is wired only on the web's public forms
     today; adding it to sign-up needs a widget in the app too, so it is a follow-up, not part of this change.
   - Anyone can type any address at sign-up, so an unverified email proves nothing: no role is granted to such an
     account (`scripts/bootstrap.py` refuses), and when a guest-request link later proves that inbox, the inbox
     takes the account over as in a password reset (password cleared, every session ended, the typed mobile no
     longer counts, a set-password link emailed; audited `account.claimed_by_inbox`). The verify-email message
     tells anyone who did not sign up not to open the link.
5. **Email verification by link:** single use, 32 random bytes, only a SHA-256 stored, 24 h, "Resend link"
   (rate-limited). Until verified a person can sign in and browse, but a tenant cannot Request to book or
   Schedule visit and an owner cannot publish a property; the API answers `email_not_verified` and the screen
   says why, with Resend link. Password reset is by emailed link only (30 minutes, as today).
6. **Guest requests** (Schedule visit / Request to book without an account): name, email, mobile; the request
   waits until the guest opens the emailed link, which confirms it (same token rules, 24 h).
7. **Invite links** replace mobile matching for residents and team:
   - The owner (or warden, for residents) taps **Invite to app** on a resident, or on a warden/staff member added
     by name + mobile as today. NivasGo makes a one-time link + QR: 32 random bytes, hash stored, 7 days, single use,
     revocable, one live invite per person (a new one revokes the old).
   - The owner shares it from their own WhatsApp (a `wa.me` share with prefilled en/te text) or the person scans
     the QR. NivasGo sends nothing.
   - Opening it: sign up or sign in with email + password, then the account is linked: a resident invite sets
     `residents.user_id`; a team invite creates the role grant it carries (same permissions as today; staff still
     see first names only).
   - The link page shows only the property's public name and the role; no personal data. Audited:
     `invite.create`, `invite.revoke`, `invite.accept`.
8. **Resident data belongs to a tenant account** when `residents.user_id` is that account, or (accounts from before
   this change) when the account's mobile is verified and equals the resident's. A typed, unverified mobile never
   links anything.

## Consequences

- QA and PROD can launch on email (SES) alone; SMS becomes an add-on when DLT is approved.
- Email deliverability now gates sign-up: SES production access is required before PROD.
- Accounts with no email (demo data only; QA and PROD have no real users yet) cannot sign in while the setting is
  off; the seed gives demo accounts emails. Old accounts keep their verified mobiles and resident links.
- Moving residents in, consent codes and other SMS-only steps are listed in the QA audit
  (docs/qa/2026-12-17-qa-auth/AUDIT.md) with how each works until SMS returns.
- Turning mobile login back on is a setting plus a review of the phone-uniqueness rule for numbers verified later.
