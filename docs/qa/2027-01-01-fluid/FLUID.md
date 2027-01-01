# Fluid UI and public links/forms check (2027-01-01)

Local stack, seed demo accounts only. Checker: `packages/e2e/shots/fluid.shots.ts` (links and forms:
`links.shots.ts`). Widths 320, 360, 390, 768, 1024, 1366, 1920, and 200% zoom as 683x384 (of 1366) and 960x540
(of 1920), in en and te. It flags: page wider than the window, clipped text, text off screen, overlapping text,
labels spilling out of buttons, text under 13px. A source search found no hard-coded px font sizes.

## Fixed

| Where                                       | Problem                                          | Fix                                                                      |
| ------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------ |
| Dropdowns (payments resident, cash, budget) | chosen value cut with "…"                        | value wraps                                                              |
| City picker                                 | city name cut at 320, and logged in at 1366 (te) | less padding on phones, pin hidden under 360px, never shrinks on desktop |
| Listing page, phone bottom bar              | room type cut off                                | wraps; button keeps at most half                                         |
| Search sort chip, 200% zoom                 | label spilled out                                | chip no longer shrinks; chip group wraps                                 |
| Home search, budget (te, 1024)              | value cut / over its label                       | field grows                                                              |
| Owner Today (te, 320)                       | reply countdown pushed the page sideways         | line can break before it                                                 |
| Admin, police orgs (320)                    | "Remove officer" spilled / page wider (te)       | button takes its own line                                                |
| Help "Move-out and deposit" (en, te)        | link to /owner/move-out was a 404                | links to /owner/residents                                                |

The owner header's property name stays on one line with "…" (approved design; the full name is in its menu),
and the checker skips it.

## Results by page, width and language

Last run of each area: every cell passed.

| Area   | Page                           | Lang | 320  | 360  | 390  | 768  | 1024 | 1366 | 1920 | zoom200-1366 | zoom200-1920 |
| ------ | ------------------------------ | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ------------ | ------------ |
| public | /search                        | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /search                        | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /pg/*                          | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /pg/*                          | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /pg/_/_                        | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /pg/_/_                        | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /pg/_/_/*                      | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /pg/_/_/*                      | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /hostels/*                     | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /hostels/*                     | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /co-living/*                   | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /co-living/*                   | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /pgs/*                         | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /pgs/*                         | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /places/*                      | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /places/*                      | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /student-housing/*             | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /student-housing/*             | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /i/*                           | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /i/*                           | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /r/*                           | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /r/*                           | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /pay/*                         | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /pay/*                         | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /pay/*/upi                     | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /pay/*/upi                     | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /legal/*                       | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /legal/*                       | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /                              | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /                              | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /account                       | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /account                       | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /app                           | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /app                           | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /app/confirm                   | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /app/confirm                   | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /bookings                      | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /bookings                      | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /complaints                    | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /complaints                    | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /contact                       | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /contact                       | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /delete-account                | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /delete-account                | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /forgot-password               | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /forgot-password               | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /guest/confirm                 | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /guest/confirm                 | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /help                          | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /help                          | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /legal/grievance               | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /legal/grievance               | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /list-your-pg                  | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /list-your-pg                  | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /login                         | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /login                         | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /owners                        | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /owners                        | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /owners/pricing                | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /owners/pricing                | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /payment/choose                | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /payment/choose                | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /reset-password                | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /reset-password                | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /reviews                       | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /reviews                       | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /safety                        | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /safety                        | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /shortlist                     | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /shortlist                     | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /signup                        | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /signup                        | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /transparency                  | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /transparency                  | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /verify-email                  | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /verify-email                  | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /listing/*                     | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /listing/*                     | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /help/*                        | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /help/*                        | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /listing/*/request             | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| public | /listing/*/request             | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| tenant | /search                        | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| tenant | /search                        | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| tenant | /account                       | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| tenant | /account                       | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| tenant | /bookings                      | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| tenant | /bookings                      | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| tenant | /complaints                    | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| tenant | /complaints                    | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| tenant | /shortlist                     | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| tenant | /shortlist                     | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| tenant | /reviews                       | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| tenant | /reviews                       | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| tenant | /                              | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| tenant | /                              | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| tenant | /help                          | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| tenant | /help                          | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| tenant | /payment/choose                | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| tenant | /payment/choose                | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| tenant | /listing/*                     | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| tenant | /listing/*                     | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| tenant | /listing/*/request             | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| tenant | /listing/*/request             | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner                         | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner                         | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/account                 | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/account                 | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/beds                    | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/beds                    | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/billing                 | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/billing                 | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/book                    | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/book                    | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/book/add                | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/book/add                | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/book/bills              | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/book/bills              | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/book/cash               | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/book/cash               | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/book/categories         | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/book/categories         | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/book/claims             | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/book/claims             | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/book/deposits           | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/book/deposits           | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/book/entries/*          | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/book/entries/*          | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/book/reports            | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/book/reports            | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/complaints              | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/complaints              | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/complaints/*            | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/complaints/*            | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/compliance              | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/compliance              | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/listing                 | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/listing                 | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/listing/check-crops     | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/listing/check-crops     | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/login                   | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/login                   | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/meter-readings          | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/meter-readings          | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/money                   | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/money                   | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/more                    | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/more                    | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/move-in                 | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/move-in                 | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/payments                | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/payments                | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/payments/confirm-change | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/payments/confirm-change | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/payments/settings       | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/payments/settings       | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/payments/upi            | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/payments/upi            | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/properties/new          | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/properties/new          | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/reports                 | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/reports                 | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/requests                | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/requests                | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/residents               | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/residents               | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/reviews                 | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/reviews                 | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/rooms                   | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/rooms                   | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/signup                  | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/signup                  | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/staff                   | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/staff                   | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/staff/*                 | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/staff/*                 | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/tasks                   | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/tasks                   | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/team                    | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/team                    | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/verify                  | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| owner  | /owner/verify                  | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /                              | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /                              | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /audit                         | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /audit                         | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /authority                     | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /authority                     | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /authority/requests            | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /authority/requests            | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /authority-orgs                | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /authority-orgs                | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /authority-requests            | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /authority-requests            | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /bookings                      | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /bookings                      | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /dashboard                     | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /dashboard                     | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /finance                       | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /finance                       | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /flags                         | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /flags                         | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /integrations                  | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /integrations                  | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /listings                      | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /listings                      | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /login                         | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /login                         | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /mfa/enroll                    | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /mfa/enroll                    | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /mfa/verify                    | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /mfa/verify                    | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /photos                        | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /photos                        | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /pricing                       | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /pricing                       | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /pricing/check                 | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /pricing/check                 | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /pricing/rules                 | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /pricing/rules                 | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /pricing/rules/new             | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /pricing/rules/new             | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /pricing/rules/*               | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /pricing/rules/*               | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /reviews                       | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /reviews                       | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /sms-usage                     | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /sms-usage                     | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /support                       | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /support                       | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /templates                     | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /templates                     | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /users                         | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /users                         | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /verification                  | en   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |
| admin  | /verification                  | te   | pass | pass | pass | pass | pass | pass | pass | pass         | pass         |

Pages not reached (no seed data or no link): /complaints/_, /listing/_/reviews, /payment/* (and upi, checkout),
/pay/simulated/_, /reviews/new/_, /owner/move-out/_, /authority/requests/_. Token pages (/i, /r, /pay) were
checked in their bad-link state only.

## Links and forms (public, logged out)

- Links: 250 internal pages opened (crawl capped at 250); one 404 (above, fixed). No external links found. No
  link without a target, no missing anchor.
- Sent, each with its success screen and its email in Mailpit: contact, grievance, sign-up, forgot password,
  owner app waitlist, guest visit request, guest request to book. Log in works.
- Not sent: delete-account and report-a-problem (both need a login), help "was this useful".

## Not done

- Footer, legal, contact, delete-account files were not edited (another change owns them); no layout failure was
  found on them.
- Hindi was not checked. Screen states behind a tap (sheets, menus, error states) were not checked.
- 200% zoom is emulated by window width, not the browser's zoom control.
- Screenshots are from `next dev` (the round "N" badge is the dev tool); listing photos show as broken where the
  local stack's media port was not in the page's security policy.
