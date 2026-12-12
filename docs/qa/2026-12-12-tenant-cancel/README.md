# Cancel a paid booking: a reason the tenant picks, then a confirm step (2026-12-12)

Web, local stack (`pnpm local:up`) from branch `feature/paid-booking-cancel`, captured by
`packages/e2e/shots/tenant-cancel.shots.ts` at 360 and 390 in English and Telugu. Phone shots in `phone/`.

| Shot                              | What it shows                                                                                                                                        |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `1-not-received-only-pay-again-*` | A Pay by UPI payment the owner marked Not received: the booking's own Pay button is gone; only the card's **Pay again** remains.                     |
| `2-reason-nothing-chosen-*`       | Cancel booking: no reason is pre-selected; **Continue** stays disabled until the tenant picks one.                                                   |
| `3-reason-own-words-*`            | "Something else" opens a box for the tenant's own words.                                                                                             |
| `4-confirm-paid-by-upi-*`         | Confirm step for a booking paid by UPI: the amount, "the owner sends ₹2,000 back to you by UPI", the held bed released, the reason.                  |
| `5-cancelled-*`                   | After cancelling: "Cancelled · Plans changed"; the payment card says **Refund due** with the same promise (no "paid online" line for a UPI payment). |
| `6-confirm-paid-online-*`         | Confirm step for a booking paid online: refunded to the account paid from, in 5–7 working days.                                                      |
| `7-cancelled-refunding-*`         | After cancelling: refunded, with PY- and RF- references.                                                                                             |
| `8-owner-sees-reason-390-{en,te}` | The owner's request card shows the tenant's ready reason in the owner's language.                                                                    |
