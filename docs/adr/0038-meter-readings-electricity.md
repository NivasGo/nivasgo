# 0038: Monthly meter readings put electricity in Pending rent

Status: proposed (Srini, 2026-12-20: "Meter readings: build now"; 2026-12-21: one meter per room, split by days
present, a resident may have their own meter, warn above 3x usual; the merge needs his OK, it changes money)

## Context

Listings already say how electricity is charged (migration 028: `included`, `fixed` or `metered` with a rate per
unit), but nothing charged a resident for metered electricity. Most PGs have one meter per room, and the room's bill
is split among the residents in it; some residents have their own meter. Owners read the meters once a month and
collect the electricity with the rent. AutoPay (docs/design/proposals/2026-12-20-autopay) needs that amount in the
monthly bill.

Two ways to hold the charge: a separate electricity table that Pending rent adds on, or the rent ledger itself.

## Decision

1. **The charge is a ledger row.** A new `ledger_type` value `electricity_due` (period = the first of the reading's
   month), one per resident per reading. The rent ledger stays the one place for what a resident owes and has paid
   (ADR 0032: rent and deposits are never copied), so Pending rent (`stay_balances.rent_outstanding_paise`), the
   owner's lists, pay links, reminders, the Pay by UPI amount, move-out settlement and the "Rent overdue" task include
   electricity with no second sum to keep in step. A separate table would have needed every one of those to add it,
   and payments (pooled per stay, not tied to a charge) would have had two balances to settle.
2. **Meters:** a room's meter (the default) or a resident's own meter (a stay's). `meter_readings` (append-only)
   holds either a room or a stay, the day it was read (`read_on`) and the reading (whole units). The first reading of
   a meter is its starting reading: nothing is charged. A resident's own meter starts with its first reading; from
   that day they leave the room split.
3. **Units, amount and split, in the database** (the rule engine, ADR 0001). A trigger takes the meter's previous
   reading as it stands: units = this − previous, amount = units x the property's `electricity_unit_paise` (integer
   paise). The period is [previous `read_on`, this `read_on`). Each resident's days present = the overlap of the
   period with move-in day through move-out day (and, in a room, before their own meter started). Shares are
   `floor(amount x days / all days)`; **the paise left over go to the resident with the most days, ties to the
   earliest move-in, then the stay id**, so the shares add up to the amount exactly. Each share is a `meter_charges`
   row (append-only) and, when above zero, its `electricity_due` ledger row, in the same statement. A resident who
   moved out during the period pays for their days. Nobody present: nothing is charged.
4. **Rules:** readings never go down; one reading per meter and month (unique index); months only move forward; an
   own meter only for a current stay, from the move-in; only in a metered property with a rate. The API adds "not
   after today" (IST, the app's clock) and maps each refusal to an error code.
5. **Warn, don't block:** a reading whose units are more than 3x the meter's usual (the average of its last 3
   periods; no warning without history) is saved and comes back `unusual`; the forms show the warning with the
   usual figure as the reason before saving.
6. **Corrections never edit:** a correction is a new reading naming the one it corrects, with a reason. Every share
   of the old one goes back as a `reversal` row and the corrected amount is split and charged anew (a correction
   keeps that month's rate). Only a meter's latest reading can be corrected, because the next units start from it.
7. **What is electricity in Pending rent** (`pending_electricity` view): payments and waivers are pooled and settle
   the oldest charges first (period, then entry). The unpaid parts of every charge add up to Pending rent; screens
   show "Rent ₹X" and "Electricity, room 101: N units x ₹Z, your D of T days: ₹Y".
8. **Who:** `meter_readings.read` and `meter_readings.write` for owner and warden; staff never. Operator data via
   `load_stay` / `load_property` / the room's property (404 for another operator); every reading and correction is
   audit-logged.
9. **No GST invoice and no message breakdown** (Srini, 2026-12-21): `electricity_due` rows get no invoice number;
   SMS/WhatsApp keep their registered text, whose amount is the Pending rent, electricity included.

## Consequences

- Pending rent means rent plus metered electricity everywhere; the move-out settlement's "rent charged" includes it
  (`electricity_charged_paise` says how much).
- Equal split by days assumes residents of a room use about the same; a resident who uses much more needs their own
  meter.
- Known limits: a replaced or rolled-over meter can't be recorded (readings never go down; a "meter reset" reading
  kind would be needed). Owner Reports count electricity in "billed" so billed and collected compare.
- AutoPay can take "rent + this month's electricity" from the same ledger.
