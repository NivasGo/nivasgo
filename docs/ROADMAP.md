# NivasGo roadmap

The product is built in phases, one pull request each, in this order. Phases 1–2 (foundations,
login/roles, uploads, notifications) shipped in v0.2.0 (see CHANGELOG.md). Every phase ships
production code, not demos: design-matched screens on web, admin and mobile in English and Telugu,
loading/empty/error/permission states, client + server validation, 360px and screen-reader support,
API tests and a Playwright flow, and an updated `packages/i18n/REVIEW-te.md`.

**Integrations are built in the phase that first needs them**, each as an interface + a simulated
dev adapter + the real adapter, selected by environment variables. Unconfigured services degrade
gracefully. Secrets only come from the environment or a secret manager, never the database. Every
variable is listed in `docs/runbooks/go-live-config.md`.

PRs that change money, privacy/personal data, auth/roles or authority access carry the label
`needs-srini-review` and are listed in `docs/REVIEW-QUEUE.md`; later phases stack on them.

| Phase | Scope | Integrations introduced | Review label |
| ----- | ----- | ----------------------- | ------------ |
| 3. Search & listings | PostGIS search (city, locality, landmark, "near me"), filters (gender, rent, sharing, AC, bath, food, veg, amenities, verified, move-in date), sorts (relevance, rent, distance, recently updated; rating in phase 7), counts, cursor pages; availability with freshness ("Updated today", hidden after 7 days); listing page (gallery, rooms & rent, amenities, food menu, house rules, verification, approximate location); shortlist; city + locality + locality×type SEO pages with metadata, JSON-LD and sitemap; web home/search/listing; mobile tenant home/search/listing. Listing content model (amenities, rules, food menu, deposits). | Maps & geocoding (Google, Ola Maps, MapmyIndia, simulated) + `integration_events` health log | yes: public location exposure (fuzzed `public_location`) |
| 4. Visits & bookings | Visit and booking state machines (DB-enforced transitions), bed holds as exclusion constraints together with stays, expiry jobs, owner inbox (web, mobile, WhatsApp quick replies), tenant "Bookings & visits", notifications for every transition, address/phone reveal only after acceptance. | Message fallback chain SMS → WhatsApp → email (never silently lost); SMS DLT via MSG91 and Gupshup; push | yes: address reveal, personal data in bookings |
| 5. Owner console | Onboarding wizard, property/room/bed builder, listing & photo editor, bed map, residents, move-in (resident consent by OTP, masked ID upload), move-out and deposit refund, pending rent, compliance documents and CCTV checks, team & roles, exports (resident register CSV/PDF, rent roll), reports. | PDF rendering | yes: resident personal data, roles |
| 6. Payments | Booking amount, rent invoices, UPI payment links, receipts PDF (en/te), deposits and refunds, reconciliation job, platform fee settings (off by default), GST-ready invoice data. | PaymentProvider: Razorpay Route (default), Cashfree, simulated checkout with success/failure/pending/refund + webhooks | yes: money |
| 7. Reviews & ratings | Verified-stay eligibility, moderation queue, owner replies, derived metrics (deposit refund reliability, reply time), Bayesian average, rating sort. | — | review (personal data in reviews) |
| 8. Admin console | Verification queues, listing/photo/review moderation, bookings and disputes, finance and reconciliation, template registry, users and DPDP data requests (export, delete), audit log viewer, feature flags, Integrations page (status, last success/failure, send test). | Integration status + test sends for every adapter | yes: personal data, roles |
| 9. Authority access | Authority orgs and jurisdictions, compliance views, resident-data requests with legal reference, two-person approval, time-boxed read-only grants, watermarked exports, monthly transparency report. | — | yes: authority access |
| 10. Mobile app | Tenant and owner modes for every flow above, push, deep links, offline queue for owner actions, EAS build profiles. | Expo push (real), EAS | yes: auth/session on device |
| 11. Launch hardening | Security review (OWASP ASVS L2), rate limits, observability, privacy-safe first-party analytics events, backups and restore drill, load test, legal pages (terms, privacy, refunds, grievance officer), infrastructure as code for AWS ap-south-1 + Cloudflare (written and validated, not applied). | Observability exporters | yes: security, privacy |

## Cross-cutting rules

- Availability is derived (stays + holds), never typed. Money is integer paise. The ledger is append-only.
- No demo text in application code: demo content lives only in the seed (`is_demo`).
- Public responses carry no personal data, no address and no exact coordinates.
- Each PR description: what was built, Playwright screenshots of key screens, tests added, and
  skipped/stubbed/assumed items.
