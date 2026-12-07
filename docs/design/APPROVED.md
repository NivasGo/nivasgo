# Approved designs

Design freeze (CLAUDE.md, "Working rules"): a new or reworked screen is built only after Srini approves
its design. Add one row per screen before the PR that builds it starts. Fixes, copy changes and bugs on an
approved screen need no new row.

**Baseline:** every screen in `docs/design/screens/` (the design handoff), and every screen shipped
before 2026-12-03, counts as approved as it stands. Reworking one of them needs a new row.

| Screen | Surface (web / owner / admin / app) | Design (canvas link or screenshot path) | Approved by | Date |
| ------ | ----------------------------------- | --------------------------------------- | ----------- | ---- |
| Tenant home: type tabs, stacked search fields, trust strip 2×2, "Available now" with area tabs, "Near your college or office", type cards | app | Follows the approved web design: `docs/design/screens/web/Home.dc.html` (as built in `apps/web/src/app/page.tsx`) | Srini (overnight plan 2026-12-04) | 2026-12-04 |
| Search results: filter chip row and sheets, "More filters" bottom sheet, result cards, "Distance from" (saved place or "Use my location") | app | Follows the approved web design: `docs/design/screens/web/Search.dc.html` (as built in `apps/web/src/components/SearchResults.tsx`) | Srini (overnight plan 2026-12-04) | 2026-12-04 |
| Listing: photo carousel, title block, key facts, "Choose a room" with Notify me, safety, food with today, residents' scores, sticky bar and cost sheet | app | Follows the approved web design: `docs/design/screens/web/Listing.dc.html` (as built in `apps/web/src/app/listing/[slug]/page.tsx`) | Srini (overnight plan 2026-12-04) | 2026-12-04 |
| Type system on every screen: headings Baloo 2 (600/700), body Hind; Telugu Baloo Tammudu 2 / Hind Guntur; type scale retuned (body 17px) | web, owner, admin, app | `docs/design/README.md` ("Type"); before/after screenshots in `docs/qa/2026-12-05-typography/` | Srini (request 2026-12-05) | 2026-12-05 |
| Admin Owner pricing: Plans (list prices, offered or not) and Size categories (bed bands, owners per category, per-owner override with a reason) | admin | Follows the existing admin console screens (Finance, Feature flags) and tokens; screenshots in `docs/qa/2026-12-05-batch/pricing-*.png` | Srini (request 2026-12-05) | 2026-12-05 |
| Admin Pricing rules: list by status, rule editor (who, plans, effect, when, limits, note), What changes preview, Activate / End | admin | As above; `docs/qa/2026-12-05-batch/pricing-rule*.png` | Srini (request 2026-12-05) | 2026-12-05 |
| Admin Price check: pick an owner, plan, billing and date; every rule with why it does or doesn't apply, price, GST and total | admin | As above; `docs/qa/2026-12-05-batch/pricing-check*.png` | Srini (request 2026-12-05) | 2026-12-05 |
| Owner Plan & billing: your plan and price, no-charge period end, next bill, change plan (monthly / annual, promo code), how you pay, GST invoices (PDF, pay) | owner | Follows the owner console screens (Payments, Reports) and tokens; `docs/qa/2026-12-05-batch/billing-*.png` | Srini (request 2026-12-05) | 2026-12-05 |
| Log in, Mobile tab: mobile + password, "Forgot password?", "Use a code instead" (code form as before); sign-up and "Finish creating your account" always offer a password (owners must, tenants optional) | web, owner, app | Follows the existing log-in and sign-up screens and tokens; screenshots `docs/qa/2026-12-05-batch/pw-*.png` | Srini (request 2026-12-05) | 2026-12-05 |
| Forgot password, Mobile tab: mobile → reset code + new password (Email tab: link, as before) | web | Same layout as the existing forgot/reset pages; `docs/qa/2026-12-05-batch/pw-forgot-*.png` | Srini (request 2026-12-05) | 2026-12-05 |
| "Set a password to log in faster" banner (Set password · Not now, asked again after 7 days) | web, owner | A card in the existing style under the header / at the top of the owner console; `docs/qa/2026-12-05-batch/pw-prompt-*.png` | Srini (request 2026-12-05) | 2026-12-05 |
| Guest confirmation: "Set a password to track this request" | web | Added to the existing "Request sent" card; `docs/qa/2026-12-05-batch/pw-guest-*.png` | Srini (request 2026-12-05) | 2026-12-05 |
| Admin "SMS sent per day": total, per day per message, cost at ₹0.25 | admin | Existing admin card and table styles; `docs/qa/2026-12-05-batch/pw-admin-sms-*.png` | Srini (request 2026-12-05) | 2026-12-05 |
| Owner console Account: contact details, password (set / change), authenticator, in the owner nav ("Account"); the app's owner mode gets its own Account screen (password, authenticator, Log out) | owner, app | The existing /account sections inside the owner console shell; `docs/qa/2026-12-05-fixes/local-fresh-owner-account-*.png` | Srini (request 2026-12-05: "Set password from the owner console stays inside the owner console") | 2026-12-05 |
| Owner Today (the owner dashboard): Record rent / Add expense / Add task buttons at the top, received and spent today, cash in hand with the last count, Pending rent, beds available, bills to pay, expense claims waiting, tasks due today and overdue; then requests, highest pending rent, this week | owner, app | Owner console cards and tokens (docs/adr/0032 §5); `docs/qa/2026-12-05-daily-ops/local-fresh-today-*.png` | Srini (request 2026-12-05) | 2026-12-05 |

## Needs design

Screens and documents that are wanted but must not be built until a design is approved and moved into the
table above.

| Screen or document | Surface | Why it is wanted | Asked by | Date |
| ------------------ | ------- | ---------------- | -------- | ---- |
| Monthly statement PDF (per resident and per property) | owner, app | One printable month that equals the ledger: rent, payments, refunds, deposit deductions, pending rent (`docs/design/MONEY-WORDS.md`). Its totals must be covered by `apps/api/tests/test_money_adds_up.py`. | Srini | 2026-12-04 |
| Money book (one property and all properties): entries, Add expense / Add income, reversal with reason, deposits held, cash and bank balances, cash count | owner web, app | Owners keep money in and out, cash in hand and deposits in one place instead of a notebook (docs/adr/0032). Approved by Srini's request; built to docs/design tokens and wording. | Srini | 2026-12-05 |
| Money book: categories, recurring expenses with dues, opening balances | owner web, app | Owner's own categories; salary, internet and lease post as due on their day and are marked paid (docs/adr/0032). | Srini | 2026-12-05 |
| Money book reports: today / this month / range, profit, per category and property, PDF and CSV; monthly summary email | owner web, app, email | Exports for the owner's accountant; not GST filing or double-entry (docs/adr/0032). | Srini | 2026-12-05 |
| Staff: list, salary, advances, payments; expense claims to approve | owner web, app | Cook, cleaner, warden and security pay posts to the money book; staff submit expenses that the owner approves (docs/adr/0032). | Srini | 2026-12-05 |
| Tasks: to-do list with due date, assignee, repeat; starter and system tasks | owner web, app | Owner/warden to-dos, including system tasks for overdue rent, expiring holds and licences, residents on notice, police verification (docs/adr/0032). | Srini | 2026-12-05 |
| Complaints: resident raises and follows progress; owner/warden assigns, updates, closes, records repair cost | tenant web, app; owner web, app | Maintenance issues with a visible timeline for the resident (docs/adr/0032). | Srini | 2026-12-05 |
| Plan limits: over-limit banner (Today, Plan & billing) with Upgrade; a refused addition (add room, add bed, add warden or staff) with the limit and See plans, or "Ask the owner to upgrade the plan" for a warden; "Over a plan limit since" on admin Size categories | owner web, admin | A warning box in the owner console tokens on approved screens (docs/adr/0031 §11); `docs/qa/2026-12-06-plan-limits/local-fresh-*.png` | Srini (decision 2026-12-06) | 2026-12-06 |
| Owner Today on phone: Record rent / Add expense / Add task first, one equal-width row that never wraps (web and app); plan-limit warning as one line "Over your Free plan's limits · Details" that opens to the details and Upgrade; "Set a password" only on Today as a slim one-line bar ("Not now" hides it for 7 days) | owner web, app | Srini's changes to the approved Today (2026-12-06); `docs/qa/2026-12-06-plan-limits/local-fresh-today-*.png` | Srini (decision 2026-12-06) | 2026-12-06 |
