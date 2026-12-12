# UPI refund due: owner Today, reminders, escalation (2026-12-12)

Local stack from `feature/upi-refund-due`, web at 360 and 390 in English and Telugu
(`packages/e2e/shots/refund-due.shots.ts`). The 7 days were made by moving the payment's dates back; then the
worker's job ran once (escalated 1 each time).

| Shot                             | What it shows                                                                    |
| -------------------------------- | -------------------------------------------------------------------------------- |
| 1-today-refund-due               | Today: "Refund due: ₹2,000 to …", days, PY-, support note; Record a refund       |
| 2-record-refund-sheet, 2b-…-save | Tap 1 opens the sheet with "The booking was cancelled …" chosen; tap 2 is Record |
| 3-settings-booking-online-only   | Payment settings: booking amount by UPI paused until support clears it           |
| 4-tenant-support-following       | Tenant card: "NivasGo support is following up this refund with the owner"        |
| 5-tenant-refunded                | Tenant card after the refund: the reason in the tenant's language                |
| 6-admin-overdue (360/390, en/te) | Admin Bookings & disputes → Overdue refunds, with Clear                          |
| 7-admin-cleared-390-en           | Cleared tab with what support checked                                            |

## moto g31 (preview APK e1128b7, Telugu)

| Shot                                | What it shows                                                          |
| ----------------------------------- | ---------------------------------------------------------------------- |
| phone/1-tenant-support-following-te | Tenant card: refund due, "NivasGo support is following up this refund" |
| phone/3-owner-refund-sheet-te       | Tap 1 from Today: sheet with "The booking was cancelled …" chosen      |
| phone/4-owner-recorded-te           | Tap 2: recorded (RF-, `booking_cancelled`); the row is gone from Today |
