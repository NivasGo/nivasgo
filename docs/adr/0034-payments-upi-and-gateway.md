# 0034 — Two ways to pay: direct UPI and the gateway, chosen by rules

- Status: Accepted with changes (Srini, 2026-12-11). Build PRs change money and need Srini's OK to merge.
- Replaces the "gateway split settlement only" part of [0019](0019-payments-split-settlement.md). The rest of
  0019 still applies: the adapter, signed idempotent webhooks, pay links, receipts and reconciliation.
- Keeps [0017](0017-visits-bookings-holds.md)'s hold at acceptance; the owner now sets its length (12–48 h).
- Plan, data model, estimates and designs: `docs/design/proposals/2026-12-11-payments/`.

## Context

Most rent in Telangana and Andhra PGs is paid by UPI straight to the owner, with no fee. The gateway costs about
2% + GST on each payment, plus 0.25% + GST for each Route transfer (Razorpay's published example), and it needs
KYC and linked-account activation per owner. With gateway-only payments, an owner without an active gateway
account can't take any payment in the app, and every rent payment costs about ₹180 on ₹7,000. Owners also need
the gateway where proof matters: the booking amount from a stranger, and refunds.

## Decision

**1. Two methods behind one "Pay" entry point. NivasGo never holds tenant money in either.**

- **Pay by UPI (direct).** The tenant pays the owner's UPI ID (the property's, if it has its own) from their own UPI app. They can open the
  app with a `upi://pay` link (`pa` = UPI ID, `pn` = the UPI name the owner gave, `am` = amount written from integer
  paise as rupees with two decimals, never a float; `cu=INR`; `tn` = the readable reference `PY-…` or `BK-…`),
  scan a QR code of the same link (behind "Show QR" on phones, shown at once on desktop), or copy the UPI ID. The
  screen says "This should show as <UPI name>", so the tenant can check the name their UPI app shows before paying. The money never passes through NivasGo. The tenant can
  tap **I've paid** and add the 12-digit UPI reference if they like. The owner or a warden (never staff) taps **Received** after seeing
  the amount and reference in their UPI or bank app, or **Not received**, which needs a reason. Received is the
  confirmation: until then nothing counts as paid. Received and Not received are audit-logged with who tapped them.
- **Pay online (gateway).** The 0019 adapter (Razorpay or Cashfree, set by `PAYMENTS_PROVIDER`), split
  settlement to the owner's linked account, signature-verified idempotent webhooks, and refunds through the
  gateway.

Both methods confirm through one database function. It writes the same single ledger row per payment (unique on
`payment_order_id`, as today), the numbered receipt (the existing ledger trigger), a `notify()` receipt to the
tenant and an audit row. Records differ only in `payment_method` (`upi_direct` or `gateway`).

**2. Which methods a payment offers is decided by rules, in this order:**

1. **Kill switch:** the existing `payments.online` flag turns the gateway off everywhere.
2. **Admin rules** (`payment_gateway_rules`, built with the gateway work, after UPI): allow or stop the gateway by city, by operator and/or by payment
   type. The most specific active rule wins: operator + type, then operator, city + type, city, type, everything.
   Every rule has a reason, and every change is audit-logged, like pricing rules (0031).
3. **Owner settings** (`operator_payment_settings`): "Pay by UPI" and "Online payment" can each be turned on or off
   per payment type, but each type keeps at least one on (a CHECK in the database). With no saved choice the defaults are: rent → UPI; deposit → the owner's choice (asked the
   first time, UPI until then); booking amount → online. The owner subscription stays on the gateway's UPI
   AutoPay (0031).
4. **What exists:** UPI needs an active UPI ID that NivasGo has checked. Online needs an active gateway account (`payment_accounts`).

The tenant sees **Pay by UPI** and/or **Pay online** for what remains. If neither remains, the screen says "Pay
the property directly" and the owner records the payment as today. If online was chosen but isn't available
(account not active, admin rule, kill switch), the payment falls back to UPI when the owner has a checked UPI ID.

**3. The owner pays the gateway fee, never the tenant.** There is no convenience fee and no surcharge. The tenant
pays the amount due and the ledger credits all of it. The split to the owner is made after capture, for the amount
minus the fees the gateway actually charged (payment fee + transfer fee + GST, from the payment entity; VERIFY
for both gateways). The fee is posted to the owner's money book (0032) as an "Online payment fees" expense.
Before switching Online payment on, Payment settings shows the expected fee from configured rates
(`GATEWAY_FEE_BPS`, `GATEWAY_TRANSFER_FEE_BPS`, GST), for example "about ₹53 on ₹2,000". The existing platform
fee (0019, off) is unchanged.

**4. The owner's UPI ID: one per operator, optionally one per property, checked once by NivasGo.**

- The owner adds the UPI ID and the name it shows as in UPI apps ("UPI name"), after "confirm it's you" with a code
  to their mobile (allowed use under 0022). A property can have its own UPI ID; otherwise the operator's is used.
  Only an owner can add or change one.
- No paid name check at launch. An admin checks the UPI name against the owner's KYC documents once per UPI ID
  (audit-logged) before tenants are offered Pay by UPI. Until then the owner sees "Waiting for NivasGo to check".
- Pay by UPI tells the tenant "This should show as <UPI name>"; a different name in their UPI app is their cue to
  stop and use Report a problem.
- Every change notifies the operator's owners on all channels and needs a new check. While the new UPI ID waits,
  tenants keep paying the old, checked one (one active and one waiting row per scope, migration 067). When the
  check passes, the old one is replaced. Tenants at the affected properties with a booking amount or rent to pay
  are told by `notify()` (en + te) to check the UPI ID in the app. No message carries the UPI ID itself.
- UPI ID rows never change and are never deleted (a trigger enforces it). Their status only moves forward, and
  whoever added a UPI ID can't check it. Each payment points at the row it was sent to (PR 3), so a later
  change doesn't alter history.
- The UPI ID and UPI name are personal data (a UPI ID often contains a phone number). They are seen only by
  the operator's owners, by the finance or platform admin who checks them (`upi_ids.check`, each read
  audit-logged), and by a tenant with an accepted or confirmed booking or a current stay at that property
  (`GET /v1/me/upi-payees`). They never appear in public endpoints, logs, analytics, URLs, error messages,
  audit details or message text (Srini, 2026-12-11; tests in `test_upi_ids.py`).
- Any UPI ID is accepted, personal or business (Srini, 2026-12-11: no test with real money or real UPI IDs). The
  Add UPI ID screen recommends a business UPI ID (PhonePe Business, Paytm for Business, Google Pay for Business),
  because UPI apps are stricter with payment links to personal IDs. The QR code and Copy UPI ID work either way.
- **Retention** (Srini, 2026-12-11). A UPI ID row is kept for 8 years after it stopped being used (replaced or
  refused, and the last payment sent to it). That is the longest record period for payment records: Income Tax
  Act s.44AA / Rule 6F, and CGST Act s.36. **The 8-year period awaits confirmation by the CA** (go-live check);
  it is one interval in `upi_id_retention_ended()` (migration 068). After that, the retention job removes the UPI
  name and masks the UPI ID in one step, through the one database path that allows it
  (`remove_expired_upi_names()`, migrations 068 and 069). The name becomes "Removed". The UPI ID becomes
  "******" + the last 4 characters before the @ + "@handle", for example `******5678@ybl` (Srini, 2026-12-12).
  One audit row lists the rows; any other change is refused. A data erasure request before then keeps the row
  as a payment record (docs/runbooks/admin-console.md).

**4a. New-owner guard for booking amounts by UPI** (Srini, 2026-12-11). A booking amount comes from a stranger
before move-in, so by UPI it goes straight to the owner only once the operator has a track record: 3 completed
move-ins, or 60 days since NivasGo first accepted one of their UPI IDs (the identity check in this flow). Until
then, booking amounts use the gateway only, whatever the owner's switches say (`upi_new_owner`). Rent and
deposits by UPI are not affected. A finance or platform admin can allow it earlier for one operator, or take that
back. Each change is audit-logged with the reason (`PUT /v1/admin/operators/{id}/booking-upi`).

**5. Bed hold at acceptance (as 0017).** Accepting holds the chosen bed at once ("Accepted (bed held)") under the
existing exclusion constraints, unchanged. The hold lasts `BOOKING_HOLD_HOURS` by default (24 h); the owner can
set 12–48 h for their operator. Unpaid when it ends: the hold lapses, the booking expires and the owner can accept
the next request. A payment confirmed after that (gateway webhook, or Received on a late UPI payment) does not
re-hold the bed: online payments are refunded automatically (0019), and for UPI the owner either accepts again if
the bed is still available or records the refund.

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

- Owners can take payments in the app from day one with only a UPI ID checked by NivasGo. The gateway becomes optional per
  payment type.
- With UPI, "paid" depends on the owner's honesty and attention: there is no proof from a bank. Received waits are
  shown in "Needs you now", with reminders at 4 h and before the hold ends. A booking amount by UPI is therefore
  weaker for the tenant, which is why its default is online.
- The name check is manual and one-off; a paid automatic check can replace it later without changing screens.
- UPI apps may warn on, cap or refuse a payment link to a personal UPI ID; this was not tested. It is a go-live
  check on a real phone; the QR code and Copy UPI ID always remain on the Pay by UPI screen.
- Disputes about UPI payments can only be mediated, not settled, by NivasGo.
- CLAUDE.md's money rule changes from "payments use the gateway's split settlement" to the wording in this PR.

## Addendum, 12 Dec 2026: the gateway transfer, its fee, refunds and chargebacks (PLAN row 6, migration 073)

Needs Srini's OK with the PR. Each point is enforced in `app/payments.py` and migration 073 and has a test in
`apps/api/tests/test_gateway.py`.

- **D1. Transfer after capture.** The order no longer carries the split. When a payment is captured, the webhook
  records one `gateway_transfers` row; the worker's `gateway_settle` job (every minute) sends it, never the webhook
  or a request. The amount is the payment, minus the fee the gateway actually charged (from the captured event;
  Razorpay `fee`, which includes GST; or asked for later), minus the platform fee, minus what the owner owes (D3,
  oldest first, in part if need be). If the fee isn't known yet (Cashfree reports it with the settlement), the
  transfer waits. The amount is fixed once and committed before the first call. Every retry sends the same amount
  under the same reference, after first looking for the earlier attempt, so a transfer is never sent twice.
- **D2. A late payment is never transferred.** A booking amount that arrives after the hold ended is refunded at
  once. NivasGo bears the gateway's fee on it.
- **D3. What the owner owes.** A refund of the owner's payment is paid from NivasGo's gateway balance. Only once
  the gateway has processed it, the owner owes its full amount (`gateway_owed`, one row per refund, so a retry
  never charges twice; a refund that fails is never charged). The worker settles it in two ways only:
  - it takes the money back from that payment's sent transfer, at most what was transferred (one reversal per
    owed amount, fixed reference, looked up after a lost outcome);
  - the rest is deducted from the owner's next transfers, including that payment's own transfer if it wasn't sent
    yet.

  The database refuses settling more than is owed, or taking back more than was transferred. So on a refunded
  payment the owner bears the gateway fee. _Amended by D6:_ the platform fee (off by default) is returned on a
  refund or a lost chargeback: the owner owes only the amount returned minus its platform fee (pro rata for part
  of a deposit; the platform part rounded up), so the owner never bears it.

- **D4. The owner's money book** shows the fee as an expense, "Online payment fees", when the transfer is sent
  (`money_book` source `gateway_fee`). The rent or booking amount stays income in full. Settling what is owed is
  not a second expense.
- **D5. Chargebacks.** Signed `payment.dispute.*` (Razorpay) and `DISPUTE_*` (Cashfree) webhooks are stored in
  `payment_disputes`, idempotently, and their status only moves forward. When one opens, owners and wardens are
  told (`payment.chargeback`) and it is audit-logged. When one is lost, the owner owes its amount (settled as in
  D3, also when the transfer wasn't sent yet), a rent or deposit payment is reversed in the ledger, owners are told
  (`payment.chargeback_lost`), and the payment can no longer be refunded. A part already refunded to the tenant is
  not charged to the owner again (NivasGo contests it with the refund), and then the ledger is not reversed a second
  time. Won or closed changes nothing for the owner.
- **Settling runs one at a time** (a job-wide lock). A take-back is tried 3 times and given up only after its last
  try was looked up at the gateway and not found; then the next transfers carry it.
- **Partial refunds** are allowed for deposits only; the database refuses any other part and any refund above the
  payment. At move-out, `refund_method = "online"` returns all or part of a deposit paid online, through the
  gateway. It needs `ledger.reverse` (owners, not wardens) and writes the `deposit_refund` ledger row with the
  RF- reference.
- **Admin gateway rules** (`payment_gateway_rules`, permission `payments.rules`: finance and platform admins) allow
  or stop online payment by city, owner and/or payment type. The most specific active rule wins: owner + type,
  owner, city + type, city, type, everything. A rule is ended, never deleted. Every change is audit-logged with
  its reason. A stopping rule hides Pay online (`online_stopped`) and `create_order` refuses it. The admin screen
  waits for its design approval; the API ships now.
- **The expected fee** is shown in Payment settings before an owner switches online on: "about ₹53 on
  ₹2,000" (₹53.10, shown in whole rupees).
  It comes from the configured rates `GATEWAY_FEE_BPS`, `GATEWAY_TRANSFER_FEE_BPS` and `GATEWAY_FEE_GST_BPS`.
- **Provider differences (VERIFY in test mode, go-live list).** On Razorpay, the transfer is
  `POST /payments/{id}/transfers` and a take-back is `POST /transfers/{id}/reversals`. On Cashfree, the transfer
  is the Easy Split split after payment and the fee comes from the settlement. Cashfree has no reversal API, so
  what an owner owes is always deducted from their next splits; NivasGo's balance carries it until then. A
  test-mode run with real keys is a go-live check that needs Srini.

## Addendum, 13 Dec 2026: booking-amount transfers held until move-in (migration 074)

Needs Srini's OK with the PR. Enforced in `app/payments.py` and migration 074, tested in
`apps/api/tests/test_gateway_hold.py`.

- **D6. Held until move-in.** A booking amount's transfer is sent **on hold**, with no end date at the gateway: only
  NivasGo's worker (`gateway_settle`) releases it. NivasGo's hold ends at move-in, or at the latest at the end of
  the booking's move-in date plus `BOOKING_TRANSFER_HOLD_DAYS` (default 3; IST), and never more than 40 days after
  payment. A confirmed booking has no other cancellation deadline: it can be cancelled until move-in, so that is
  the window. At move-in the hold is shortened to now. Rent and deposit transfers stay immediate.
- **When the worker does not release.** Once the hold has ended, the worker releases the transfer, except:
  - while a chargeback on that payment is open;
  - while the owner owes anything on that payment;
  - when a refund took it back, or tried to;
  - when it was taken back in full.

  A failed release is retried every 15 minutes. The database lets a hold only be shortened, never extended or
  added later, and a release happens once.

- **A refund before release comes from the held transfer**, never from NivasGo's balance. A full refund of a
  booking amount whose transfer isn't released yet takes the transfer back **in the same gateway call**: Razorpay
  `reverse_all`, Cashfree `refund_splits` on the vendor's held share. It is recorded as settled (`with_refund`).
  The gateway's fee on the payment, which the gateway doesn't return, is deducted from the owner's next transfer,
  as in D3. Edge cases:
  - **Retries.** The decision to take the transfer back is made once, at the refund's first attempt, which is
    committed before the call. Every retry repeats it exactly, even after the window has ended, because an earlier
    attempt may have gone through. A retry also waits while an earlier attempt's outcome is unknown. Only if the
    gateway has refused the take-back for a whole day, each refusal confirmed as not at the gateway, does the
    refund go without it: the tenant isn't kept waiting. NivasGo's balance pays it, and the still-held transfer is
    taken back by the worker.
  - **While such a refund is on its way,** nothing owed on that payment is taken back or deducted elsewhere. When
    it is processed, what it took back settles what is owed on the payment, oldest first, including a chargeback
    lost meanwhile. In all, the owner never owes more on one payment than their share of it.
  - **Lost outcome.** A refund found later at the gateway is recorded with what its own attempt took back
    (matched by our reference), so the owner is never charged twice. A refund made in the gateway's dashboard took
    nothing back.
  - **The transfer's send is unresolved** (a failed attempt not yet looked up): the refund waits
    (`transfer_in_progress`), for at most 3 send attempts. After that, the tenant is refunded from NivasGo's
    balance, and the owner owes it if the transfer turns out to have gone.
  - **The transfer isn't sent yet:** it waits while a refund is on its way, then is sent minus what is owed,
    usually ₹0.
  - **Money that stays held for support:** a cancelled booking whose refund failed after taking the transfer back,
    and on Cashfree an owed amount on a held split (Cashfree can't take a split back). The worker logs an error every
    run while any transfer is held more than 7 days past its window.
- **How each gateway holds and releases.** This comes from the providers' docs (12 Dec 2026) and must be
  **verified in the sandbox**.
  - **Razorpay Route:**
    - `POST /payments/{id}/transfers` with `on_hold: true` and no `on_hold_until`, so the hold has no end date.
    - `PATCH /transfers/{id}` `{"on_hold": false}` releases it. Settlement follows by the next working day, never
      earlier than the linked account's settlement schedule.
    - A refund with `reverse_all` reverses the payment's transfers before refunding. Razorpay refuses it on
      partial refunds.
    - Still to check in test mode: that `reverse_all` takes back a transfer while it is on hold, and what
      happens to the transfer if the refund itself fails.
  - **Cashfree Easy Split:**
    - Every vendor settlement is deferred by the dashboard setting **Defer by days**. Set it to 40; Cashfree's
      limit is 45 days from the payment, and it can't be extended.
    - So every split, held or not, is made payable by
      `PUT /api/v2/easy-split/orders/{order}/settlement-eligibility/vendors/{vendor}`
      `{"settlementEligibilityDateUpdate": "<now, IST>"}` (`release_transfer`): at release for a booking amount,
      at once for rent and deposits. The worker retries it, so a failure never leaves rent deferred.
    - Per Cashfree's FAQ, a refund deducts from both merchant and vendor balances, **including the held share**;
      `refund_splits` names the vendor's part.
    - Still to check in the sandbox: that endpoint and its host, and `refund_splits` on a held share.
    - **Known limit:** Cashfree settles every deferred split on its own when the deferral ends, 40 days after
      payment. After that, an open chargeback or an owed amount no longer keeps a Cashfree split held. Only the
      next transfers, or support, recover it.

## Addendum, 13 Dec 2026: when a booking amount may be paid online (Srini, 13 Dec 2026)

- **D7. Within 30 days of the move-in.** A booking amount is offered online only when the booking's move-in date
  is at most 30 days after the day of payment (IST). The owner's transfer is held until the move-in (D6), and
  Cashfree can defer a split 45 days at most. Further out, the tenant sees why
  (`online_move_in_far`: "You can pay the booking amount online from 30 days before your move-in date"), and Pay
  by UPI stays as the owner set it. `create_order` refuses it too (409 `online_move_in_far`), so it isn't only
  hidden. Where online is then the only way to pay (the new-owner guard sends booking amounts to the gateway, or
  the owner takes them online only), Request to book refuses a move-in more than 30 days away (422
  `booking_request_too_early`, `counts.window_days`): "You can request this bed from <move-in − 30 days>", so no
  booking is accepted that can't be paid. Owners allowed booking amounts by UPI still take it (UPI until the window).
  Enforced in `app/pay_options.py` (`move_in_too_far`), `app/payments.py` and `app/requests.py`
  (`_check_payable`); tested in `tests/test_upi_payments.py` (guard × window × UPI owner).
- **D8. Prefer Razorpay for booking amounts, if the sandbox confirms its hold has no fixed limit.** If confirmed,
  booking amounts go through Razorpay even where Cashfree is used for rent, because Cashfree's hold is capped at
  45 days. This is not built yet: `PAYMENTS_PROVIDER` picks one gateway for everything. Choosing a gateway by
  payment type comes with the sandbox result.
