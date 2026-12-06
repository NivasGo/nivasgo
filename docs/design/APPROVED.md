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
| Log in, Mobile tab: mobile + password, "Forgot password?", "Use a code instead" (code form as before); sign-up and "Finish creating your account" always offer a password (owners must, tenants optional) | web, owner, app | Follows the existing log-in and sign-up screens and tokens; screenshots `docs/qa/2026-12-05-batch/pw-*.png` | Srini (request 2026-12-05) | 2026-12-05 |
| Forgot password, Mobile tab: mobile → reset code + new password (Email tab: link, as before) | web | Same layout as the existing forgot/reset pages; `docs/qa/2026-12-05-batch/pw-forgot-*.png` | Srini (request 2026-12-05) | 2026-12-05 |
| "Set a password to log in faster" banner (Set password · Not now, asked again after 7 days) | web, owner | A card in the existing style under the header / at the top of the owner console; `docs/qa/2026-12-05-batch/pw-prompt-*.png` | Srini (request 2026-12-05) | 2026-12-05 |
| Guest confirmation: "Set a password to track this request" | web | Added to the existing "Request sent" card; `docs/qa/2026-12-05-batch/pw-guest-*.png` | Srini (request 2026-12-05) | 2026-12-05 |
| Admin "SMS sent per day": total, per day per message, cost at ₹0.25 | admin | Existing admin card and table styles; `docs/qa/2026-12-05-batch/pw-admin-sms-*.png` | Srini (request 2026-12-05) | 2026-12-05 |

## Needs design

Screens and documents that are wanted but must not be built until a design is approved and moved into the
table above.

| Screen or document | Surface | Why it is wanted | Asked by | Date |
| ------------------ | ------- | ---------------- | -------- | ---- |
| Monthly statement PDF (per resident and per property) | owner, app | One printable month that equals the ledger: rent, payments, refunds, deposit deductions, pending rent (`docs/design/MONEY-WORDS.md`). Its totals must be covered by `apps/api/tests/test_money_adds_up.py`. | Srini | 2026-12-04 |
