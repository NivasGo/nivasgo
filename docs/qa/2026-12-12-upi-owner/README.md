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

## On the phone (moto g31, Android, preview APK from this branch merged with PR 4, 12 Dec 2026)

`phone/moto-g31-<en|te>-*.png`, 1080×2400, owner +919000010001 at Sri Sai Ladies Hostel.

| Shot                                                  | What it shows                                                                                                                                                   |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| en-02-today-upi, te-01-today-upi                      | Today: "says the booking amount is paid", PY- reference, UPI reference or none, bed held until; Received and Not received on the row (1 tap)                    |
| en-03-not-received-form                               | Not received (re-shot 12 Dec, Ashoka Men's PG): the sheet heads with payer, amount and PY- of the card that opened it; ready reasons go as codes                |
| en-06-upi-list, en-06b-upi-list-lower, te-03-upi-list | Payments to confirm; Received, no booking held (I sent it back); Received by UPI, last 90 days, refunds with RF-                                                |
| en-07-settings, en-07b-settings-lower, te-04-settings | Payment settings: UPI ID checked by NivasGo, Change, a different UPI ID for one property; ways to pay per purpose (the only way left is locked on); hold length |

Answers given on the phone were checked in the database: Not received kept its reason, Received confirmed the booking.
On the re-shoot, "Amount is less than ₹2,000" sent from the phone was stored as `amount_less` (PY-YXZ2GW) and showed in
Telugu on the tenant's phone (PR 4, `moto-g31-te-06b-not-received-ready-reason.png`).
