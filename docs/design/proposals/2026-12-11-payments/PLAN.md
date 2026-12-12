# Payments by UPI and online: plan (not built)

Status: proposal for Srini's approval, together with ADR 0034 and the designs in this folder. Nothing is built,
and `docs/design/APPROVED.md` is unchanged until he approves.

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
    upi_id        text NOT NULL CHECK (upi_id ~ '^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,63}$'),
    payee_name    text NOT NULL,                     -- from the lookup, as the bank has it
    verified_via  text NOT NULL CHECK (verified_via IN ('gateway_lookup', 'support')),
    verified_at   timestamptz NOT NULL,
    status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'replaced', 'suspended')),
    created_by    uuid NOT NULL REFERENCES users(id),
    replaced_at   timestamptz
);
CREATE UNIQUE INDEX one_active_upi_id ON operator_upi_ids (operator_id) WHERE status = 'active';

CREATE TABLE operator_payment_settings (            -- no row = the default for that type
    operator_id     uuid NOT NULL REFERENCES operators(id),
    purpose         payment_purpose NOT NULL,           -- booking_amount, rent, deposit
    upi_enabled     boolean NOT NULL,
    online_enabled  boolean NOT NULL,
    updated_by      uuid NOT NULL REFERENCES users(id),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (operator_id, purpose)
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

One function confirms both methods: `confirm_payment(order_id, actor)`. It locks the order, places the bed hold
for a booking amount, writes the ledger row and receipt, enqueues `notify()` and writes the audit row. It is
called by the gateway webhook and by Received.

The ledger needs no new entry types. A UPI payment is `payment` / `deposit_received` with `method = 'upi'`,
`payment_order_id` set and `external_ref` = the tenant's UPI reference when given. The reference is unique, so the
same UPI reference can't be counted twice.

`GET /v1/pay/options?booking_id|stay_id&purpose` returns the methods offered and, for each one left out, why
(`upi_not_set_up`, `online_off_by_owner`, `online_paused` …), so screens can say why.

## Flows

1. **Tenant, booking amount** (owner accepted): Bookings & visits → Pay ₹2,000 → choose (or go straight in if
   there is one method) → UPI: open UPI app / QR / copy → I've paid (+ optional UPI reference) → "Waiting for
   Ramesh to confirm" → Received → "Confirmed (paid, bed held)". Online: the existing gateway page → webhook →
   confirmed.
2. **Resident, rent:** Pending rent card (app/web) or the WhatsApp pay link → same Pay screen with PY-.
3. **Owner, Received:** "Needs you now" on Today and a "Payments to confirm" list on Record rent. Each row: who,
   type, amount, reference, "says paid 6:12 PM", UPI reference. Buttons Received · Not received (reason sheet).
   Bed conflict → choose another bed first.
4. **Owner, Payment settings** (Money group / More): UPI ID card (add/verify/change), Online payment account
   card (status from finance), per type Pay by UPI / Online payment switches with the expected fee, "Paused by
   NivasGo in <city>" when an admin rule stops it.
5. **Owner, refunds:** on a confirmed payment, "Record a refund" (UPI: amount, UPI reference, reason) or "Refund
   online" (gateway).
6. **Admin, Online payment controls** (Finance group): active rules, Add rule (where: everywhere / city /
   operator; type: all / one; Allow or Stop; reason), End rule, a "what applies" checker, history.

## Screens to design (en + te, 360 / 390 / 1440)

| # | Screen | Surface |
| - | ------ | ------- |
| 1 | Tenant Pay: choose Pay by UPI or Pay online | app, web |
| 2 | Tenant Pay by UPI: payee, amount, note, Open UPI app, QR, Copy, I've paid | app, web |
| 3 | Tenant waiting for the owner to confirm (and Not received with the reason) | app, web |
| 4 | Owner Payments to confirm: Received / Not received | owner web, app |
| 5 | Owner Not received reason sheet; bed taken → choose another bed | owner web, app |
| 6 | Owner Payment settings | owner web, app |
| 7 | Owner Add UPI ID: enter → "Is this your account? Ramesh Kumar" → code | owner web, app |
| 8 | Admin Online payment controls | admin |

## PRs and estimates (build time, Claude, including tests and on-screen checks)

| PR | What | Who | Estimate |
| -- | ---- | --- | -------- |
| 1 | Migration (method, settings, admin rules), pay-options resolver, owner settings + admin rules API, audit, tests for precedence and defaults | top model (money) | 6 h |
| 2 | UPI ID: add/verify/change with confirm-it's-you code, lookup adapter (simulated + Razorpay; support fallback), notify on change, tests | top model | 5 h |
| 3 | UPI direct pay API: create PY-, I've paid, Received / Not received, `confirm_payment()`, hold at payment (0017 change, accept/undo adjusted), refund recording, disputes extended, notify templates en + te, tests | top model | 9 h |
| 4 | Gateway: post-capture split minus actual fee, fee to money book, dispute webhooks, partial deposit refunds, tests; test-mode run with real keys needs Srini | top model | 7 h |
| 5 | Tenant Pay screens (app + web + pay link page) | builder (Sonnet) | 6 h |
| 6 | Owner Payments to confirm, Payment settings, Add UPI ID, refunds (web + app) | builder | 8 h |
| 7 | Admin Online payment controls | builder | 3 h |

Total about 44 h, in order 1 → 2 → 3 → 5 → 6 → 4 → 7 (UPI first: it's usable without gateway KYC).
PRs 1–4 change money and need Srini's OK before merge.

## Decisions for Srini

1. **Bed hold at payment (your rule).** Between Accept and payment the bed isn't held, so two accepted
   tenants could race. First confirmed wins. The other gets an automatic refund (online), or the owner picks
   another bed or records a refund (UPI). Recommended as written. The other option is a short 24 h hold at
   Accept that becomes the real hold on payment.
2. **Who may tap Received:** owner and warden (wardens already record payments); staff never. Recommended.
3. **UPI ID per operator** (one for all properties). Per-property UPI IDs can come later.
4. **UPI ID lookup cost:** Razorpay's UPI ID check needs Support to enable it and may be charged. Ask before
   adding a paid service. The support fallback works without it.
5. **Booking amount by UPI:** allowed when the owner turns Online off. Recommended, with the default online.

## VERIFY before building

- GPay, PhonePe and Paytm on a real phone: does `upi://pay` with `am` to a personal UPI ID open and pay? Is
  there a cap? Does a merchant UPI ID behave better?
- Razorpay `validate/vpa` after the end of UPI Collect (28 Feb 2026); Cashfree's equivalent and price.
- Razorpay Route: transfer after capture with an amount net of fees; Cashfree split after payment.
