"""The money book (docs/adr/0032 §1): an owner's own income and expenses per property, beside the rent ledger.

Rows come from the `money_book` view (migration 048): the book's own entries plus rent-ledger money and gateway
booking amounts, which are never copied. Balances: per property, two accounts (cash; bank = UPI, bank, card),
each from its newest opening balance on or before the day, plus money in minus money out since then. Profit
leaves deposits out; amounts kept from a deposit at move-out count as income. All amounts are integer paise.
"""
from __future__ import annotations

import calendar
import logging
from datetime import date, datetime, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

import psycopg

from app.config import settings
from app.money import rupees
from app.notifications.service import notify
from app.pdf_text import label

log = logging.getLogger(__name__)
IST = ZoneInfo("Asia/Kolkata")
ACCOUNTS = ("cash", "bank")


def today_ist() -> date:
    return datetime.now(IST).date()


def category_text(key: str | None, name: str | None, language: str) -> str:
    """A built-in category or source in the reader's language; an owner's own category as typed."""
    if name:
        return name
    return label(f"BOOK_CAT_{(key or 'other_out').upper()}", language)


def method_text(method: str, language: str) -> str:
    try:
        return label(f"BOOK_METHOD_{method.upper()}", language)
    except KeyError:
        return label("BOOK_METHOD_BANK", language)


# --- balances ---------------------------------------------------------------------------------------------

def balances(conn: psycopg.Connection, property_ids: list[UUID], on: date | None = None) -> dict[str, dict]:
    """{"cash": {"balance_paise", "opening_paise", "opening_as_of"}, "bank": {...}} at the end of `on` (IST),
    summed over the properties. opening_as_of is the newest opening's date when there is one property."""
    on = on or today_ist()
    rows = conn.execute(
        """WITH op AS (SELECT DISTINCT ON (property_id, account) property_id, account, amount_paise, as_of
                       FROM book_openings WHERE property_id = ANY(%(props)s) AND as_of <= %(on)s
                       ORDER BY property_id, account, as_of DESC, created_at DESC)
            SELECT acc.account,
                   coalesce((SELECT sum(o.amount_paise) FROM op o WHERE o.account = acc.account), 0)::bigint
                       AS opening_paise,
                   (SELECT max(o.as_of) FROM op o WHERE o.account = acc.account) AS opening_as_of,
                   coalesce((SELECT sum(CASE WHEN m.direction = 'in' THEN m.amount_paise ELSE -m.amount_paise END)
                             FROM money_book m LEFT JOIN op o ON o.property_id = m.property_id
                                                         AND o.account = m.account
                             WHERE m.property_id = ANY(%(props)s) AND m.account = acc.account AND m.moves_balance
                               AND m.entry_date <= %(on)s AND (o.as_of IS NULL OR m.entry_date >= o.as_of)), 0)::bigint
                       AS movement_paise
            FROM (VALUES ('cash'), ('bank')) acc(account)""",
        {"props": property_ids, "on": on}).fetchall()
    return {r["account"]: {"balance_paise": int(r["opening_paise"] + r["movement_paise"]),
                           "opening_paise": int(r["opening_paise"]), "opening_as_of": r["opening_as_of"]}
            for r in rows}


def cash_expected(conn: psycopg.Connection, property_id: UUID, on: date | None = None) -> int:
    return balances(conn, [property_id], on)["cash"]["balance_paise"]


def deposits_held(conn: psycopg.Connection, property_ids: list[UUID]) -> int:
    """Deposits held for residents (stay_balances, the rent ledger): not income, shown apart."""
    row = conn.execute(
        """SELECT coalesce(sum(sb.deposit_held_paise), 0)::bigint AS held FROM stay_balances sb
           JOIN stays s ON s.id = sb.stay_id JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
           WHERE r.property_id = ANY(%s)""", (property_ids,)).fetchone()
    return int(row["held"])


# --- totals and reports -----------------------------------------------------------------------------------

def totals(conn: psycopg.Connection, property_ids: list[UUID], start: date, end: date) -> dict[str, int]:
    """Income, expenses and profit between two IST days (inclusive). Deposits separately."""
    r = conn.execute(
        """SELECT coalesce(sum(amount_paise) FILTER (WHERE direction = 'in' AND in_profit), 0)::bigint AS in_paise,
                  coalesce(sum(amount_paise) FILTER (WHERE direction = 'out' AND in_profit), 0)::bigint AS out_paise,
                  coalesce(sum(amount_paise) FILTER (WHERE source = 'deposit_received'), 0)::bigint AS dep_in,
                  coalesce(sum(amount_paise) FILTER (WHERE source = 'deposit_refund'), 0)::bigint AS dep_out
           FROM money_book WHERE property_id = ANY(%s) AND entry_date BETWEEN %s AND %s""",
        (property_ids, start, end)).fetchone()
    return {"in_paise": int(r["in_paise"]), "out_paise": int(r["out_paise"]),
            "profit_paise": int(r["in_paise"] - r["out_paise"]),
            "deposits_received_paise": int(r["dep_in"]), "deposits_refunded_paise": int(r["dep_out"])}


def by_category(conn: psycopg.Connection, property_ids: list[UUID], start: date, end: date) -> list[dict]:
    return conn.execute(
        """SELECT direction, category_key, category_name, category_id, sum(amount_paise)::bigint AS amount_paise,
                  count(*)::int AS entries, bool_and(in_profit) AS in_profit
           FROM money_book WHERE property_id = ANY(%s) AND entry_date BETWEEN %s AND %s
           GROUP BY direction, category_key, category_name, category_id
           ORDER BY direction, sum(amount_paise) DESC""", (property_ids, start, end)).fetchall()


def by_property(conn: psycopg.Connection, property_ids: list[UUID], start: date, end: date) -> list[dict]:
    return conn.execute(
        """SELECT p.id AS property_id, p.name,
                  coalesce(sum(m.amount_paise) FILTER (WHERE m.direction = 'in' AND m.in_profit), 0)::bigint
                      AS in_paise,
                  coalesce(sum(m.amount_paise) FILTER (WHERE m.direction = 'out' AND m.in_profit), 0)::bigint
                      AS out_paise
           FROM properties p LEFT JOIN money_book m ON m.property_id = p.id AND m.entry_date BETWEEN %s AND %s
           WHERE p.id = ANY(%s) GROUP BY p.id, p.name ORDER BY p.name""", (start, end, property_ids)).fetchall()


def rows_between(conn: psycopg.Connection, property_ids: list[UUID], start: date, end: date) -> list[dict]:
    """Every book row in the range, oldest first (exports)."""
    return conn.execute(
        """SELECT m.*, p.name AS property FROM money_book m JOIN properties p ON p.id = m.property_id
           WHERE m.property_id = ANY(%s) AND m.entry_date BETWEEN %s AND %s
           ORDER BY m.entry_date, m.created_at, m.source_id""", (property_ids, start, end)).fetchall()


MONTHS_TE = ("జనవరి", "ఫిబ్రవరి", "మార్చి", "ఏప్రిల్", "మే", "జూన్", "జూలై", "ఆగస్టు", "సెప్టెంబర్", "అక్టోబర్",
             "నవంబర్", "డిసెంబర్")


def month_text(d: date, language: str) -> str:
    return f"{MONTHS_TE[d.month - 1]} {d.year}" if language == "te" else d.strftime("%B %Y")


def month_bounds(d: date) -> tuple[date, date]:
    return d.replace(day=1), d.replace(day=calendar.monthrange(d.year, d.month)[1])


# --- recurring expenses -> bills ---------------------------------------------------------------------------

def falls_on(item: dict, d: date) -> bool:
    if d < item["starts_on"]:
        return False
    if item["frequency"] == "weekly":
        return d.isoweekday() == item["weekday"]
    last = calendar.monthrange(d.year, d.month)[1]
    return d.day == min(item["day_of_month"], last)


def _owner_contact(conn: psycopg.Connection, operator_id: UUID) -> dict | None:
    return conn.execute(
        """SELECT u.id, u.language, u.email, u.email_verified_at FROM role_grants g JOIN users u ON u.id = g.user_id
           WHERE g.operator_id = %s AND g.role = 'owner' AND g.revoked_at IS NULL AND u.active
           ORDER BY g.granted_at LIMIT 1""", (operator_id,)).fetchone()


def _lang(who: dict) -> str:
    return who["language"] if who["language"] in ("en", "te") else "en"


def post_bills(conn: psycopg.Connection, on: date, catch_up_days: int = 7) -> int:
    """Every active recurring expense falling on a day in the last week up to `on` becomes a bill (once). The owner
    hears about today's (push, and email when verified)."""
    made = 0
    items = conn.execute("""SELECT r.*, c.key AS category_key, c.name AS category_name, p.name AS property
                            FROM book_recurring r JOIN book_categories c ON c.id = r.category_id
                            JOIN properties p ON p.id = r.property_id WHERE r.active""").fetchall()
    for item in items:
        for back in range(catch_up_days, -1, -1):
            d = on - timedelta(days=back)
            if not falls_on(item, d):
                continue
            due = conn.execute(
                """INSERT INTO book_bills (recurring_id, operator_id, property_id, due_on, amount_paise)
                   VALUES (%s, %s, %s, %s, %s) ON CONFLICT (recurring_id, due_on) DO NOTHING RETURNING id""",
                (item["id"], item["operator_id"], item["property_id"], d, item["amount_paise"])).fetchone()
            if not due:
                continue
            made += 1
            if d == on:
                _tell_bill(conn, item, due["id"], d)
    return made


def _tell_bill(conn: psycopg.Connection, item: dict, bill_id: UUID, d: date) -> None:
    who = _owner_contact(conn, item["operator_id"])
    if not who:
        return
    lang = _lang(who)
    link = f"{settings.web_base_url}/owner/book/recurring"
    what = category_text(item["category_key"], item["category_name"], lang)
    if item["vendor"]:
        what = f"{what} ({item['vendor']})"
    variables = {"item": what, "amount": rupees(item["amount_paise"]), "property": item["property"], "link": link}
    if who["email"] and who["email_verified_at"]:
        notify(conn, event_key="book.due_today", channels=["email_ses"], language=lang, variables=variables,
               to_email=who["email"], user_id=who["id"], dedupe_key=f"book.due_today:{bill_id}:email")
    notify(conn, event_key="book.due_today", channels=["push_expo"], language=lang, variables={"link": link},
           user_id=who["id"], dedupe_key=f"book.due_today:{bill_id}:push")


# --- monthly summary email (the 1st, IST) -----------------------------------------------------------------

def monthly_summaries(conn: psycopg.Connection, on: date) -> int:
    """On the 1st: last month's income, expenses and profit for each owner with anything in the book, by email
    (verified address only). Once per owner and month (the outbox dedupe key)."""
    if on.day != 1:
        return 0
    start, end = month_bounds(on - timedelta(days=1))
    sent = 0
    for op in conn.execute(
            """SELECT DISTINCT operator_id FROM money_book WHERE entry_date BETWEEN %s AND %s""",
            (start, end)).fetchall():
        who = _owner_contact(conn, op["operator_id"])
        if not who or not who["email"] or not who["email_verified_at"]:
            continue
        props = [r["id"] for r in conn.execute("SELECT id FROM properties WHERE operator_id = %s",
                                               (op["operator_id"],)).fetchall()]
        t = totals(conn, props, start, end)
        lang = _lang(who)
        ids = notify(conn, event_key="book.monthly_summary", channels=["email_ses"], language=lang,
                     variables={"month": month_text(start, lang), "income": rupees(t["in_paise"]),
                                "expenses": rupees(t["out_paise"]), "profit": rupees(t["profit_paise"]),
                                "deposits": rupees(deposits_held(conn, props)),
                                "link": f"{settings.web_base_url}/owner/book/reports"},
                     to_email=who["email"], user_id=who["id"],
                     dedupe_key=f"book.monthly_summary:{op['operator_id']}:{start:%Y-%m}")
        sent += len(ids)
    return sent


def run_daily(conn: psycopg.Connection, on: date | None = None) -> dict[str, Any]:
    """The worker's daily pass (hourly, idempotent): post recurring bills; on the 1st, monthly summaries."""
    on = on or today_ist()
    counts = {"bills": post_bills(conn, on), "summaries": monthly_summaries(conn, on)}
    return {k: v for k, v in counts.items() if v}
