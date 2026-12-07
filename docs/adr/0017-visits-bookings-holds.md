# 0017 — Visits, booking requests and bed holds

**Status:** Proposed (2026-12-02), part of the phase 4 PR labelled `needs-srini-review`.

## Context

Tenants schedule visits and send requests to book; owners accept, decline or propose another time.
An accepted booking must hold a specific bed so nobody else can take it, without letting money or
personal data move before the owner agrees. Double-booking must be impossible, not just unlikely.

## Decision

**State machines in the database.** `visits` and `bookings` have status enums; allowed moves are
rows in `request_transitions` and a trigger refuses anything else. Every change writes an
append-only `request_events` row with the acting user (`SET LOCAL nivasgo.actor`), which drives
timelines and audits. Visit: Requested → Confirmed / New time proposed / Declined / Expired /
Cancelled; Confirmed → Completed. Booking: Requested → Accepted (bed held) → Confirmed (paid) →
Moved in → Moved out, plus Declined / Expired / Cancelled.

**Holds and stays share one exclusion constraint.** `bed_claims` gets a row per stay
(trigger on `stays`) and per active hold (trigger on `bed_holds`), with
`EXCLUDE USING gist (bed_id WITH =, during WITH &&)`. A hold claims `[today, ∞)` until released;
moving in from a booking releases the hold and inserts the stay in one transaction. A held bed shows
as "Held for booking" and is not available in search. Holds are only placed on beds available now
(beds on notice have no end date yet).

**Timeouts.** The owner has `REQUEST_RESPOND_HOURS` (12) to reply; an accepted booking has
`BOOKING_HOLD_HOURS` (24) to be paid. The worker expires requests and releases holds every minute,
and completes confirmed visits 3 hours after their time.

**Limits.** At most 5 open requests per tenant (advisory lock per tenant), one open visit and one
open booking per tenant per PG.

**Reveal rules.** The tenant sees the street address and the PG's phone only after a visit is
confirmed or a booking accepted. The owner sees the tenant's first name, occupation and note
(shared with explicit consent per booking) at once, the phone only after accepting.

**Payment (until phase 6).** The owner marks the booking amount received (reference noted);
phase 6 replaces this with the payment gateway confirming it.

**Choosing the bed, and Undo (2026-12-07, Srini's owner walk fixes).** Accept opens a sheet with who, the room
type and rent, the move-in date and the available beds of that type at the agreed rent (`GET
/owner/bookings/{id}/beds`); the first is `suggested` (a bed in a room that already has residents, then the
lowest floor). `POST .../accept` takes the chosen `bed_id`; the exclusion constraint still decides. After
accepting, the owner sees "Bed 102 C held for Kiran for 24 h; asked to pay ₹2,000" with Undo for 10 seconds.
`POST .../undo-accept` puts the booking back to Requested (transition `accepted → requested`, migration 059) and
releases the hold (`release_reason = 'undone'`), only within 60 seconds of the accept and while no payment order
exists; a trigger refuses it otherwise. The tenant is never told about an undone accept: the "accepted" message
is queued with `not_before` = accept + 90 s (the window plus a margin for the worker), Undo cancels it, and Undo is
refused if it was already sent. A booking can therefore have several released holds but only one active hold.

**Owner replies anywhere.** Web inbox, mobile inbox, and WhatsApp quick-reply buttons whose
payloads are HMAC-signed and only act for an owner/warden of that PG. Every owner action is audited.

## Consequences

- Rules hold even for scripts and future code paths (the database refuses illegal moves).
- `bed_claims` duplicates stay ranges; triggers keep it in step (tests cover move-in on a held bed).
- Holding a bed that is on notice needs stays to carry an expected move-out date first (phase 5).
