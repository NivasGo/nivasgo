# Payments by UPI and online: plan (not built)

Status: approved with changes by Srini on 2026-12-11 (below, "Srini's decisions"). Build PRs change money and need his
OK to merge. Before any build: the UPI link test on the moto g31.

## Srini's decisions (2026-12-11)

1. Bed hold at acceptance, as today ("Accepted (bed held)"). 24 h by default; the owner sets 12–48 h. Unpaid → the
   hold lapses and the next request can be accepted. Exclusion constraints unchanged.
2. Received / Not received: owner and warden only, audit-logged; never staff.
3. UPI ID per operator, with an optional override per property.
4. No paid name check at launch. Pay by UPI shows "This should show as <UPI name>". An admin checks the UPI name
   against the owner's KYC once.
5. Phones: the QR is behind "Show QR" (shown at once on desktop). Settings: each payment type keeps at least one
   method on.
6. Build order: UPI direct first (rent, booking amount, Received), the gateway after.

## UPI link test (before any build)

On the moto g31, open `upi://pay?pa=<id>&pn=<name>&am=1.00&cu=INR&tn=BK-TEST01` in PhonePe, Google Pay and Paytm,
to a personal UPI ID and to a free business UPI ID (PhonePe Business / Paytm Business / GPay for Business). For each:
opens with the amount and note filled, warns, or blocks. Stop before the UPI PIN, so no money moves. If personal
IDs fail, Payment settings asks owners for a business UPI ID. Results go in `docs/qa/<date>-upi-link-test/`.

## What exists today (kept)

- `payment_orders` (PY- reference, gateway, split to `payment_accounts`), `payment_events` (unique per gateway
  event), `payment_links` (`/pay/<token>`), `refund_attempts`, reconciliation every 5 min (ADR 0019).
- The ledger is append-only. One ledger row per order (`one_ledger_payment_per_order`). Receipts are numbered by
  a ledger trigger.
- Owners record cash and UPI payments by hand in Record rent (no PY- reference; the receipt number identifies them).
- `disputes` covers bookings only. The `payments.online` flag is the kill switch. The subscription uses UPI
  AutoPay (ADR 0031).

## Data model (one migration per PR, additive)

```sql
-- PR 1
CREATE TYPE payment_method AS ENUM ('gateway', 'upi_direct');
ALTER TABLE payment_orders
    ADD COLUMN payment_method payment_method NOT NULL DEFAULT 'gateway',
    ALTER COLUMN provider DROP NOT NULL,
    ALTER COLUMN payment_account_id DROP NOT NULL,
    ADD COLUMN upi_id_id uuid REFERENCES operator_upi_ids(id),
    ADD COLUMN tenant_upi_ref text CHECK (tenant_upi_ref ~ '^[0-9]{12}$'),    -- optional, from "I've paid"
    ADD COLUMN tenant_says_paid_at timestamptz,
    ADD COLUMN confirmed_by uuid REFERENCES users(id),                       -- owner/warden who tapped Received
    ADD COLUMN not_received_reason text CHECK (length(trim(not_received_reason)) BETWEEN 5 AND 300),
    ADD COLUMN gateway_fee_paise bigint CHECK (gateway_fee_paise >= 0),     -- actual fee incl. GST, from the gateway
    ADD CONSTRAINT method_fields CHECK (
        (payment_method = 'gateway') = (provider IS NOT NULL AND payment_account_id IS NOT NULL)
        AND (payment_method = 'upi_direct') = (upi_id_id IS NOT NULL));
-- 'paid' needs a gateway payment id (gateway) or confirmed_by (upi_direct); replaces the old CHECK.
-- Status stays forward-only (existing trigger). UPI: created -> pending (tenant says paid) -> paid | failed
-- (not received, with reason) | expired.

CREATE TABLE operator_upi_ids (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    operator_id   uuid NOT NULL REFERENCES operators(id),
    property_id   uuid REFERENCES properties(id),    -- NULL = the operator's; set = this property's override
    upi_id        text NOT NULL CHECK (upi_id ~ '^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,63}$'),
    upi_name      text NOT NULL CHECK (length(trim(upi_name)) BETWEEN 2 AND 100),  -- as the owner says it shows
    status        text NOT NULL DEFAULT 'waiting_check'
                  CHECK (status IN ('waiting_check', 'active', 'check_failed', 'replaced')),
    checked_by    uuid REFERENCES users(id),         -- admin, against the owner's KYC; audit-logged
    checked_at    timestamptz,
    check_note    text,                              -- reason when the check fails
    created_by    uuid NOT NULL REFERENCES users(id),
    created_at    timestamptz NOT NULL DEFAULT now(),
    replaced_at   timestamptz,
    CHECK (status <> 'active' OR (checked_at IS NOT NULL AND checked_by IS NOT NULL))
);
-- one live UPI ID per operator (property_id NULL) and one per property override
CREATE UNIQUE INDEX one_live_upi_id ON operator_upi_ids
    (operator_id, coalesce(property_id, '00000000-0000-0000-0000-000000000000'::uuid))
    WHERE status IN ('waiting_check', 'active');
-- Pay by UPI uses the property's active override, else the operator's active UPI ID.

ALTER TABLE operators ADD COLUMN booking_hold_hours int NOT NULL DEFAULT 24
    CHECK (booking_hold_hours BETWEEN 12 AND 48);

CREATE TABLE operator_payment_settings (            -- no row = the default for that type
    operator_id     uuid NOT NULL REFERENCES operators(id),
    purpose         payment_purpose NOT NULL,           -- booking_amount, rent, deposit
    upi_enabled     boolean NOT NULL,
    online_enabled  boolean NOT NULL,
    updated_by      uuid NOT NULL REFERENCES users(id),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (operator_id, purpose),
    CHECK (upi_enabled OR online_enabled)            -- each payment type keeps at least one method
);

CREATE TABLE payment_gateway_rules (                 -- admin; most specific active rule wins
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    city            text,
    operator_id     uuid REFERENCES operators(id),
    purpose         payment_purpose,
    online_allowed  boolean NOT NULL,
    reason          text NOT NULL CHECK (length(trim(reason)) BETWEEN 5 AND 300),
    created_by      uuid NOT NULL REFERENCES users(id),
    created_at      timestamptz NOT NULL DEFAULT now(),
    ended_at        timestamptz, ended_by uuid REFERENCES users(id)
);
-- one active rule per (city, operator, purpose) scope: unique index on coalesce()s WHERE ended_at IS NULL.

-- PR 4
CREATE TABLE payment_disputes (                      -- gateway chargebacks
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_order_id uuid NOT NULL REFERENCES payment_orders(id),
    provider_dispute_id text NOT NULL UNIQUE,
    amount_paise bigint NOT NULL CHECK (amount_paise > 0),
    reason_code text, status text NOT NULL CHECK (status IN ('open', 'won', 'lost', 'closed')),
    respond_by timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE disputes ALTER COLUMN booking_id DROP NOT NULL,
    ADD COLUMN stay_id uuid REFERENCES stays(id), ADD COLUMN payment_order_id uuid REFERENCES payment_orders(id);
-- kind gains 'payment_not_confirmed'; CHECK: booking_id or stay_id present.
```

One function confirms both methods: `confirm_payment(order_id, actor)`. It locks the order, moves a booking to
Confirmed (paid) while its hold is active (lapsed hold → refund path), writes the ledger row and receipt, enqueues `notify()` and writes the audit row. It is
called by the gateway webhook and by Received.

The ledger needs no new entry types. A UPI payment is `payment` / `deposit_received` with `method = 'upi'`,
`payment_order_id` set and `external_ref` = the tenant's UPI reference when given. The reference is unique, so the
same UPI reference can't be counted twice.

`GET /v1/pay/options?booking_id|stay_id&purpose` returns the methods offered and, for each one left out, why
(`upi_not_set_up`, `online_off_by_owner`, `online_paused` …), so screens can say why.

## Flows

1. **Tenant, booking amount** (owner accepted): Bookings & visits → Pay ₹2,000 → choose (or go straight in if
   there is one method) → UPI: open UPI app / QR / copy → I've paid (+ optional UPI reference) → "Waiting for
   Ramesh to confirm" → Received → "Confirmed (paid)". The bed is held from Accept for the owner's hold time. Online: the existing gateway page → webhook →
   confirmed.
2. **Resident, rent:** Pending rent card (app/web) or the WhatsApp pay link → same Pay screen with PY-.
3. **Owner, Received:** "Needs you now" on Today and a "Payments to confirm" list on Record rent. Each row: who,
   type, amount, reference, "says paid 6:12 PM", UPI reference. Buttons Received · Not received (reason sheet).
   Owner and warden only. A late payment after the hold lapsed → accept again (bed still available) or record a refund.
4. **Owner, Payment settings** (Money group / More): UPI ID card (add/change, "Waiting for NivasGo to check" until
   an admin checks it; per-property override), booking hold time (12–48 h), Online payment account card (status
   from finance), per type Pay by UPI / Online payment switches with the expected fee (the last one on can't be
   turned off), "Paused by NivasGo in <city>" when an admin rule stops it.
5. **Owner, refunds:** on a confirmed payment, "Record a refund" (UPI: amount, UPI reference, reason) or "Refund
   online" (gateway).
6. **Admin, UPI ID checks** (Verification): the owner's UPI ID and UPI name next to their KYC documents → Matches /
   Doesn't match (reason), audit-logged.
7. **Admin, Online payment controls** (Finance group): active rules, Add rule (where: everywhere / city /
   operator; type: all / one; Allow or Stop; reason), End rule, a "what applies" checker, history.

## Screens to design (en + te, 360 / 390 / 1440)

| # | Screen | Surface |
| - | ------ | ------- |
| 1 | Tenant Pay: choose Pay by UPI or Pay online | app, web |
| 2 | Tenant Pay by UPI: payee, amount, note, Open UPI app, QR, Copy, I've paid | app, web |
| 3 | Tenant waiting for the owner to confirm (and Not received with the reason) | app, web |
| 4 | Owner Payments to confirm: Received / Not received | owner web, app |
| 5 | Owner Not received reason sheet; late payment after the hold lapsed | owner web, app |
| 6 | Owner Payment settings | owner web, app |
| 7 | Owner Add UPI ID: UPI ID + UPI name → code → "Waiting for NivasGo to check" | owner web, app |
| 8 | Admin Online payment controls (the admin UPI ID check follows the Verification screen) | admin |

## PRs and estimates (build time, Claude, including tests and on-screen checks)

UPI direct first; nothing starts before the UPI link test.

| PR | What | Who | Estimate |
| -- | ---- | --- | -------- |
| 1 | Migration (payment_method, operator_upi_ids with property override, settings with the at-least-one CHECK, hold hours, admin rules), pay-options resolver, owner settings API, tests | top model (money) | 6 h |
| 2 | UPI ID add/change (confirm-it's-you code, notify on change), admin UPI ID check against KYC, audit, tests | top model | 4 h |
| 3 | UPI direct pay API: create PY- (booking amount; rent for signed-in residents), I've paid, Received / Not received (owner + warden, audited), `confirm_payment()` shared with the gateway, new-owner guard for booking amounts (3 move-ins or 60 days; admin override), UPI name retention (8 years, one purge path), notify templates en + te, tests | top model | 6 h |
| 3b | Late UPI booking payments (accept again or record a refund), "Refunded by UPI" recording, disputes extended to rent/deposit, deposit by UPI via the pay link page | top model | 4 h |
| 4 | Tenant Pay by UPI (app + web + pay link page; "Show QR" on phones) | builder (Sonnet), reviewed | 6 h |
| 5 | Owner Payments to confirm, Payment settings, Add UPI ID, refunds; admin UPI ID check (web + app) | builder, reviewed | 8 h |
| 6 | Gateway: admin rules UI, post-capture split minus actual fee, fee to money book, dispute webhooks, partial deposit refunds; test-mode run with real keys needs Srini | top model + builder for UI | 10 h |

Total about 42 h. PRs 1–3 and 6 change money: Srini's OK before merge.

## VERIFY before building

- The UPI link test above.
- Razorpay Route: transfer after capture with an amount net of fees; Cashfree split after payment.
