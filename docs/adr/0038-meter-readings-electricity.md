# 0038: Monthly meter readings put electricity in Pending rent

Status: proposed (Srini, 2026-12-20: "Meter readings: build now"; the merge needs his OK, it changes money)

## Context

Listings already say how electricity is charged (migration 028: `included`, `fixed` or `metered` with a rate per
unit), but nothing charged a resident for metered electricity. Owners read each resident's meter once a month and
collect units x rate with the rent. AutoPay (docs/design/proposals/2026-12-20-autopay) needs that amount in the
monthly bill.

Two ways to hold the charge: a separate electricity table that Pending rent adds on, or the rent ledger itself.

## Decision

1. **The charge is a ledger row.** A new `ledger_type` value `electricity_due` (period = the first of the reading's
   month). The rent ledger stays the one place for what a resident owes and has paid (ADR 0032: rent and deposits
   are never copied), so Pending rent (`stay_balances.rent_outstanding_paise`), the owner's lists, pay links,
   reminders, the Pay by UPI amount, move-out settlement and the "Rent overdue" task include electricity with no
   second sum to keep in step. A separate table would have needed every one of those to add it, and payments
   (pooled per stay, not tied to a charge) would have had two balances to settle.
2. **Readings are their own append-only table** (`meter_readings`): stay, month, reading (whole units). A trigger
   (the database is the rule engine, ADR 0001) takes the previous reading as it stands, works out units and
   amount = units x the property's `electricity_unit_paise` (integer paise), and posts the `electricity_due` row in
   the same statement. The first reading of a stay is its starting reading: nothing is charged. Zero units: no row.
3. **Rules in the database:** readings never go down; one reading per stay and month (unique index); months only
   move forward, from the move-in month; only for a current stay in a metered property with a rate. The API adds
   "not after this month" (IST, the app's clock) and maps each refusal to an error code.
4. **Corrections never edit:** a correction is a new reading naming the one it corrects, with a reason. Its charge
   goes back as a `reversal` row and the corrected amount is charged anew (a correction keeps that month's rate).
   Only a stay's latest reading can be corrected, because the next month's units start from it.
5. **What is electricity in Pending rent** (`pending_electricity` view): payments and waivers are pooled and settle
   the oldest charges first (period, then entry). The unpaid parts of every charge add up to Pending rent; screens
   show "Rent ₹X + Electricity ₹Y (N units x ₹Z)".
6. **Who:** `meter_readings.read` and `meter_readings.write` for owner and warden; staff never. Operator data via
   `load_stay` / `load_property` (404 for another operator); every reading and correction is audit-logged.
7. **Not an invoice line yet:** `electricity_due` rows don't get a GST invoice number (`issue_ledger_document`
   issues one for `rent_due` only). Messages (SMS/WhatsApp) keep their registered text; the amount they carry is the
   Pending rent, electricity included.

## Consequences

- Pending rent means rent plus metered electricity everywhere; the move-out settlement's "rent charged" includes it
  (`electricity_charged_paise` says how much).
- One reading per resident (a meter per bed or per person). A room meter shared by several residents would need a
  split rule; not built.
- Known limits: no cap on units a month (a typo with an extra digit is charged until corrected, and only the latest
  reading can be corrected; the screens show "N units x ₹X = ₹Y" before Save); a replaced or rolled-over meter can't
  be recorded (readings never go down; a "meter reset" reading kind would be needed). Owner Reports count
  electricity in "billed" so billed and collected compare.
- AutoPay can take "rent + this month's electricity" from the same ledger.
