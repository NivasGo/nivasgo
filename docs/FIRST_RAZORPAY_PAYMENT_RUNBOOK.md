# First Razorpay payment runbook

How to watch the first real payment go through NivasGo, and how to tell which step failed if it
does not. Written to be followed with a terminal and the Razorpay dashboard open, not read
afterwards.

Traced from source on branch `docs/india-payments-dlt-gst` (= `main` at `401d862`). Where this
contradicts ADR 0019 or `docs/runbooks/go-live-config.md`, this one was read off the code. Steps
that need Srini's Razorpay account are marked **[Srini]**.

All amounts are integer paise (`amount_paise`), end to end. The only rupee conversion in the
payments code is for Cashfree (`paise_to_rupees` / `rupees_to_paise` in
`app/integrations/payments.py`, with `Decimal`); Razorpay is sent paise as they are.

---

## 0. Before the first payment

| #   | Check                                                                                                                                                                                                                    | Where                                                                                                       |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| 1   | **[Srini]** Razorpay account activated, **Route** enabled                                                                                                                                                                | Razorpay dashboard                                                                                          |
| 2   | **[Srini]** A linked account (`acc_…`) for the owner, KYC and bank verified at Razorpay                                                                                                                                  | Razorpay dashboard → Route → Accounts                                                                       |
| 3   | That account linked in NivasGo with `status = active`                                                                                                                                                                    | `PUT /v1/admin/operators/{id}/payment-account` (`set_payment_account`, platform_admin or finance)           |
| 4   | `PAYMENTS_PROVIDER=razorpay`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` set on the API **and** the worker                                                                                      | `app/config.py`; without both key values `provider()` silently returns `NoPayments`                         |
| 5   | **[Srini]** Webhook added: URL `https://api.<domain>/webhooks/razorpay`, events `payment.captured`, `payment.failed`, `order.paid`, `refund.processed`, `refund.failed`, secret = the value in `RAZORPAY_WEBHOOK_SECRET` | Razorpay dashboard → Webhooks                                                                               |
| 6   | Feature flag `payments.online` is on (default on)                                                                                                                                                                        | `app/flags.py`; both pay endpoints call `require_flag(conn, "payments.online")`                             |
| 7   | Platform fee is off: `enabled = false`, `fee_bps = 0`                                                                                                                                                                    | `GET /v1/admin/platform-fee`; table `platform_fee_settings`                                                 |
| 8   | The worker is running (reconciliation runs every 300 s)                                                                                                                                                                  | `jobs/send_outbox.py`, `PERIODIC` entry `payments_reconcile`                                                |
| 9   | The owner sees online payments as available                                                                                                                                                                              | `GET /v1/properties/{id}/online-payments` → `{"available": true, "provider": "razorpay"}` (`online_status`) |

If step 3 is missing, every pay attempt is `409 online_payments_unavailable`; the apps fall back to
paying the owner directly, and owners record payments by hand (`POST /v1/ledger/payments`, `record_payment`).

---

## 1. The path of a booking amount

| #   | Step                                            | Where (file → function)                                                                                    | Evidence it happened                                                                                                                     |
| --- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Tenant sends a request to book                  | `app/requests.py` → `request_booking`; owners told with `booking.requested`                                | `bookings.status = requested`                                                                                                            |
| 2   | Owner accepts; a bed is held                    | `accept_booking`: inserts `bed_holds` (exclusion constraint), `hold_expires_at = now + BOOKING_HOLD_HOURS` | `bookings.status = accepted`, `hold_expires_at` set; tenant gets `booking.accepted` ("Pay the {amount} booking amount by {pay_by}")      |
| 3   | Tenant taps pay                                 | `app/routers/payments.py` → `pay_booking_amount` (`POST /v1/bookings/{id}/pay`)                            | Refused with `409 booking_not_payable` if the booking is not `accepted` or the hold has passed; `409 nothing_to_pay` under 100 paise     |
| 4   | Our order row, then the Razorpay order          | `app/payments.py` → `create_order` → `RazorpayRoute.create_order` (`POST /v1/orders` with `transfers`)     | `payment_orders` row, `status = created`, `reference = ng_<24 hex>`, `provider_order_id = order_…`, `expires_at` = the hold's expiry     |
| 5   | Browser opens Razorpay Checkout                 | client, with `PaymentStart.gateway` = `{key_id, order_id, amount_paise, currency, description}`            | No secrets reach the browser. The payer returns to `/payment/<reference>`, which polls `GET /v1/payments/{reference}` (`payment_status`) |
| 6   | Tenant pays                                     | Razorpay                                                                                                   | **[Srini]** dashboard shows `pay_…` captured, and a transfer to the linked account                                                       |
| 7   | Razorpay posts the webhook                      | `razorpay_webhook` → `_webhook` → `_handle_webhook`                                                        | HTTP 200 with `{"outcome": "applied"}`                                                                                                   |
| 8   | Signature verified on the raw body              | `RazorpayRoute.verify_webhook`                                                                             | A bad signature is `401 signature_invalid`, nothing written, `integration_events` row `payments/razorpay/signature_invalid`              |
| 9   | Deduped, order found and locked                 | `apply_update` → `_find_order` (by `reference` in `notes`, then `provider_order_id`, then payment id)      | `payment_events` row unique on `(provider, provider_event_id)`                                                                           |
| 10  | Amount checked against the order                | `_apply_paid`                                                                                              | Mismatch → outcome `ignored` and log line `payment amount mismatch on order <id> (expected <paise>)`                                     |
| 11  | Order paid                                      | `_apply_paid`                                                                                              | `payment_orders.status = paid`, `provider_payment_id = pay_…`, `method`, `paid_at`                                                       |
| 12  | Booking confirmed                               | `app/requests.py` → `confirm_booking`                                                                      | `bookings.status = confirmed`, `confirmed_at`, `paid_reference = pay_…`, `hold_expires_at = NULL`; tenant gets `booking.confirmed`       |
| 13  | Booking amount enters the ledger **at move-in** | `app/routers/stays.py` (move-in) → `app/payments.py` → `credit_booking_amount`                             | `ledger_entries` row `entry_type = payment`, `reason = 'Booking amount'`, `payment_order_id` set; trigger issues an `RCT/…` receipt      |

Notes read off the code:

- **No ledger row at payment time.** Until move-in the booking amount exists only as a paid
  `payment_orders` row. It is "adjusted against your first month's rent" by step 13. The tenant
  gets no `payment.receipt` message for a booking amount; `booking.confirmed` is the
  acknowledgement, and the receipt number is issued on the move-in day.
- **Paid after the hold ended** (expired, cancelled, or another order already paid): `_apply_paid`
  calls `start_refund` with "The bed was no longer held for you when this payment arrived." and
  returns `refund_started`. Tested in `test_payment_after_the_hold_ended_is_refunded_automatically`.
- **A failed attempt** sets the order `failed` with a `failure_code`; the tenant can start a new
  order while the hold lasts. A late success on a `failed` or `expired` order is still accepted
  (trigger `payment_order_transition` in `014_payments.sql`).

### Rent and deposit, via pay links

| #   | Step                                   | Where                                                                                                                  | Evidence                                                                                                      |
| --- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 1   | Owner/warden creates a link            | `POST /v1/stays/{id}/payment-link` (`create_payment_link`) → `create_link`; or "remind all" in `app/routers/owner.py`  | `payment_links` row (`token_hash` only, `expires_at` = now + `PAY_LINK_DAYS`); audit `payment_link.create`    |
| 2   | Resident gets the link                 | `notify(... "rent.payment_link" ...)`, SMS then WhatsApp                                                               | `notifications_outbox` row; earlier active links for the same stay and purpose are `cancelled`                |
| 3   | Resident opens `/pay/<token>` and pays | `get_pay_link`, `start_link_payment` (rate limit 10/hour per link) → `create_order` with `purpose = rent` or `deposit` | `payment_orders` row; `payment_links.payment_order_id` set                                                    |
| 4   | Webhook, as above                      | `_apply_paid`                                                                                                          | One `ledger_entries` row (`payment` or `deposit_received`), unique per order (`one_ledger_payment_per_order`) |
| 5   | Receipt                                | trigger `issue_ledger_document`; `_send_receipt` → `payment.receipt`                                                   | `ledger_documents` row `RCT/<fy>/<n>`; `payment_links.status = paid`; PDF at `/v1/pay/{token}/receipt.pdf`    |

The `rent.payment_link` text says "your pending rent" even when the link is for a deposit. That is
a copy gap in `app/notifications/catalog.py`, not a payment fault.

---

## 2. Route: where the money goes

`RazorpayRoute.create_order` sends one order with one transfer:

```
amount            = order.amount_paise
transfers[0]      = { account: <operator's acc_…>, amount: amount_paise - platform_fee_paise,
                      currency: INR, on_hold: false }
```

With the platform fee off (`platform_fee()` returns 0), the **whole amount** is transferred to the
owner's linked account. Razorpay settles the linked account directly; NivasGo's own Razorpay
balance never receives tenant money. `customer_id` sent to the gateway is an opaque hash; Razorpay
is not sent the payer's phone (`customer_phone` is used only by Cashfree).

Things the code does **not** do:

- It does not create linked accounts. Finance creates them at Razorpay **[Srini]** and enters the
  `acc_…` id in NivasGo. Bank details stay with Razorpay; NivasGo keeps only `bank_last4`.
- It does not read or record Razorpay settlements or transfer status. `transfer.*` and
  `settlement.*` events are not parsed (they become `ignored`). Whether the owner was actually
  paid out is visible only in the Razorpay dashboard **[Srini]**.

---

## 3. The webhook contract, as implemented

|               |                                                                                                                                           |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| URL           | `https://api.<domain>/webhooks/razorpay`, not under `/v1` (`app/main.py` includes `payments.webhooks` at the root)                        |
| Signature     | `X-Razorpay-Signature` = hex HMAC-SHA256 of the **raw body** with `RAZORPAY_WEBHOOK_SECRET`, compared with `hmac.compare_digest`          |
| Bad signature | `401 signature_invalid` (problem+json); nothing is written except an `integration_events` health row                                      |
| Event id      | `X-Razorpay-Event-Id`, or a SHA-256 of the body when absent                                                                               |
| Idempotency   | `payment_events` unique on `(provider, provider_event_id)`; a repeat returns `duplicate` and changes nothing                              |
| Second layer  | `payment_orders.provider_payment_id` unique; `paid` orders immutable (trigger); one ledger row per order (`one_ledger_payment_per_order`) |
| Unparseable   | `422 validation_failed`                                                                                                                   |

### Events

| Event                                                                                                    | `parse_webhook` status | What `apply_update` does                                                               |
| -------------------------------------------------------------------------------------------------------- | ---------------------- | -------------------------------------------------------------------------------------- |
| `payment.captured`, `order.paid`                                                                         | `paid`                 | `_apply_paid`; the second of the two for one payment is `ignored` (order already paid) |
| `payment.failed`                                                                                         | `failed`               | order → `failed` with `failure_code` (only from `created`/`pending`)                   |
| `refund.processed`                                                                                       | `refund_processed`     | `_apply_refund_update`: refund → `processed`, order → `refunded`                       |
| `refund.failed`                                                                                          | `refund_failed`        | refund → `failed`, `failure_code = gateway_failed`                                     |
| `payment.authorized`, `refund.created`, `transfer.*`, `settlement.*`, `payment.dispute.*`, anything else | `ignored`              | recorded in `payment_events` with outcome `ignored`; nothing else                      |

A webhook whose order we cannot find is recorded as `unmatched`. Proven in
`tests/test_payments.py`: `test_webhook_signature_replay_and_amount_checks` (bad signature → 401
and order unchanged; wrong amount → `ignored`; replay → `duplicate`; unknown reference →
`unmatched`; a paid order cannot go back) and `test_razorpay_webhook_signature_and_parsing`
(Razorpay signature over the exact body, event id header, refund parsing). These run against the
simulated gateway and a hand-built Razorpay body, not against Razorpay.

**Disputes (chargebacks) are not handled.** `payment.dispute.*` events are `ignored`; a chargeback
would need a manual refund/reversal decision.

---

## 4. Refunds

| When                                 | Code                                                                             | Who                                                                     |
| ------------------------------------ | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Payment arrives after the hold ended | `_apply_paid` → `start_refund`                                                   | automatic (`created_by` NULL)                                           |
| Owner cancels a confirmed booking    | `routers/requests.py` → `on_booking_closed(..., "owner")`                        | always refunded                                                         |
| Tenant cancels a confirmed booking   | `on_booking_closed(..., "tenant")`                                               | refunded unless `BOOKING_REFUND_ON_TENANT_CANCEL=none` (default `full`) |
| Admin/finance cancels a booking      | `routers/admin.py` → `admin_cancel_booking` → `on_booking_closed(..., "system")` | finance or platform_admin if a payment exists                           |
| Disputes, mistakes                   | `POST /v1/admin/payments/{reference}/refund` (`refund_payment`)                  | platform_admin or finance; audit `payment.refund`                       |

How a refund runs (`start_refund` → `_call_refund`):

1. A `refunds` row is inserted (only full refunds; one live refund per order,
   `one_refund_per_order`). The tenant is sent `payment.refund` with the reason.
2. A `refund_attempts` row is committed **on its own connection** before the gateway is called
   (`_note_attempt`), so a rollback cannot lose the fact that we asked.
3. Razorpay: `POST /payments/{pay_id}/refund` with `reverse_all: 1`, which also reverses the Route
   transfer, so the money comes back from the owner's linked account and NivasGo never funds it.
4. On success the refund is `processing` (or `processed`); `refund.processed` later marks it
   `processed` and the order `refunded`. On a gateway error the refund stays `requested` with a
   `failure_code`, and reconciliation retries it.

**Ledger.** `ledger_entries` is append-only (`forbid_ledger_mutation` trigger, `002_ledger.sql`).
A refunded rent or deposit payment is cancelled by a new `reversal` row pointing at the original
(`reverse_ledger_payment`), written when the admin refund is requested, or when reconciliation
records a refund made at the gateway. A booking-amount refund before move-in touches no ledger row,
because there is none yet.

Reconciliation (`reconcile`, every 5 minutes in the worker) also: polls Razorpay for orders open
longer than 5 minutes (missed webhooks), expires orders 30 minutes after `expires_at`, expires pay
links, looks up open `refund_attempts` at Razorpay (`fetch_refunds`) and records any refund it
finds (`record_gateway_refund`, audit `payment.refund_recorded`). A `refund.processed` for a refund
we never asked for (one made in the Razorpay dashboard) is recorded the same way.

Copy gaps found while tracing (not payment faults, listed so nobody is surprised):

- `payment.refund` always says "Your {amount} **booking amount** … is being refunded", also for an
  admin refund of rent or a deposit.
- `on_booking_closed` passes the reason "The PG cancelled your booking.", which uses "PG" as the
  umbrella word (wording table: "property" / "owner"). The text goes into the SMS as `{reason}`.

---

## 5. Watching the first real payment

**Before:** note the booking id, then the `reference` (`ng_…`) from the pay response. **[Srini]**
keep the Razorpay dashboard open on Payments and Route → Transfers.

Logs (the API and the worker). The payments code logs only on trouble, so on a clean payment these
greps should return **nothing**:

```bash
grep "payment amount mismatch"          # _apply_paid: amount differs, order NOT applied
grep "payments razorpay"                # gw.call: a gateway call failed, with a short code
grep "refund .* not started"            # _call_refund: gateway refused or timed out
grep "found at the gateway"             # record_gateway_refund: a refund we did not record
grep "payments reconciled"              # worker: reconcile changed something (missed webhook?)
```

There is **no positive log line** for "order created" or "webhook applied". The database is the
evidence:

```sql
-- 1. The order, and whether it was paid
SELECT reference, purpose, status, amount_paise, platform_fee_paise, provider_order_id,
       provider_payment_id, method, failure_code, created_at, paid_at
FROM payment_orders WHERE reference = 'ng_…';

-- 2. Every webhook we accepted for it (expect payment.captured: applied, order.paid: ignored)
SELECT provider_event_id, event_type, outcome, amount_paise, received_at
FROM payment_events WHERE payment_order_id = (SELECT id FROM payment_orders WHERE reference = 'ng_…')
ORDER BY received_at;

-- 3. The booking
SELECT status, confirmed_at, paid_reference, hold_expires_at FROM bookings WHERE id = '<booking id>';

-- 4. Gateway health (codes only)
SELECT at, adapter, ok, code FROM integration_events WHERE service = 'payments' ORDER BY at DESC LIMIT 20;

-- 5. The messages (status only; never select the variables)
SELECT event_key, channel, status, attempts, last_error FROM notifications_outbox
WHERE dedupe_key LIKE 'booking:<booking id>:%' ORDER BY created_at;
```

Without database access: `GET /v1/admin/payments?reference=ng_…` (`admin_payments`, finance) shows
status, amount, fee and refund status; the admin console Integrations page (`integrations` in
`app/routers/admin.py`) shows the last success/failure per adapter.

For a rent payment also check: one `ledger_entries` row with that `payment_order_id`, its
`ledger_documents` row (`RCT/…`), `payment_links.status = paid`, and a `payment.receipt` outbox row
with `dedupe_key = 'receipt:<order id>'`.

**[Srini]** In Razorpay: the payment is captured, its `notes.reference` equals our `ng_…`, a
transfer of the full amount went to the owner's `acc_…`, and the webhook delivery log shows 200.

---

## 6. If it goes wrong

| Symptom                                                                             | Most likely cause                                                                                       | First safe action                                                                                                                                                                                                            |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pay button gives `409 online_payments_unavailable`                                  | no **active** `payment_accounts` row for the operator, or keys missing (`NoPayments`)                   | Check `online_status` and the env keys. Do not insert a payment account by SQL; use `set_payment_account`.                                                                                                                   |
| Pay button gives `503 payments_unavailable`                                         | Razorpay `POST /orders` failed (keys, Route off, bad `acc_…`)                                           | Read `integration_events` (`code`, e.g. `http_400`, `http_401`). **[Srini]** check the key pair and that Route and the linked account are active.                                                                            |
| Razorpay says captured; order still `created`, no `payment_events` row              | webhook not delivered, or signature failed                                                              | Look for `signature_invalid` in `integration_events`. **[Srini]** compare the dashboard webhook secret with `RAZORPAY_WEBHOOK_SECRET`. Wait one reconcile cycle (5 min); it polls the order. Do **not** update rows by hand. |
| Webhook returns 401 every time                                                      | secret mismatch, or a proxy changed the body                                                            | Same check. The signature covers the exact bytes.                                                                                                                                                                            |
| `payment_events.outcome = ignored` for `payment.captured`, log says amount mismatch | Razorpay amount ≠ `payment_orders.amount_paise`                                                         | **Stop.** The booking was deliberately not confirmed. Reconcile by hand against the Razorpay payment; do not refund until the difference is understood.                                                                      |
| `payment_events.outcome = unmatched`                                                | no `notes.reference`, and order/payment id not ours (another integration on the same Razorpay account?) | The money is real. **Stop** and match it by hand in the dashboard.                                                                                                                                                           |
| Outcome `refund_started` right after payment                                        | the hold had ended (expired/cancelled) before the payment arrived                                       | Expected behaviour. Watch the `refunds` row reach `processed`.                                                                                                                                                               |
| Booking `confirmed`, tenant got no message                                          | SMS/WhatsApp templates still `PLACEHOLDER`, or channel down                                             | Payment is fine. Check `notifications_outbox.status` / `last_error`; see `docs/INDIA_DLT_TEMPLATE_INVENTORY.md`.                                                                                                             |
| `refunds.status = requested` with `failure_code`                                    | the refund call failed                                                                                  | Let reconciliation retry. If it keeps failing, read the code in `integration_events`; **[Srini]** check the Razorpay balance/linked-account balance for `reverse_all`.                                                       |
| `refunds.status = failed`                                                           | `refund.failed` from Razorpay                                                                           | Manual follow-up with Razorpay **[Srini]**. Only a `failed` refund allows a new refund row for the order.                                                                                                                    |
| Open `refund_attempts` rows older than 5 minutes                                    | the request rolled back after the gateway call                                                          | Let `reconcile` resolve them (`outcome` = `recorded`, `matched` or `not_at_gateway`).                                                                                                                                        |

**Do not issue a refund as a first response.** A refund on top of a state nobody has established
turns one problem into two reconciliations.

---

## 7. What cannot be checked until a real payment happens

These are the `VERIFY` items in `docs/runbooks/go-live-config.md`, plus what tracing showed:

- That an order with `transfers` actually settles the full amount to the linked account, and on
  what schedule. The code never checks settlement.
- That `reverse_all: 1` on refund pulls the transfer back from the linked account (and what happens
  if that account's balance is already paid out).
- That `X-Razorpay-Event-Id` is present on live deliveries. If it is absent, the body hash is the
  event id; a redelivery with an identical body is still deduped, but this is unproven live.
- That `notes.reference` comes back on the payment entity, so `_find_order` matches by reference
  rather than falling back to `provider_order_id`.
- That the webhook secret typed into the dashboard matches `RAZORPAY_WEBHOOK_SECRET`. A mismatch is
  silent to the payer: the payment succeeds and the booking stays `accepted` until reconciliation
  polls it (and if the worker is also misconfigured, until the hold expires and the payment is
  refunded).
- Razorpay fees on Route transfers **[Srini]**: the code transfers the full order amount, so the
  gateway fee is charged to NivasGo's Razorpay balance unless Razorpay deducts it otherwise. Who
  bears the gateway fee is a business decision, not something the code settles.

**Watch the first payment through to `bookings.status = confirmed` and a transfer in the Razorpay
dashboard before taking a second.**
