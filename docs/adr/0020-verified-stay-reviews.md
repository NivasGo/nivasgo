# 0020 — Verified-stay reviews

**Status:** Proposed (2026-12-02), part of the phase 7 PR labelled `needs-srini-review`.

## Context

Tenants choose a PG largely on trust. Fake or hostile reviews hurt both tenants and owners.
Reviews also contain personal data: who wrote one, and what they say about other people.

## Decision

**Only real residents can review.**

- A review belongs to exactly one stay.
- The writer is the signed-in user whose phone is the resident's phone on that stay.
- Eligibility starts after 30 days or at move-out, and ends 12 months after moving out.
- There is one review per stay (a unique index).
- The checks run in the API; the database guarantees one review per stay.

**Moderated before publishing.**

- New reviews are `pending` until a moderator (`moderator` or `platform_admin`, TOTP) publishes or
  rejects them.
- Rejecting or removing a review needs a reason, and the author is told it.
- Owners cannot edit or delete reviews. They can post one public reply, and they can flag a review
  for a second look; it stays up meanwhile.
- Authors can withdraw their own review at any time.
- Every decision is audit-logged.

**Minimal personal data.**

- Readers see only `first name · occupation`, fixed when the review is written, plus how long the
  author stayed.
- No phone, surname or room is shown.
- Text and owner replies with phone numbers, emails or links are refused (`review_contains_contact`).
- Review photos go through the same photo pipeline: EXIF stripped, WebP, moderated.

**Numbers.**

- **Ratings:** five aspects (safety, cleanliness, food when the PG has food, owner/warden, worth
  the rent).
- **Overall:** their mean, a generated column.
- **Listing rating:** a Bayesian average with prior weight 5 towards the platform mean, so one
  glowing review does not outrank many good ones. It drives the "Top rated" sort.
- **Deposit returned in full:** shown only with at least 3 answers from people who moved out.
- **Owner reply time:** the median time to the first reply to visit and booking requests over 90
  days, shown with at least 3 replies.

## Consequences

- Residents created before phase 7 can review once their phone matches a NivasGo login.
- Moderation needs staff time. The queue is the admin `/reviews` page, which phase 8 folds into
  the full admin console.
- Removing a review (author or moderator) keeps the row for audit with status `removed`.
  Full erasure on a DPDP request is handled by the data-request tooling in phase 8.
