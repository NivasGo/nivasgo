# 0018 — Owner console: resident consent by code, exports and team visibility

**Status:** Proposed (2026-12-02), part of the phase 5 PR labelled `needs-srini-review`. Amended by
[0037](0037-move-in-consent-without-sms.md): the code is used only while SMS is on; a move-in never waits for consent.

## Context

The owner console records residents: name, phone, masked ID, address and emergency contact. The DPDP
Act needs consent from the person whose data it is. Until now the owner ticked "resident accepted
the privacy notice", which proves nothing. Police stations also ask PGs for a printed resident
register (Telugu or English), and owners want a rent roll. Owners add wardens and staff by phone
number and need to see who is on their team without showing more personal data than necessary.

## Decision

**Consent is confirmed by a code sent to the resident's own phone.** `POST /v1/move-in/consent`
sends a 6-digit code (`resident.consent_code`, SMS then WhatsApp, urgent, sensitive) with the privacy
notice version. The code is stored only as an HMAC. It expires after 15 minutes and allows 5
attempts. Once verified, the challenge can be used once within 30 minutes. `POST /v1/move-ins`
requires a verified challenge for the same phone and operator. `residents.consent_method` is `otp`,
or `legacy` for rows created before this change, and `consent_challenge_id` links to the proof. The
owner never sees the code.

**Move-in can complete a confirmed booking.** It must be the same bed. In one transaction the stay
is inserted, the hold is released (`moved_in`), and the booking moves to Moved in with its `stay_id`.

**PDFs are rendered on the server with WeasyPrint.** It needs Pango/HarfBuzz and `fonts-noto-core`
for Telugu, all in the API image and the CI job. That is a system dependency, not a service, and has
no cost. Every export is audit-logged and served `no-store` through the web app with the owner's
session. Labels come from `app/pdf_text.py` (en/te) and are listed in `REVIEW-te.md`.

**Team listings show the name and the last 4 digits of the mobile number**, never the full number.
Only an owner (for their operator) or a platform admin can list grants. A removal needs a reason
(audited), and access ends on the next request because grants are read per request.

**Deduction photos** use a new upload purpose `deduction_photo` (private bucket). They are attached
to the ledger deduction entry (`evidence_upload_id`), so a resident disputing a deduction can be
shown the evidence.

## Consequences

- Move-in needs the resident present with their phone. If messaging is down, move-in waits. The UI
  says why, and the outbox records the failed delivery.
- Stays created before migration 013 keep `consent_method = 'legacy'`.
- Register column order must be confirmed with the local police station's Form A before go-live.
