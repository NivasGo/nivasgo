# 0035: Rent falls due on each resident's rent day

Status: accepted (Srini, 2026-12-13)

## Context

Rent charges (`rent_due` ledger rows) were raised only when an owner pressed "Raise this month's rent" on the web
console, for calendar months. The phone walk of 2026-12-14 found a phone-only owner never sees pending rent, and most
PGs in Hyderabad and Vijayawada collect rent on the day of the month the resident moved in.

## Decision

1. **Owner setting, chosen for the operator**: rent falls due on each resident's **move-in day of the month**
   (default) or on **one fixed date, 1–28**. Payment settings (web and app), owner only, audit-logged.
2. **Each stay keeps its rent day** (`stays.rent_day`, set by a trigger at move-in, never updated). Changing the
   setting applies to residents who move in afterwards, so a change never leaves a gap or charges twice.
   In a shorter month, a rent day of 29–31 falls on the month's last day.
3. **Periods**: a rent period runs from one rent day to the day before the next. Its charge is one `rent_due` row
   with `period` = the first of the month the period starts in, so the existing unique `(stay_id, period)` index
   makes each charge happen once, whoever raises it. The first period (the one the move-in date falls in) is
   prorated by days from move-in to the period's end, to the rupee; with move-in-day rent days it is always full.
4. **Daily job** (`app/rent.py: raise_due`, worker `rent_due`, hourly and idempotent) raises the current period's
   charge for every open stay once its rent day has come and tells the resident (`rent.due`, SMS else WhatsApp,
   en / te). It never back-charges earlier periods.
5. **"Raise this month's rent" stays** (web Payments): raises, ahead of the rent day, the charge for the period
   that starts in that month. Same amounts and rows; the job then skips it.
6. **Existing data keeps its meaning**: migration 078 gives every existing stay rent day 1, and operators that had
   already raised rent the fixed date 1 (calendar months, as before). Nothing in the ledger is rewritten.
7. **No back-charging on the first run**: `operators.rent_auto_from` (the day migration 078 ran, or the operator's
   creation) — the job raises only charges due on or after it, so on deploy nobody is charged or texted for a period
   that had already started. The owner's button can still raise one on purpose.
8. **Overdue counts from the due date** (`rent_due_date()`, the rent day or the move-in day), not from `period`:
   the "Rent overdue" task opens after the grace days past each resident's own rent day.
9. Time comes from `app/clock.py`, so the test clock drives the job on local and QA.
10. **On notice, still charged; the last period prorated** (`settle_move_out`): notice (`expected_move_out_date`)
    changes nothing about charging. Rent falls due on each rent day until the actual move-out. At the move-out, the
    last period is prorated like the first. The move-out day counts as stayed, like the move-in day. Of each charge
    whose period runs past it, the days not stayed come back as an `adjustment` row with its reason ("Moved out 10 Jan
    2027: rent for 26 of 31 days"). A last period nobody charged yet (the job had not run) is charged for the days
    stayed, without a rent message. The ledger stays append-only. Moving out before the next rent day means no
    charge for that period; moving out on a rent day charged that morning pays that one day. A move-out is dated
    between the move-in and today, recorded once (the stay row is locked; the job takes the same lock and skips a
    closed stay), and `GET /v1/stays/{id}/move-out-preview` gives the pending rent after this settlement, which the
    move-out screens show before the owner decides deposit deductions.
11. **The move-out credit nets out waivers and is its own line** (migration 080): a credit is the share of the days
    not stayed of what was charged for that period after its waivers, so it never gives back more than the resident
    was asked to pay (waived in full: no credit). Every new `adjustment` names its kind (`waiver` or
    `move_out_credit`) and the period it reduces (a CHECK); one move-out credit per stay and period (a unique index).
    The settlement lists each credit apart from "Rent paid", with its reason built from the period and the days
    (web, app and PDF, en + te).

## Consequences

- Owners no longer have to remember to raise rent; pending rent appears on the rent day on every screen.
- A resident's period can start in the previous calendar month (fixed date after the move-in day), so
  "rent raised this month" counts that first charge in the month its period started.
- Money stays integer paise; the ledger stays append-only (corrections are reversals).
- New message `rent.due` needs DLT and WhatsApp registration (docs/INDIA_DLT_TEMPLATE_INVENTORY.md).
