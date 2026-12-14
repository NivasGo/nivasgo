"""Rent falls due on each resident's rent day (docs/adr/0035).

A stay's rent day is set at move-in (migration 078): the move-in day of the month, or the operator's fixed date
(1–28). In a month shorter than the rent day, rent falls due on its last day. A rent period runs from one rent day to
the day before the next; its charge is one `rent_due` ledger row whose `period` is the first of the month the period
starts in, so the ledger's unique (stay_id, period) makes every charge happen at most once.

- The first period is the one the move-in date falls in: prorated by days from move-in to the period's end
  (rounded to the rupee); full when the resident moves in on the rent day (always, with move-in-day rent days).
- `raise_due` (the worker, daily): raises the current period's charge for every open stay whose rent day has come,
  and tells the resident (SMS / WhatsApp, their language). Only the current period: a missed day is caught up the
  next day, but a stay is never back-charged for months before this feature.
- On notice the resident is still charged on each rent day: only the actual move-out closes the stay.
- `settle_move_out` (at the actual move-out): the last period is prorated like the first. Of every charge whose
  period runs past the move-out day (which counts, like the move-in day), the days not stayed come back as an
  `adjustment` row with its reason.
- `raise_for_month` (the owner's "Raise this month's rent" button): raises, ahead of the rent day, the charge of the
  period that starts in that month. Same amounts, same rows, so the daily job then skips it.

Money is integer paise. The ledger is append-only; nothing here updates or deletes a row.
"""
from __future__ import annotations

import calendar
from datetime import date
from uuid import UUID
from zoneinfo import ZoneInfo

import psycopg

from app import clock
from app.money import rupees
from app.notifications.service import notify

IST = ZoneInfo("Asia/Kolkata")


def today(conn: psycopg.Connection) -> date:
    """Today in IST by the app's clock (the test clock on local/QA)."""
    return clock.now(conn).astimezone(IST).date()


def _month(d: date, delta: int = 0) -> tuple[int, int]:
    m = d.year * 12 + d.month - 1 + delta
    return m // 12, m % 12 + 1


def rent_date(year: int, month: int, rent_day: int) -> date:
    """The rent day in a month: its last day when the month is shorter."""
    return date(year, month, min(rent_day, calendar.monthrange(year, month)[1]))


def period_containing(d: date, rent_day: int) -> tuple[date, date]:
    """(start, next start) of the rent period `d` falls in."""
    start = rent_date(d.year, d.month, rent_day)
    if d < start:
        start = rent_date(*_month(d, -1), rent_day)
    return start, rent_date(*_month(start, 1), rent_day)


def period_in_month(year: int, month: int, rent_day: int) -> tuple[date, date]:
    start = rent_date(year, month, rent_day)
    return start, rent_date(*_month(start, 1), rent_day)


def charge_for(rent_paise: int, move_in: date, start: date, end: date) -> int:
    """Rent for the period [start, end): full, or for the first period prorated from move-in, to the rupee."""
    if move_in <= start:
        return rent_paise
    return round(rent_paise * (end - move_in).days / (end - start).days / 100) * 100


def settle_move_out(conn: psycopg.Connection, stay_id: UUID, out_date: date, actor_id: UUID) -> int:
    """At the actual move-out: of each rent charge whose period runs past `out_date`, the share for the days from
    the day after the move-out to the period's end comes back as an `adjustment`. The resident pays the days from the
    period's start (or move-in) to the move-out day, both counted (as the move-in day is), to the rupee.
    Returns the paise credited."""
    s = conn.execute("SELECT rent_day, move_in_date FROM stays WHERE id = %s", (stay_id,)).fetchone()
    credited = 0
    for e in conn.execute(
            """SELECT period, amount_paise FROM ledger_effective
               WHERE stay_id = %s AND entry_type = 'rent_due' ORDER BY period""", (stay_id,)).fetchall():
        start, end = period_in_month(e["period"].year, e["period"].month, s["rent_day"])
        if end <= out_date:
            continue
        begin = max(start, s["move_in_date"])
        charged_days = (end - begin).days
        stayed = min(charged_days, max(0, (out_date - begin).days + 1))  # the move-out day counts, like move-in
        credit = e["amount_paise"] - round(e["amount_paise"] * stayed / charged_days / 100) * 100
        if credit <= 0:
            continue
        conn.execute(
            """INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, period, reason, created_by)
               VALUES (%s, 'adjustment', %s, %s, %s, %s)""",
            (stay_id, credit, e["period"],
             f"Moved out {out_date:%d %b %Y}: rent for {stayed} of {charged_days} days", actor_id))
        credited += credit
    return credited


_OPEN_STAYS = """
    SELECT s.id, s.rent_paise, s.move_in_date, s.rent_day, o.rent_auto_from, res.phone, res.language,
           split_part(res.full_name, ' ', 1) AS name, p.name AS property
    FROM stays s JOIN residents res ON res.id = s.resident_id JOIN beds b ON b.id = s.bed_id
    JOIN rooms r ON r.id = b.room_id JOIN properties p ON p.id = r.property_id JOIN operators o ON o.id = p.operator_id
    WHERE s.move_out_date IS NULL AND s.move_in_date <= %(on)s AND (%(op)s::uuid IS NULL OR p.operator_id = %(op)s)"""


def _raise(conn: psycopg.Connection, s: dict, start: date, end: date, actor_id: UUID | None) -> bool:
    """One charge for the period [start, end), unless it exists; the resident is told when it is new. The daily job
    (actor None) skips charges due before `rent_auto_from` (the day automatic rent began for the operator)."""
    if end <= s["move_in_date"]:
        return False  # the period ends before the resident moved in
    if actor_id is None and max(start, s["move_in_date"]) < s["rent_auto_from"]:
        return False
    amount = charge_for(s["rent_paise"], s["move_in_date"], start, end)
    row = conn.execute(
        """INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, period, created_by)
           VALUES (%s, 'rent_due', %s, %s, %s)
           ON CONFLICT (stay_id, period) WHERE entry_type = 'rent_due' DO NOTHING RETURNING id""",
        (s["id"], amount, start.replace(day=1), actor_id)).fetchone()
    if row is None:
        return False
    due = max(start, s["move_in_date"])
    notify(conn, event_key="rent.due", channels=["sms_dlt", "whatsapp"], language=s["language"] or "en",
           variables={"name": s["name"], "property": s["property"], "amount": rupees(amount),
                      "date": f"{due:%a}, {due.day} {due:%b}"},
           to_phone=s["phone"], dedupe_key=f"rent-due:{s['id']}:{start.isoformat()}")
    return True


def raise_due(conn: psycopg.Connection, on: date | None = None, operator_id: UUID | None = None) -> dict[str, int]:
    """Daily: the current period's charge for every open stay. Idempotent (safe to run any number of times)."""
    on = on or today(conn)
    raised = 0
    for s in conn.execute(_OPEN_STAYS, {"on": on, "op": operator_id}).fetchall():
        start, end = period_containing(on, s["rent_day"])
        raised += _raise(conn, s, start, end, None)
    return {"raised": raised}


def raise_for_month(conn: psycopg.Connection, operator_id: UUID, year: int, month: int,
                    actor_id: UUID) -> dict[str, int]:
    """The owner's button: each open stay's period starting in this month, ahead of its rent day."""
    last = date(year, month, calendar.monthrange(year, month)[1])
    stays = conn.execute(_OPEN_STAYS, {"on": last, "op": operator_id}).fetchall()
    created = 0
    for s in stays:
        start, end = period_in_month(year, month, s["rent_day"])
        created += _raise(conn, s, start, end, actor_id)
    return {"open_stays": len(stays), "charges_created": created}


def next_rent_date(rent_day: int, on: date) -> date:
    """The next day rent falls due on or after `on`."""
    start, end = period_containing(on, rent_day)
    return start if start == on else end


def describe(conn: psycopg.Connection, operator_id: UUID) -> dict:
    row = conn.execute("SELECT rent_day_mode, rent_fixed_day FROM operators WHERE id = %s",
                       (operator_id,)).fetchone()
    return {"mode": row["rent_day_mode"], "fixed_day": row["rent_fixed_day"]}


def set_rule(conn: psycopg.Connection, operator_id: UUID, mode: str, fixed_day: int | None) -> None:
    conn.execute("UPDATE operators SET rent_day_mode = %s, rent_fixed_day = %s WHERE id = %s",
                 (mode, fixed_day if mode == "fixed" else None, operator_id))

