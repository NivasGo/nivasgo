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
- `settle_move_out` (at the actual move-out; `move_out_rent` previews it): the last period is prorated like the
  first; a final period nobody charged yet is charged for the days stayed. Of every charge whose
  period runs past the move-out day (which counts, like the move-in day), the days not stayed come back as an
  `adjustment` row (kind `move_out_credit`) with its reason. The credit is the share of what was charged after that
  period's waivers, so it never gives back more than the resident was actually asked to pay.
- `raise_for_month` (the owner's "Raise this month's rent" button): raises, ahead of the rent day, the charge of the
  period that starts in that month. Same amounts, same rows, so the daily job then skips it.

Money is integer paise. The ledger is append-only; nothing here updates or deletes a row.
"""
from __future__ import annotations

import calendar
from datetime import date, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

import psycopg

from app import clock, datefmt
from app.money import rupees
from app.notifications.service import notify
from app.resident_accounts import email_resident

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


def credit_days(period: date, rent_day: int, move_in: date, out_date: date) -> tuple[int, int]:
    """(days stayed, days charged) of the rent period starting in `period`'s month, for a move-out on `out_date`."""
    start, end = period_in_month(period.year, period.month, rent_day)
    begin = max(start, move_in)
    return min((end - begin).days, max(0, (out_date - begin).days + 1)), (end - begin).days


def move_out_rent(conn: psycopg.Connection, stay_id: UUID, out_date: date) -> dict:
    """What moving out on `out_date` does to rent, without writing anything (the move-out preview and the move-out
    itself use the same answer). The move-out day counts as stayed, like the move-in day.

    - `final_charge`: (period, paise) for the period the move-out day falls in when it was never charged (the job had
      not run yet, or it began before automatic rent): the days from its start (or move-in) to the move-out day.
    - `credits`: [(period, paise, reason)] for each charge whose period runs past the move-out day: the share of the
      days not stayed of that charge less its waivers, to the rupee (nothing when the period was waived in full).
    - `pending_rent_paise`: the pending rent once both are written."""
    s = conn.execute(
        """SELECT s.rent_paise, s.rent_day, s.move_in_date, b.rent_outstanding_paise
           FROM stays s JOIN stay_balances b ON b.stay_id = s.id WHERE s.id = %s""", (stay_id,)).fetchone()
    start, end = period_containing(out_date, s["rent_day"])
    final_charge = None
    if not conn.execute("SELECT 1 FROM ledger_entries WHERE stay_id = %s AND entry_type = 'rent_due' AND period = %s",
                        (stay_id, start.replace(day=1))).fetchone():
        stayed, _ = credit_days(start.replace(day=1), s["rent_day"], s["move_in_date"], out_date)
        final_charge = (start.replace(day=1), round(s["rent_paise"] * stayed / (end - start).days / 100) * 100)
    credits = []
    for e in conn.execute(
            """SELECT c.period, c.amount_paise - coalesce(sum(w.amount_paise), 0)::bigint AS net_paise
               FROM ledger_effective c
               LEFT JOIN ledger_effective w ON w.stay_id = c.stay_id AND w.period = c.period
                    AND w.entry_type = 'adjustment' AND w.adjustment_kind IS DISTINCT FROM 'move_out_credit'
               WHERE c.stay_id = %s AND c.entry_type = 'rent_due'
               GROUP BY c.id, c.period, c.amount_paise ORDER BY c.period""", (stay_id,)).fetchall():
        if period_in_month(e["period"].year, e["period"].month, s["rent_day"])[1] <= out_date:
            continue
        stayed, charged_days = credit_days(e["period"], s["rent_day"], s["move_in_date"], out_date)
        net = max(0, e["net_paise"])
        credit = net - round(net * stayed / charged_days / 100) * 100
        if credit > 0:
            credits.append((e["period"], credit,
                            f"Moved out {out_date:%d %b %Y}: rent for {stayed} of {charged_days} days"))
    pending = s["rent_outstanding_paise"] + (final_charge[1] if final_charge else 0) - sum(c[1] for c in credits)
    return {"final_charge": final_charge, "credits": credits, "pending_rent_paise": pending}


def settle_move_out(conn: psycopg.Connection, stay_id: UUID, out_date: date, actor_id: UUID) -> dict:
    """At the actual move-out (the stay row locked by the caller): the last period prorated like the first. Writes
    `move_out_rent`'s answer: the final period's charge if it was never raised (no message: the resident is moving
    out), then each credit as a `move_out_credit` adjustment with its reason. Append-only."""
    out = move_out_rent(conn, stay_id, out_date)
    if out["final_charge"]:
        period, amount = out["final_charge"]
        conn.execute(
            """INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, period, created_by)
               VALUES (%s, 'rent_due', %s, %s, %s)""", (stay_id, amount, period, actor_id))
    for period, credit, reason in out["credits"]:
        conn.execute(
            """INSERT INTO ledger_entries (stay_id, entry_type, adjustment_kind, amount_paise, period, reason,
                                           created_by)
               VALUES (%s, 'adjustment', 'move_out_credit', %s, %s, %s, %s)""",
            (stay_id, credit, period, reason, actor_id))
    return out


_OPEN_STAYS = """
    SELECT s.id, s.rent_paise, s.move_in_date, s.rent_day, o.rent_auto_from, res.id AS resident_id, res.phone,
           res.language,
           split_part(res.full_name, ' ', 1) AS name, p.name AS property, p.id AS property_id, p.operator_id,
           r.label AS room, b.label AS bed, s.ref AS stay_ref, coalesce(o.legal_name, o.name) AS operator_name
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
    if not conn.execute("SELECT 1 FROM stays WHERE id = %s AND move_out_date IS NULL FOR UPDATE",
                        (s["id"],)).fetchone():
        return False  # moved out since the list was read (the move-out holds the same lock)
    amount = charge_for(s["rent_paise"], s["move_in_date"], start, end)
    row = conn.execute(
        """INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, period, created_by)
           VALUES (%s, 'rent_due', %s, %s, %s)
           ON CONFLICT (stay_id, period) WHERE entry_type = 'rent_due' DO NOTHING RETURNING id""",
        (s["id"], amount, start.replace(day=1), actor_id)).fetchone()
    if row is None:
        return False
    due = max(start, s["move_in_date"])
    variables = {"name": s["name"], "property": s["property"], "amount": rupees(amount),
                 "date": due}
    dedupe = f"rent-due:{s['id']}:{start.isoformat()}"
    notify(conn, event_key="rent.due", channels=["sms_dlt", "whatsapp"], language=s["language"] or "en",
           variables=variables, to_phone=s["phone"], dedupe_key=dedupe)
    # The email says "due today" when it is (IST, the app's clock); one email per charge either way.
    email_event = "rent.due_today" if due == today(conn) else "rent.due"
    email_resident(conn, s["resident_id"], email_event,
                   lambda lang: _due_email(conn, s, amount, due, start, end, lang), dedupe=f"{dedupe}:email")
    return True


def _due_email(conn: psycopg.Connection, s: dict, amount: int, due: date, start: date, end: date,
               language: str) -> dict:
    """The rent-due email's variables: the period it covers, room and bed, who it is paid to (the owner's legal name,
    with the property when it differs, as on the receipt), a reference (the PY- of a payment already started for
    this rent, else the stay's MI-: a PY- exists only once someone starts paying) and, where the resident can pay in
    NivasGo (online or by UPI to the owner), a pay link for exactly what is pending. Only for a linked, verified
    account. No link (no button) when nothing is payable here, when the resident owes nothing, or when the owner has
    already shared a live rent link (a new one would cancel it)."""
    from app import pay_options as po
    from app import payments

    pending = int(conn.execute("SELECT rent_outstanding_paise FROM stay_balances WHERE stay_id = %s",
                               (s["id"],)).fetchone()["rent_outstanding_paise"])
    payable = (po.online_reason(conn, s["operator_id"], s["property_id"], "rent") is None
               or po.options(conn, s["operator_id"], s["property_id"], "rent").upi.offered)
    shared = conn.execute("SELECT 1 FROM payment_links WHERE stay_id = %s AND purpose = 'rent' AND status = 'active' "
                          "AND expires_at > now()", (s["id"],)).fetchone()
    link = ""
    if payable and pending >= 100 and not shared:
        _, link = payments.create_link(conn, stay_id=s["id"], purpose="rent", amount_paise=pending, actor_id=None)
    first, last = max(start, s["move_in_date"]), end - timedelta(days=1)
    period = f"{datefmt.day(first, language)} – {datefmt.day(last, language)}"
    started = conn.execute("""SELECT ref FROM payment_orders WHERE stay_id = %s AND purpose = 'rent'
                              AND status IN ('created', 'pending') AND expires_at > now()
                              ORDER BY created_at DESC LIMIT 1""", (s["id"],)).fetchone()
    payee = s["operator_name"] or s["property"]
    if payee != s["property"]:
        payee = f"{payee} ({s['property']})"
    return {"property": s["property"], "amount": rupees(amount), "date": due, "period": period, "room": s["room"],
            "bed": s["bed"], "payee": payee, "ref": started["ref"] if started else s["stay_ref"], "link": link}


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

