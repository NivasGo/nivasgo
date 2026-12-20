# AutoPay for rent (UPI AutoPay via Razorpay, Route to the owner): plan (not built)

Status: proposal; designs not yet approved (no APPROVED.md row). AutoPay is the first post-launch feature, not a launch
blocker. Build PRs change money and need Srini's OK to merge.

## What Razorpay's docs say (read 2026-12-20)

| Question | Answer | Source |
| --- | --- | --- |
| Per-debit limit with no extra approval | ₹15,000. Above it the tenant approves that debit with the UPI PIN. ₹1,00,000 only for MCCs 5413, 5960, 6012, 6211, 6300, 6381, 6399, 6529 (rent/housing is not one). | recurring-payments/overview/integrate, upi/faqs |
| Most a mandate can be set to | ₹1,00,000 for a monthly mandate (₹25,000 for "as presented"); minimum ₹1. | integrate ("Limits by MCC") |
| Pre-debit notice | Razorpay sends it through the tenant's bank at least 24 h before each debit. We create the order with a `notification` object, then the payment once 24 h have passed. Not on the last day of the cycle. | recurring-payments/upi, create-subsequent-payments |
| Failed debit | With the `notification` object Razorpay does **not** retry. | create-subsequent-payments |
| Route on recurring payments | **Not stated anywhere.** Orders can carry `transfers`; transfers can also be made from any captured payment. Neither page mentions recurring. Route is stopped for accounts refused in the RBI review (from 1 Jan 2026). | route/apis, route/faqs |

So Route on AutoPay must be proved in Razorpay test mode (and asked of Razorpay support) **before** any build. If neither
way works, AutoPay would put tenant money in our account, which our rules forbid, and we stop.

## How it works

- Only where the owner has Pay online on and a linked account (ADR 0034). Cash, Pay by UPI and Pay online stay as they are.
- The tenant sets it up (monthly UPI mandate; most it can charge = rent + room for electricity, suggested from the last
  3 bills, rounded up to ₹500; the tenant can change it). Changing the most it can charge means approving a new mandate.
- Each month: meter readings close 3 days before the due date; 2 days before, we create the order with the bill
  (rent + that month's electricity) and Razorpay sends the notice; on the due date we take the payment, with the
  transfer to the owner. Confirmed through the one confirm function: one ledger row, receipt, notify().
- Failed or not approved (over ₹15,000): no retry. The amount simply stays **Pending rent** with the reason; the
  tenant gets the reminder at once (WhatsApp/SMS/email, from templates) and the usual rent reminders after that.
  AutoPay stays on for the next month. A bill above the most it can charge is not taken; the tenant is told to
  raise it, and the bill stays Pending rent.
- Turned off by the tenant (here or in the UPI app, via the `token.*` webhooks) or at move-out (we cancel the mandate).
  Owners see the status only; they can't switch it on, change it or turn it off.
- Webhooks signature-checked and idempotent; the mandate token is stored, the tenant's UPI ID only masked; audit rows
  for set up / turned off; operator scoping with another-operator-404 tests.

## Needed first: meter readings (none exist today)

Listings record "metered, ₹10 a unit", but there is no per-resident reading or electricity charge. AutoPay can only
take electricity once the owner/warden records a monthly reading (screen 5). Without it, AutoPay takes rent only and
electricity stays Pending rent.

## Estimate (agent time)

1. Razorpay test-mode check of AutoPay + Route (both ways), on your test keys with Recurring switched on: ~1 h. Blocks the rest.
2. Meter readings (migration, owner/warden screen web + app, electricity in Pending rent, tests): ~6 h, one PR.
3. AutoPay (migration for mandates and debits, Razorpay adapter + simulated one, worker job, webhooks, tenant screens
   web + app, owner views, 6 message templates en + te, tests, e2e, emulator check): ~16 h, one PR.

About 23 h in total. Two PRs, each needing your OK to merge, plus one independent review (money).

## Srini's decisions (2026-12-20)

1. Rents over ₹15,000: offer AutoPay, with the monthly PIN approval clearly labelled.
2. Failed debit: no automatic retry; it falls back to Pending rent and the reminder.
3. Meter readings are built first, on their own (feature/meter-readings).
4. Razorpay test account (checked 2026-12-20): Recurring (UPI AutoPay) is on (a mandate order is created); Route is
   not (linked accounts answer 403) and has to be switched on by Razorpay support before AutoPay + Route is tested.

Screens: `png/` (390 en + te; 1440 for setup and the owner list). New strings with Telugu drafts are listed in README.md.
