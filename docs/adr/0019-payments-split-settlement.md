# 0019 — Online payments through gateway split settlement

**Status:** Proposed (2026-12-02), part of the phase 6 PR labelled `needs-srini-review`.

## Context

Tenants pay a booking amount when an owner accepts a request to book. Residents pay rent every
month. CLAUDE.md requires three things:

- NivasGo never holds tenant money.
- Money is integer paise, and the ledger is append-only.
- Every webhook is signature-verified and idempotent.

Owners need receipts, and later GST invoices, without extra work. Gateways fail, webhooks arrive
late or twice, and people pay after a hold has ended.

## Decision

**Split settlement, never pooled funds.** Every order names the operator's account at the gateway:

- **Razorpay Route:** a `transfers` entry to the operator's linked account (default choice).
- **Cashfree Easy Split:** an `order_splits` entry to the operator's vendor id (alternative).

The gateway settles straight to the operator. Refunds reverse the transfer or split, so the
operator's share funds them. A platform fee can be taken from the transfer, but it is **off by
default** (`platform_fee_settings`, maximum 10%, admin only, audited).

**One adapter interface, three adapters plus off.** `app/integrations/payments.py` has
`create_order`, `verify_webhook`, `parse_webhook`, `fetch_status` and `refund`:

- `razorpay` and `cashfree` call the real gateway.
- `simulated` is the dev/test gateway. Its NivasGo page posts signed webhooks through the same
  handler as a real gateway.
- `none` turns online payment off.

`PAYMENTS_PROVIDER` picks the adapter for new orders; existing orders keep theirs. Production
refuses `simulated` and missing keys. Every gateway call records health in `integration_events`
and degrades to a coded error, never a crash.

**The browser is never trusted.** The payer returns to `/payment/<reference>`, which waits for the
webhook. Only a verified webhook, or a reconciliation lookup, changes an order. Processing is
idempotent at three levels:

- `payment_events` is unique per gateway event id.
- Order status moves forward only (a DB trigger), and a paid order is immutable.
- The ledger allows at most one row per order.

The amount must match the order exactly.

**What a payment does:**

- **Booking amount:** the booking moves to Confirmed (paid). At move-in the amount enters the
  ledger as a rent payment, because the product promises it "is adjusted against your first
  month's rent". The same applies when the owner marked it received by hand.
- **Rent and deposit:** one `payment` or `deposit_received` ledger row, plus an SMS/WhatsApp receipt.
- **Payment after the hold ended** (expired, cancelled or already paid): refunded in full
  automatically, with the reason.
- **Paid booking cancelled:**
  - By the owner: always refunded.
  - By the tenant: refunded per `BOOKING_REFUND_ON_TENANT_CANCEL` (`full` by default).

**Pay links instead of gateway payment links.** A rent link is
`https://<web>/pay/<128-bit token>`. Only the SHA-256 hash of the token is stored. The link expires
after `PAY_LINK_DAYS`, and creating a new link for the same stay and purpose cancels the old one.
The page shows only the PG name and the amount, never personal data. It sends no referrer and is
never indexed. One flow then works for every gateway, and the amount is fixed when the link is made.

**Documents are issued by the database.** An AFTER INSERT trigger on `ledger_entries` numbers an
invoice for each rent charge and a receipt for each payment or deposit received. Numbers run per
operator per financial year with no gaps (`INV/2026-27/000001`, `RCT/…`). Each document stores a
GST-ready snapshot: seller legal name, GSTIN, SAC 996311, taxable amount, tax rate and tax.
`operators.legal_name` and `gstin` are optional until the operator registers.

**Reconciliation.** Every 5 minutes the worker:

- asks the gateway about orders still open after 5 minutes (missed webhooks);
- expires stale orders and links;
- retries refunds that never reached the gateway;
- looks up open **refund attempts** at the gateway and records any refund it finds.

_Added 2026-12-01 (migration 016):_ before a refund is sent to the gateway, a `refund_attempts` row
is committed on its own connection; the request's transaction marks it resolved. If that
transaction rolls back after the gateway refunded (or the call timed out), the attempt stays open
and reconciliation fetches the gateway's refunds for that payment, records the refund, reverses the
ledger payment for rent/deposit orders, tells the tenant and writes `payment.refund_recorded` to
the audit log. A `refund.processed` webhook with no refund of ours is recorded the same way.

## Consequences

- An operator can take online payments only after finance links an **active** gateway account.
  Until then the apps fall back to "pay the PG directly", and owners record payments by hand.
- Only full refunds exist in this phase. Partial refunds and deposit refunds through the gateway
  are later work; deposit refunds stay owner-recorded ledger rows.
- Cashfree requires the payer's phone number; Razorpay gets none. Both receive only an opaque
  customer id.
- Gateway fees, Route/Easy Split activation and KYC are paid, external steps. They are listed in
  `docs/runbooks/go-live-config.md` with VERIFY items for a test-mode run.
