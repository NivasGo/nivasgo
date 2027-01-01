# Public pages before PROD — 1 Jan 2027

Local stack built from branch `fix/public-pages-prod` (`pnpm local:up`), seed demo data only. Taken with
`packages/e2e/shots/public-pages.shots.ts`: 390 px in English, Telugu and Hindi, 1366 px in English. Full-page
shots show the phone bottom bar part-way down the page: that is the fixed bar caught by the full-page capture, not
the layout.

| Page                      | Shots                                                             | What to look at                                                                                                                                                  |
| ------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Privacy policy            | `{en,te,hi}-privacy-390.png`, `en-privacy-1366.png`               | Draft banner, Version 2027-01-v1 · 1 Jan 2027, 13 sections (who we are, login, providers, location, cookies, retention), "Who runs NivasGo" card                 |
| Terms of use              | `{en,te,hi}-terms-390.png`, `en-terms-1366.png`                   | 11 sections incl. owner plans and billing, company card                                                                                                          |
| Refunds and cancellations | `{en,te,hi}-refunds-390.png`, `en-refunds-1366.png`               | How each payment method is refunded                                                                                                                              |
| Grievance officer         | `{en,te,hi}-grievance-390.png`, `en-grievance-1366.png`           | Vamsi Manala, Managing Director (India), grievance@nivasgo.com, 24 h / 15 days, complaint form; no phone                                                         |
| Contact us                | `{en,te,hi}-contact-390.png`, `en-contact-1366.png`               | Company details card under the grievance card                                                                                                                    |
| Delete my account         | `{en,te,hi}-delete-account-390.png`, `en-delete-account-1366.png` | Grievance email link                                                                                                                                             |
| Footer                    | `{en,te,hi}-footer-390.png`, `en-footer-1366.png`                 | "© 2027 NivasGo. Operated by DeepTrics Software Solutions Pvt Ltd.", no store badges, live cities only, even spacing of Terms · Privacy · Refunds · Transparency |

Later the same day (Srini): no CIN, registered office or company card anywhere; the company card in these shots is
gone. Only "Operated by DeepTrics Software Solutions Pvt Ltd" and the support@ / grievance@ mailboxes remain.

Fluid layout (320–1920 px and 200% zoom, en + te) and the link/form check: `docs/qa/2027-01-01-fluid/FLUID.md`.
Wording changes: `docs/qa/2027-01-01-wording/WORDING-CHANGES.md`.
