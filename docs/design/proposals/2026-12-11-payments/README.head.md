# Payments by UPI and online: design proposal (2026-12-11)

For Srini's approval, together with `PLAN.md` and ADR 0034. Design only: nothing here is built, and
`docs/design/APPROVED.md` is not changed. Mockups are static HTML using the real tokens (`tokens.css` is the
generated `@theme` block of `packages/ui-tokens`). Demo data: Indigo Co-living, owner Ramesh Kumar, tenant Kiran,
BK-HPG6U3 (booking amount ₹2,000), PY-7K2Q9M (rent ₹7,000). The QR is a drawn placeholder. Re-render with
`node docs/design/proposals/2026-12-11-payments/build.mjs` (writes `png/` and this README from `README.head.md`;
set `PW` to Playwright's `index.mjs` if it is not found).

Surfaces: screens 1 to 3 look like the tenant app at 360 and 390 and the tenant website at 1440. Screens 4 to 7
look like the owner console (phone: header and bottom bar; 1440: grouped sidebar, trimmed to a few rows). Screen 8
is the admin console (Menu button on phones, sidebar at 1440). Each screen shows two states where the plan asks
for them (3: waiting and not received; 5: reason sheet and late payment; 7: step 1 and waiting for the check).
