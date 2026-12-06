# 0031 — Owner pricing: plans, size categories, pricing rules, price lock and GST invoices

- Status: Accepted (Srini, request 2026-12-05)
- Date: 2026-12-05
- Related: [0019](0019-payments-split-settlement.md) (tenant payments; this ADR is about what owners pay NivasGo),
  [0029](0029-permissions-and-scope.md) (permissions), [0015](0015-notifications.md) (messages)

## Context

Owners pay NivasGo a subscription. Prices must be able to differ by place and size (a 12-bed PG in
Vijayawada is not a 150-bed hostel in Gachibowli) and must allow launch offers ("first 3 months at no
charge in Vijayawada", "Medium at ₹149 for 2027 Q1") without a code change for each one. An owner must
always be able to see why they pay what they pay, and nobody may be surprised by a price rise.

## Decision

1. **Plans** (`billing_plans`): Free ₹0, Basic ₹199, Standard ₹399, Pro ₹799 per month; annual is 10 ×
   monthly. Prices are integer paise, before GST. A CHECK keeps Free at ₹0; rules never apply to Free.
   Each plan also lists what it **includes** (migration 045, Srini 2026-12-05): feature keys (listing, visits
   and booking requests, bed map, pending rent reminders, police register, online rent, reports, priority
   support; words in `@nivasgo/i18n` `billing.feature.<key>`) and limits (properties, beds, warden and staff
   accounts; empty = no limit). Admins edit them on the Plans tab (`pricing.plan_includes_update` in
   `audit_log`); owners see them on each Plan & billing card as "Everything in <previous plan>, plus:" and
   the limits. The limits are **shown, not enforced yet**: enforcing them needs a decision on owners already
   over a limit (seeded and real owners on Free with several properties), so it is a later change.
2. **Size categories** (`billing_bands`): Small 0–20 beds, Medium 21–60, Large 61+, counted over the owner's
   active beds in all properties. The bands are contiguous (a deferred constraint trigger). An admin can set
   one owner's category by hand, with a reason (`operator_billing.band_override`).
3. **Pricing rules** (`pricing_rules`):
   - _Who_: states, cities, localities, size categories, place types or named owners (empty = everyone).
     An area (state, city or locality) applies to an owner only when **all** their properties are inside
     it (Srini, 2026-12-05): a Hyderabad offer doesn't reach an owner who also has a place in Vijayawada.
     None inside gives the usual reason ("Different city"); some but not all gives
     `skip.not_all_places_in_area`, shown in Price check. The "What changes" preview counts owners the same
     way. A place type still matches when one of the owner's properties is of that type.
   - _Plans_ it applies to; _effect_: set price, % off, ₹ off, or no charge (annual amounts are × 10).
   - _When_: a date window and/or the first N days or months after the owner joined.
   - _Limits_: the first N owners (`pricing_rule_redemptions`), an optional promo code.
   - _Priority_: the **most specific** matching rule wins (named owners > locality > city > state, then
     category, place type, promo code, the priority number, then the newest). Rules don't add up unless a
     rule is marked **stackable**; stackable rules apply after the winner, in the same order.
   - Status draft → active → ended. A database trigger allows only that path and freezes an active rule:
     it can only be ended. Who made, activated and ended it, and when, is kept; an internal note is
     optional.
4. **Price lock and notice**: an owner keeps the price of their current period until renewal
   (`locked_price_paise`). If the renewal price is higher than the last bill (a list price rise or an
   admin ending a rule they relied on), they are told by email and in the app 30 days ahead and keep the
   old price until then.
5. **Bills** (`subscription_invoices`): GST invoices numbered `NGS/yy-yy/nnnnnn` per financial year; the
   GST split (CGST + SGST inside `NIVASGO_GST_STATE`, else IGST) and SAC are snapshotted on the invoice. A
   trigger keeps amounts immutable and allows only due → paid or due → void. Upgrades start now and
   bill only the rest of the period (unused credit off); downgrades start at the next bill.
6. **Payment**: UPI AutoPay or card through the payment gateway's subscription product (adapter
   in `app/billing.py`; `simulated` locally). Until a real subscription gateway is set up the API answers
   `503 payments_unavailable` outside simulation and the owner page says so.
7. **Unpaid**: 7 days' grace (`SUBSCRIPTION_GRACE_DAYS`), then the owner moves to Free. The listing stays up
   and residents' data is never locked; the due invoice is voided with the reason shown.
8. **Reminders** through `notify()` (registered en + te templates): no-charge period ending (7 days and 1
   day before), price increase (30 days ahead), bill due, moved to Free, paid. The worker runs the daily
   billing job (`owner_billing`, hourly check).
9. **Access**: `pricing.read` (platform admin, finance) and `pricing.manage` (platform admin only) in
   `app/permissions.py`; owners get `plan.read` and `plan.manage` for their own operator. Every admin
   change (plans, categories, overrides, rules, activation, ending) writes `audit_log`, activation with the
   "What changes" numbers (owners affected, monthly revenue change).
10. **Tools**: the admin console has Plans, Size categories, Rules (with a "What changes" preview) and a
    step-by-step **Price check** that shows each rule and why it does or doesn't apply, for a real owner
    (today's facts) or a **hypothetical owner** (state, city, locality, size category, place type, join date;
    with the check date, plan and promo code). Owners have
    **Plan & billing** in the owner console.

## Consequences

- Launch offers are data, not deploys; the preview and price check make their effect visible before
  activation.
- An admin ending a rule can raise prices only after 30 days' notice, so ending is safe to do at any time.
- Open: the SAC code (998315) and the GST state need confirmation by our CA; the real subscription gateway
  (Razorpay Subscriptions or Cashfree Subscriptions) is a go-live item and needs Srini's OK as a paid service.
