# 0037: Move-in consent without SMS

Status: accepted (Srini, 2026-12-17). Amends [0018](0018-owner-console-consent-and-exports.md): the consent code stays,
but only while SMS is on, and a move-in no longer waits for it.

## Context

Since 0018 a move-in needed a 6-digit consent code sent by SMS to the resident. SMS is off until DLT approval
(`MOBILE_LOGIN_ENABLED`, [0036](0036-email-sign-in-and-invites.md)), so nobody could move in on QA.

## Decision

Srini: "move-in consent via the invite link (version + timestamp); fallback: owner ticks 'consent given on paper' +
uploads a photo of the signed form (private docs bucket); never blocks move-in."

- `residents.consent_method` is `otp`, `legacy`, `paper`, `invite_link` or `pending` (migration 084). The database
  enforces the shape: every method but `pending` has `consent_version` and `consent_at`; `pending` has neither;
  `paper` (and only `paper`) has `consent_upload_id`, the photo of the signed form.
- `POST /v1/stays/move-in` records one of: a verified code (`consent_challenge_id`, and `POST /v1/move-in/consent`
  answers 403 `mobile_login_off` while SMS is off); a paper form (`consent_upload_id`, a completed upload of purpose
  `consent_form` for the bed's property); or neither, and consent is `pending`. `consent_given` says a proof is sent
  (true with exactly one proof, false with none). A returning resident moved in without a proof keeps the consent
  they gave before.
- The signed form is a private upload (docs bucket, random key, EXIF stripped, re-encoded like other photographed
  documents) read only through `GET /v1/files/{id}` (owner and wardens: `residents.read`; audited `file.read`).
  `POST /v1/stays/{stay_id}/consent/paper` records it later for a pending resident (409 `consent_already_given`
  otherwise).
- The resident invite link shows the privacy notice summary while consent is pending (`consent_needed`); accepting
  needs `agree_to_privacy_notice: true` (422 `invite_consent_required`) and records `invite_link` with the current
  notice version (`PRIVACY_NOTICE_VERSION`) and the time. A resident already on the app (moved in from a booking)
  whose consent is pending can still be sent an invite; the same account accepts it.
- Every consent recorded writes `consent.record` to `audit_log` (method, notice version, stay/upload ids; no
  personal data). The owner sees "Consent pending" on the resident list and panel with what to do.

## Consequences

- Residents can be moved in on QA and PROD before DLT approval; their consent is pending until they accept the
  invite or the owner records the paper form.
- A pending resident's data is held under the owner's legitimate use (the register the law requires) until they
  agree; the badge keeps the gap visible.
- Signed forms are deleted with the resident's register data when it is anonymised after the retention period.
- Invite-link consent rests on who holds the link: whoever opens it, signed in with any email account, agrees "as the
  resident". The owner shares it with the resident (wa.me or QR); the audit row records which account agreed. A paper
  form or (after DLT) a code to the resident's own phone is stronger proof.
- A paper form uploaded but never attached to a move-in stays in the docs bucket until a cleanup job exists (follow-up).
