# 0027 — Readable references

- Status: Accepted (Srini, 2026-12-04)
- Date: 2026-12-04
- Phase: SaaradhiGo lessons, item 3

## Context

People quote references to owners and support on the phone and in WhatsApp. Until now they could only see
UUIDs (admin bookings, audit), `ng_` + 24 hex (admin finance), `booking:<uuid>` on a receipt and a hex slice
on police export PDFs; message links carried a booking or visit UUID. Invoice and receipt numbers were
`INV/2026-27/000123`: 18 characters, over GST's limit of 16.

## Decision

- **Stored references** (migration 034), made by the database: `BK-` bookings, `VS-` visits, `PY-` payment
  orders, `RF-` refunds, `MI-` move-ins (stays). Six characters from `23456789ABCDEFGHJKLMNPQRSTUVWXYZ`
  (no 0, O, 1, I; about a billion values), unique (constraint), never changed (trigger), format checked.
  Existing rows got theirs when the column was added.
- **Derived references** (`app/refs.py`) for things only quoted back to us: `EX-` authority exports
  (watermark), `UP-` quarantined uploads (admin email), `ID-` other audit entities. Each is recorded in the
  audit detail so it can be traced.
- **A reference only names a record.** It never opens or pays anything: the payment page, pay links, the
  simulated gateway, refunds and webhooks still use the unguessable `ng_` reference or pay-link token, which
  are never shown as text. Support can search admin bookings by `BK-` and payments by `PY-`.
- **Invoice and receipt numbers stay sequential** per operator, kind and financial year (GST), and get the
  short year: `INV/26-27/000123` (16). The counter is unchanged, so numbering carries on. New numbers are
  checked by the database (letters, digits, `-`, `/`, at most 16); numbers already issued are kept as they
  are (legal documents; `NOT VALID` constraint).
- **Message links** use the reference: `/bookings?ref=BK-…` (links already sent with `?id=` still work).

## Consequences

- API responses gain `ref` (and `payment_ref`, `refund_ref`, `stay_ref`); clients show them.
- Tests: `apps/api/tests/test_readable_references.py` (references, PY- opens nothing, GST numbers, no raw id
  in any template, message or PDF) and `packages/e2e/tests/readable-references.spec.ts` (no raw id on the
  screens of a request-to-refund flow, tenant, owner and admin).
- Hand-recorded payments have no PY- reference; their receipt number identifies them.
