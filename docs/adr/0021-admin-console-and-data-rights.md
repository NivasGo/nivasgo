# 0021 — Admin console, data rights (DPDP) and disputes

**Status:** Proposed (2026-12-01), part of the phase 8 PR labelled `needs-srini-review`.

## Context

The team needs one place to:

- verify documents and moderate listings, photos and reviews;
- answer tenants' problems and run finance;
- watch integrations and switch features off in an incident.

The DPDP Act also gives every person a right to a copy of their data and to erasure. The console
reads personal data, so it needs the same discipline as the rest of the platform: least privilege,
logging, and no browsing.

## Decision

**Roles.** Every console endpoint declares its platform roles. Platform roles always need TOTP in
the session. The UI shows only the sections a person's roles open, and the API enforces the same
rules.

| Area                                                         | platform_admin | support | finance  | moderator |
| ------------------------------------------------------------ | -------------- | ------- | -------- | --------- |
| Overview, feature switches (view)                            | ✓              | ✓       | ✓        | ✓         |
| Verification, integrations, audit log, switches (change)     | ✓              |         |          |           |
| Listings, photos, reviews                                    | ✓              |         |          | ✓         |
| Disputes, templates, user lookup, record a data request      | ✓              | ✓       |          |           |
| Bookings list; cancel an unpaid booking                      | ✓              | ✓       | ✓ (list) |           |
| Cancel a booking whose booking amount is paid (refund)       | ✓              |         | ✓        |           |
| Download someone's data, carry out an erasure, block a login | ✓              |         |          |           |
| Payments, reconciliation, payout accounts, platform fee view | ✓              |         | ✓        |           |

**Personal data in the console.**

- A person is found only by their **exact phone number**. There is no list of users and no partial
  search.
- Every lookup and every read of tenant names (booking and dispute lists) writes an audit row.
- A copy of someone else's data can only be downloaded against their **open data request**. A
  request that arrives by email or letter is recorded by support with **how the requester's identity
  was confirmed** (required, 5–300 characters). Only a platform admin downloads; the audit row
  carries the request id, and downloading closes an export request. There is no export "with a
  reason" outside a request.
- The audit log viewer logs its own use.
- Payment lists show amounts, references and statuses only, never payer details.
- A test message from the Integrations page goes only to the signed-in admin's own phone, email or
  app. No form accepts another number.

**Decisions always carry a reason**, and the affected person is told:

- a rejected compliance document: the owner, by SMS/WhatsApp/email, and on the compliance page;
- a suspended listing: the owner, and on the listing editor;
- a resolved dispute: the tenant;
- a closed data request: the requester.

A rejected document never counts towards the Safe Stay badge; the `compliance_status` view ignores
it. A document cannot be both verified and rejected (CHECK).

**Suspension uses the database.** A CHECK forbids a property that is both suspended and listed.
Every public query that already filters on `listed` therefore hides suspended properties with no
other change, and an owner cannot relist one.

**Feature switches** (`feature_flags`):

- `bookings.requests`, `reviews.writing` and `payments.online` pause new requests, new reviews and
  online payments platform-wide.
- A missing flag counts as on, so a switch cannot turn something off by accident.
- Changes need a reason and are audited.

**Data rights.**

- **Copy (export).** Self-service from the tenant's account page: one JSON file with everything
  NivasGo holds as the platform. Each download is recorded as a completed data request and audited;
  at most 5 downloads per person per day. A request made outside the app follows the rule above.
- **Erasure.** The tenant asks; a platform admin carries it out within 30 days (`due_by`; **to
  confirm with counsel**: the DPDP Rules say "reasonable time", and 30 days is our assumption). It is
  blocked while the person has an open visit, booking, payment, dispute, or an owner/staff/platform
  role.
  - **Erased:** name, phone, email, push tokens, preferences, sessions and OTP codes, shortlist; the
    text, photos and display name of their reviews; the details they shared with owners on
    bookings; notes on visits; and the addresses and variables of messages sent to them.
  - **Kept**, as the law requires and as the requester is told: payment and invoice records (tax
    law), the audit log, and the PG's own resident register (police rules; the PG is responsible
    for it).
  - The `users` row stays with no personal data (CHECKs enforce it), so ledger and audit references
    remain valid. Logging in again with the same phone creates a fresh, empty account.
- The last message (the outcome) is still delivered. The cleanup job scrubs its address once it
  has been sent.

**Disputes.**

- A tenant reports a problem with one of their bookings, choosing a kind: booking amount, refund,
  PG not as listed, conduct, or other. Only one report can be open per booking.
- Support answers with a resolution the tenant sees.
- Support can cancel an open, **unpaid** booking with a reason. If a booking amount is paid, or a
  payment for it is still in progress (anything that would lead to a refund), only finance or a
  platform admin can cancel it; the amount is then refunded through the existing refund path.

## Consequences

- Compliance verification compares fields by eye: the owner's entries next to the private file
  (link valid 5 minutes, logged). Reading fields from the document automatically (OCR) is later
  work.
- Erasure of an owner or staff member needs their roles removed first. Erasure of an operator's
  business records is out of scope; operators close their account through support.
- Authority access (phase 9) adds its own section; the console's role table grows with it.
