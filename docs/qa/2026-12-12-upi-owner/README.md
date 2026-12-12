# Owner Pay by UPI screens and admin UPI ID check (UPI PR 5)

Local stack (`pnpm dev`) at commit of this PR, fictional demo data (`packages/e2e/shots/upi-owner-seed.sql`).
Script: `packages/e2e/shots/upi-owner.shots.ts`. File names end `<width>-<en|te>`; web only (the app screens are
typechecked and linted but were not run on a phone or emulator).

| Shots                                                      | What they show                                                                                             |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `today-upi-*`                                              | Today, "Needs you now": five UPI payments waiting, each with Received / Not received; no UPI ID            |
| `today-not-received-sheet-*`, `today-after-*`              | Not received reason sheet (first reason chosen, Send is tap 2); after Not received / Received              |
| `payments-to-confirm-*`                                    | Payments to confirm, Paid after the hold ended (Accept again or I sent it back), Received by UPI           |
| `record-rent-with-upi-*`                                   | The same list on top of Record rent                                                                        |
| `refund-form-*`, `after-refund-*`                          | Record a refund (owners only)                                                                              |
| `payment-settings-*`                                       | Payment settings: UPI ID, online account, per-type switches, hold time                                     |
| `add-upi-form-*`, `confirm-its-you-*`, `add-upi-waiting-*` | Property override: UPI ID + name, Confirm it's you (code), Waiting for NivasGo to check                    |
| `settings-check-refused-*`                                 | A refused check with its reason (after the admin's Doesn't match)                                          |
| `admin-upi-check-*`, `admin-upi-check-after-*`             | Admin Verification, UPI IDs tab: UPI ID and name, owner names, verified documents, Matches / Doesn't match |
| `admin-booking-upi-*`                                      | Finance, Payout accounts: booking amounts by UPI, current state, Allow now (with a reason)                 |

`NAV-CHECK.md`: owner navigation check at 390, 768 and 1366 with the new task "Received from Today" (1 tap at every size).
