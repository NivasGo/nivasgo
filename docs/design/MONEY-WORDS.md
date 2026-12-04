# Money words

One meaning for each money word, on every screen, PDF, export and message (web, owner console, admin,
app, SMS, WhatsApp, email). Each word is defined by the ledger (`ledger_entries`, `stay_balances`,
`payment_orders`), so a number shown under a word can always be recomputed from the ledger.
Tests check that the screens agree with it (`apps/api/tests/test_money_adds_up.py`).

Amounts are integer paise in the database and the API. Screens and messages show whole rupees
(`formatPaise`, Indian grouping: ₹1,38,500). The ledger and legal documents (invoices, receipts) keep
the exact paise.

| Word                            | Means                                                                                                                                                  | From the ledger                                                                                         |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| **Rent**                        | The monthly charge for one bed, "per bed / month". A resident's first month is prorated by days stayed, rounded to the rupee.                         | `stays.rent_paise`; each month's charge is a `rent_due` entry for that period (`period` = the 1st).      |
| **Booking amount**              | What a tenant pays after the owner accepts a request to book, to hold the bed. It is not extra: at move-in it counts as a rent payment.                | `bookings.booking_amount_paise`; a `payment` entry at move-in (`credit_booking_amount`).                  |
| **Deposit**                     | Money held for the stay and returned at move-out, less deductions that each carry a reason.                                                            | Held = `deposit_received` − `deposit_deduction` − `deposit_refund` (`stay_balances.deposit_held_paise`). |
| **Pending rent**                | Rent charged and not yet paid or waived. Never negative on screen: a resident who paid ahead shows ₹0 pending.                                          | `rent_due` − `payment` − `adjustment`, reversals excluded (`stay_balances.rent_outstanding_paise`).     |
| **Refund**                      | Money going back to a tenant: a booking amount after a cancellation, a payment after the hold ended, or a deposit at move-out.                        | `refunds` (online); `deposit_refund` entries; a refunded payment's `reversal`.                  |
| **Collected**                   | Rent payments received in a month (India's calendar month), by any method, online or recorded by hand, less any reversed.                              | Sum of `payment` entries (reversals excluded) by `created_at` month in IST.                             |
| **Payout**                      | What the gateway settles to the owner's bank account for online payments: the amount paid less the platform fee. NivasGo never holds tenant money. | `payment_orders.amount_paise − platform_fee_paise` for paid orders, less refunds.                       |

## Rules

- A word is never used for anything else. "Collected" is not "billed", "payout" is not "collected"
  (cash payments are collected but never paid out by the gateway).
- Never "dues", "token" or "free" (wording table, CLAUDE.md).
- A total on a screen is computed in one place (an API field or a database view), never re-added in the client.
- A number a role may not see is left out, never shown as ₹0 (PLAYBOOK N13).
