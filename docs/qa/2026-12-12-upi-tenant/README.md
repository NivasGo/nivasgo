# Tenant Pay by UPI, web (UPI PR 4): screenshots

Real captures of the local stack built from this branch (`pnpm local:up`), full page, at 360 and 390 px, English (`en`)
and Telugu (`te`). File names: `local-fresh-<shot>-<width>-<lang>.png`. Made by
`packages/e2e/shots/upi-tenant.shots.ts`. The owner's answers go through the API; support's answer is written to the
database (the admin console needs TOTP). The UPI ID `ramesh.demo@nivasgo` is fictional (seed).

| Shot                                                     | What it shows                                                                                                 |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 0-bookings-pay                                           | Bookings & visits, accepted booking: bed held, Pay button, "You never pay a fee"                              |
| 1-choose                                                 | Pay: Pay by UPI or Pay online, amount, what it is for                                                         |
| 2-pay-by-upi                                             | Pay by UPI: payee, "This should show as", amount, note to copy, Open UPI app, Show QR, Copy UPI ID, I've paid |
| 2b-pay-by-upi-qr                                         | The same with the QR shown (phones: behind Show QR)                                                           |
| 3-waiting                                                | Waiting for Ramesh to confirm, the UPI reference she gave, what happens next                                  |
| 4-not-received                                           | Not received: the owner's reason, Pay again, Report a problem                                                 |
| 5-confirmed                                              | Bookings & visits after Received: Confirmed (paid)                                                            |
| 6a-report-form, 6b-problem-reported, 6c-problem-answered | Report a problem; the open report; support's answer, next to the payment                                      |
| 7-refunded                                               | Refunded: RF- reference and the owner's reason                                                                |
| 8-expired                                                | The hold ended before paying: start again                                                                     |
| 9-late                                                   | Received after the hold ended: the owner accepts again or refunds                                             |
| 10-pay-link-logged-out                                   | Rent pay link: Pay online and "Log in to Pay by UPI" (no UPI ID on the page)                                  |
| 11-rent-pay-by-upi                                       | After login: the rent's Pay by UPI                                                                            |
| 12-pay-link-logged-in                                    | The pay link page when logged in                                                                              |
