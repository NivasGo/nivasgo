# 0034 — Two ways to pay: direct UPI and the gateway, chosen by rules

- Status: Proposed (2026-12-11), waiting for Srini's approval. Nothing is built.
- Replaces the "gateway split settlement only" part of [0019](0019-payments-split-settlement.md). The rest of
  0019 still applies: the adapter, signed idempotent webhooks, pay links, receipts and reconciliation.
- Changes [0017](0017-visits-bookings-holds.md): a bed hold now starts when the booking amount is confirmed, not
  when the request is accepted.
- Plan, data model, estimates and designs: `docs/design/proposals/2026-12-11-payments/`.

## Context

Most rent in Telangana and Andhra PGs is paid by UPI straight to the owner, with no fee. The gateway costs about
2% + GST on each payment, plus 0.25% + GST for each Route transfer (Razorpay's published example), and it needs
KYC and linked-account activation per owner. With gateway-only payments, an owner without an active gateway
account can't take any payment in the app, and every rent payment costs about ₹180 on ₹7,000. Owners also need
the gateway where proof matters: the booking amount from a stranger, and refunds.

## Decision

**1. Two methods behind one "Pay" entry point. NivasGo never holds tenant money in either.**

- **Pay by UPI (direct).** The tenant pays the owner's verified UPI ID from their own UPI app. They can open the
  app with a `upi://pay` link (`pa` = UPI ID, `pn` = verified payee name, `am` = amount written from integer
  paise as rupees with two decimals, never a float; `cu=INR`; `tn` = the readable reference `PY-…` or `BK-…`),
  scan a QR code of the same link, or copy the UPI ID. The money never passes through NivasGo. The tenant can
  tap **I've paid** and add the 12-digit UPI reference if they like. The owner taps **Received** after seeing
  the amount and reference in their UPI or bank app, or **Not received**, which needs a reason. Received is the
  confirmation: until then nothing counts as paid.
- **Pay online (gateway).** The 0019 adapter (Razorpay or Cashfree, set by `PAYMENTS_PROVIDER`), split
  settlement to the owner's linked account, signature-verified idempotent webhooks, and refunds through the
  gateway.

Both methods confirm through one database function. It writes the same single ledger row per payment (unique on
`payment_order_id`, as today), the numbered receipt (the existing ledger trigger), a `notify()` receipt to the
tenant and an audit row. Records differ only in `payment_method` (`upi_direct` or `gateway`).

**2. Which methods a payment offers is decided by rules, in this order:**

1. **Kill switch:** the existing `payments.online` flag turns the gateway off everywhere.
2. **Admin rules** (`payment_gateway_rules`): allow or stop the gateway by city, by operator and/or by payment
   type. The most specific active rule wins: operator + type, then operator, city + type, city, type, everything.
   Every rule has a reason, and every change is audit-logged, like pricing rules (0031).
3. **Owner settings** (`operator_payment_settings`): "Pay by UPI" and "Online payment" can each be turned on or off
   per payment type. With no saved choice the defaults are: rent → UPI; deposit → the owner's choice (asked the
   first time, UPI until then); booking amount → online. The owner subscription stays on the gateway's UPI
   AutoPay (0031).
4. **What exists:** UPI needs a verified, active UPI ID. Online needs an active gateway account (`payment_accounts`).

The tenant sees **Pay by UPI** and/or **Pay online** for what remains. If neither remains, the screen says "Pay
the property directly" and the owner records the payment as today. If online was chosen but isn't available
(account not active, admin rule, kill switch), the payment falls back to UPI when the owner has a verified UPI ID.

**3. The owner pays the gateway fee, never the tenant.** There is no convenience fee and no surcharge. The tenant
pays the amount due and the ledger credits all of it. The split to the owner is made after capture, for the amount
minus the fees the gateway actually charged (payment fee + transfer fee + GST, from the payment entity; VERIFY
for both gateways). The fee is posted to the owner's money book (0032) as an "Online payment fees" expense.
Before switching Online payment on, Payment settings shows the expected fee from configured rates
(`GATEWAY_FEE_BPS`, `GATEWAY_TRANSFER_FEE_BPS`, GST), for example "about ₹53 on ₹2,000". The existing platform
fee (0019, off) is unchanged.

**4. The owner's UPI ID is verified before tenants see it.**

- Only an owner can add or change it, after "confirm it's you" with a code to their mobile (allowed use under
  0022).
- NivasGo looks up the account holder's name through the gateway adapter's UPI ID check (Razorpay
  `POST /payments/validate/vpa` returns `customer_name` once Support enables it; VERIFY cost and whether it
  survives the February 2026 end of UPI Collect; Cashfree has an equivalent paid check). The owner confirms "This
  is my account: <name>".
- If no lookup is available, support can verify by hand from the owner's UPI app profile screen. The upload is
  private, audit-logged and deleted after 30 days.
- Every change notifies the owner on all channels. Open UPI payments keep the UPI ID they were created with.
- A UPI ID often contains a phone number, so it is shown only to a signed-in payer with an open payment for that
  operator, never in public listings, logs or URLs.

**5. Bed hold starts when the booking amount is confirmed (changes 0017).** Accepting offers a chosen bed and gives
the tenant `BOOKING_HOLD_HOURS` (24) to pay. The bed is not held yet. Confirmation (gateway webhook or owner
Received) places the hold in the same transaction, under the same exclusion constraint. If someone else took the
bed in the meantime:

- **Gateway:** the payment is refunded automatically with the reason (the existing "after the hold ended" path).
- **UPI:** Received asks the owner to pick another available bed, or to record that they refunded the payment.

Status words change: Booking — Requested · Accepted (waiting for payment) · Confirmed (paid, bed held) · …

**6. Refunds and disputes are recorded for both methods.**

- **Gateway:** refunds go through the gateway (full now; partial for deposits is added). Chargebacks arrive as
  signed `payment.dispute.*` webhooks and are stored in `payment_disputes`. A lost dispute posts a ledger reversal
  with the reason and notifies the owner.
- **UPI:** the owner refunds from their own UPI app, then records "Refunded by UPI" (amount, optional UPI
  reference, reason). That posts a reversal (or a `deposit_refund`) and notifies the tenant. "Not received"
  notifies the tenant with the owner's reason. The tenant can then "Report a problem" with their UPI reference.
  `disputes` is extended to rent and deposit payments. NivasGo cannot see UPI transfers, so support records an
  outcome but never moves money.

## Consequences

- Owners can take payments in the app from day one with only a verified UPI ID. The gateway becomes optional per
  payment type.
- With UPI, "paid" depends on the owner's honesty and attention: there is no proof from a bank. Received waits are
  shown to the owner in "Needs you now", and reminders follow at 4 h and 24 h. A booking amount by UPI is therefore
  weaker for the tenant, which is why its default is online.
- UPI apps may refuse a payment link to a personal UPI ID (P2P), or cap it. VERIFY on GPay, PhonePe and Paytm
  before building. The QR code and Copy UPI ID always work, and owners with a merchant UPI ID avoid most limits.
- Disputes about UPI payments can only be mediated, not settled, by NivasGo.
- CLAUDE.md's money rule changes from "payments use the gateway's split settlement" to the wording in this PR.
