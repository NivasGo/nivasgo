# Batch 2026-12-05: final report

Srini's batch of 5 December: fix groups A–E, password login on mobile, flexible owner pricing, then a walk through
`docs/runbooks/local-verify.md` (T1–T7, O1–O8). Everything ran locally. Each PR was merged on fully green CI
after it was checked on screen at 390 and 1366 (H2). Screenshots are in this folder.

## Merged

| PR   | What                                                                                                                                | Merge commit      |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| #105 | A: request and acceptance messages reach owner and tenant at once (quiet hours no longer hold them)                                 | 049dc04           |
| #100 | A booking keeps the rent and room type the tenant chose                                                                             | 8602054           |
| #106 | B: data truth (veg-only menu, room types that differ, Safe Stay badge with its reason)                                              | 5651934           |
| #108 | D: owner Payments (Record a payment first on phones, who owes, prefilled) and dashboard wording                                     | 1e8da0d           |
| #109 | E: search cards measure every distance from the place searched                                                                      | 1f34076           |
| #107 | Password login on mobile (Mobile tab = mobile + password), ADR 0022 update, admin "SMS sent"                                        | in 624a763 (#110) |
| #110 | C: tenant request flow (guest stays signed in, request-sent summary, consent errors by the button, codes submit on the sixth digit) | 624a763           |
| #111 | Flexible owner pricing (ADR 0031): plans, size categories, rules, Price check, What changes, Plan & billing, GST invoices           | 22df891           |

#107 merged as part of #110: #110 carried #107's final head, so GitHub marked #107 merged too. That saved a CI cycle.

Nothing is waiting for Srini's OK (Srini's instruction: merge everything on green CI after checking on screen).

## New screens: screenshots at 390 and 1366

| Screen                                                                                                                                                              | Files                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Log in, Mobile tab (mobile + password, "Use a code instead"), wrong password, after login                                                                           | `pw-login-mobile-*`, `pw-login-wrong-password-*`, `pw-after-password-login-*`, `pw-login-use-code-*` |
| Sign-up with password (tenant optional, owner required)                                                                                                             | `pw-signup-tenant-390x844`, `pw-signup-owner-*`                                                      |
| Forgot password by mobile code                                                                                                                                      | `pw-forgot-mobile-*`, `pw-forgot-mobile-code-*`, `pw-forgot-mobile-done-*`                           |
| "Set a password to log in faster" (site and owner console)                                                                                                          | `pw-prompt-tenant-*`, `pw-prompt-owner-*`                                                            |
| Admin "SMS sent per day"                                                                                                                                            | `pw-admin-sms-*`                                                                                     |
| Request flow: guest choice, consent and Terms errors beside their boxes, code step, request-sent summary with "Set a password to track this request", visit summary | `c-*`                                                                                                |
| Admin Owner pricing: Plans, Size categories with owner overrides                                                                                                    | `pricing-plans-*`, `pricing-categories-*`                                                            |
| Admin Pricing rules: list, active rule, new rule, draft with What changes                                                                                           | `pricing-rules-*`, `pricing-rule-active-*`, `pricing-rule-new-*`, `pricing-rule-draft-*`             |
| Admin Price check (with and without a draft rule); finance read-only view                                                                                           | `pricing-check-*`, `pricing-check-draft-1366`, `pricing-finance-view-1366`                           |
| Owner Plan & billing: before, plan chosen, paid; Telugu                                                                                                             | `billing-before-*`, `billing-chosen-1366`, `billing-paid-*`, `billing-te-390`                        |

`pw-guest-*` show #107's first guest design (a one-time ticket). #110 replaced it: the guest now stays signed in
and sets the password on the summary. `c-guest-book-sent-*` and `walk-T2-sent-390` show the current design.

## What I saw on screen

- **A (#105):** at 3:09 AM IST the owner's SMS for a new booking request and a new visit request reached Mailpit
  within a second, in Telugu (the owner's language). The tenant's "accepted" SMS gives the ₹2,000 booking amount
  and its deadline, and the Bookings page shows "Bed held for you · 23 h 59 m left" (`a-*`).
- **#100:** the booking card shows ₹7,500 for Room 102, the rent shown on the listing (was ₹7,000). The owner
  sees "Room 102 · Bed B".
- **B (#106):** the veg listing shows only veg food; room types show their floor; the dashboard and the public
  listing agree on the Safe Stay badge and say why it is off. Checked in Telugu at 390 too.
- **D (#108):** on a phone, Record a payment comes first; only residents who owe are listed, with the amount
  prefilled; after billing it says "December rent already added."
- **E (#109):** searching "Hitech City", every card reads "… from Hitech City" (was "400 m from Durgam Cheruvu
  Metro").
- **Password login (#107):** the Mobile tab logs in with mobile + password. A new tenant had exactly 1 SMS after
  sign-up and 2 password logins (Mailpit). The admin "SMS sent" page shows SMS per day, per message and the cost.
- **C (#110):** a guest who schedules a visit stays signed in and lands on "Request sent". It shows the visit,
  when the owner replies, what happens next, and "Set a password to track this request". Missing consent or
  Terms shows the error beside the box, just above the button. The sixth digit of a code submits the form.
- **Pricing (#111):**
  - **Plans:** Free ₹0, Basic ₹199, Standard ₹399, Pro ₹799; annual 10 ×.
  - **Size categories:** Small 0–20, Medium 21–60, Large 61+, with owners counted per category.
  - **Rules:** the three seeded rules (Hyderabad Small ₹149; Vijayawada first 3 months at no charge; Medium ₹149
    for 2027 Q1) are active locally.
  - **Price check** for Sri Sai Hostels (58 beds, Medium) on 15 Jan 2027: list ₹199; Hyderabad Small doesn't apply
    (different category); Vijayawada doesn't apply (different city); Medium ₹149 applies. GST ₹26.82, total ₹175.82.
  - **New draft rule** "Hyderabad Medium 20% off": What changes says 3 owners match and 0 change price today. All
    three are on Free, which rules never touch.
  - **Owner Plan & billing:** Free → Standard monthly gave invoice NGS/26-27/000001 for ₹470.82 with GST. It was
    paid through the simulated gateway and shows "Paid", with a PDF download. The page reads correctly in Telugu.

## Runbook walk (final main, local stack, 390; owner steps also at 1366)

Script: `packages/e2e/shots/walk.shots.ts`. Screenshots: `walk-<step>-*.png`.

| Step | Seen                                                                                                                                                                                                                                                             | Verdict                       |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| T1   | 7 places, "22 beds available", photos, locality only, no map pins. Cards say "From ₹9,000 a month", not "per bed / month" (the listing page does).                                                                                                               | OK, wording gap               |
| T2   | New mobile → code in Mailpit → "Request sent" summary, signed in, with set-a-password.                                                                                                                                                                           | OK                            |
| T3   | Sign up with name, mobile, terms, code → logged in; "Bookings & visits" in the menu. The /signup route asks for the name up front, so "Finish creating your account" doesn't appear.                                                                             | OK (runbook text out of date) |
| T4   | Request to book → "Request sent", BK- reference, no address or contact.                                                                                                                                                                                          | OK                            |
| O4   | Owner accepts and picks Room 102 · Bed C → "Accepted (bed held)"; bed map shows Held for booking; tenant SMS `booking.accepted` in Mailpit.                                                                                                                      | OK                            |
| T5   | Simulated gateway → Pay → "Confirmed (paid)", PY- reference, address, Call and WhatsApp the owner.                                                                                                                                                               | OK                            |
| T6   | Fail → "The payment did not go through. Nothing was charged"; Pay button offered again.                                                                                                                                                                          | OK                            |
| O5   | Consent code from Mailpit confirms itself (sixth digit); resident appears in Residents.                                                                                                                                                                          | OK, see follow-ups 1–2        |
| O6   | Cash ₹2,000 recorded: Pending rent ₹42,290 → ₹40,290; receipt PDF opens.                                                                                                                                                                                         | OK                            |
| O7   | Move-out needs a reason; ₹7,000 − ₹500 deduction = ₹6,500 refund, "Deductions + refund = deposit held"; bed 102 C Available afterwards. The resident panel afterwards still shows pending rent and deposit ₹0, and no statement with the deduction is on screen. | Partly OK (follow-up 3)       |
| O8   | Warden sees Residents and the bed map; no Team or Reports at 390 or 1366.                                                                                                                                                                                        | OK                            |
| T7   | The demo tenant's Reviews page says reviews open after 30 days at a place; the seed has no stay that old.                                                                                                                                                        | Couldn't do                   |
| O1   | List your property → sign up with email + password → verification email in Mailpit → "Your email is verified" → onboarding.                                                                                                                                      | OK                            |
| O2   | Property added and in the switcher. The dashboard explains why it isn't in search (instead of a "Hidden from search" mark).                                                                                                                                      | OK (runbook text out of date) |
| O3   | 2-sharing and 3-sharing rooms: 5 beds Available on the bed map.                                                                                                                                                                                                  | OK                            |

No console errors and no HTTP errors in the final run. The walk's checks for raw ids and banned words on screen
found nothing.

## Could not finish or check

- **Real subscription payments:** outside the simulated gateway, paying a plan returns 503 `payments_unavailable`
  and the page says so. A real gateway (UPI AutoPay / card mandates) is a paid service and needs Srini's OK.
- **GST details:** SAC 998315 and the GST state (Telangana) need our CA to confirm. `NIVASGO_GSTIN` is empty
  locally.
- **Mobile app:**
  - no Plan & billing screen;
  - the Bookings screen has no rich request summary (the web has both);
  - app screens were checked only through CI's Maestro run.
- **T7:** not possible with the current seed (no stay old enough to review).
- **Plans:** carry prices only, no feature lists.

## Follow-ups found on the walk (not fixed in this batch)

1. Move-in from a booking pre-fills only the tenant's first name as Full name.
2. Move-in: "Deposit received now" is ticked but Deposit starts empty; left as is, the deposit held is ₹0.
3. After move-out, the resident panel still shows pending rent and ₹0 deposit, and has no settlement statement.
4. The resident panel shows the raw ID type ("aadhaar · XXXX-XXXX-4321") instead of its label.
5. At 390 the Residents table cuts off the Pending rent column, and the bed tile cuts "Held for booking".
6. Search cards say "a month" instead of "per bed / month".
7. Runbook text for T3 and O2 is out of date (see the table).
8. The "Today" tag on the food menu follows the browser's date, not IST.
9. Re-seeding gives properties new slugs; cached search and listing pages kept the old slugs for a few minutes,
   so a request page 404'd. This only happens after a local re-seed.

## Tests and CI notes

- CI found two e2e problems on #110, both fixed before merging:
  - the full suite now sends more login codes than the per-IP hourly limit allows, so specs clear the counters
    before each login;
  - the "Password set" line disappeared when the page re-rendered.
- It also found a time-of-day flake in the seed: Sri Sai's beds could say "updated yesterday" early in the IST
  morning. Fixed.
- Locally run: pricing, permissions, access sweep, health, mobile password and worker queue API tests; e2e
  `accounts`, `bookings`, `owner`, `contact`, `listing-page`, `owner-mfa`, `admin-console`, `payments` and
  `search-results`.
