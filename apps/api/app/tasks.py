"""Tasks (docs/adr/0032 §3; migration 049): repeat rules and the worker's system tasks.

System tasks are made and closed by `sync_system_tasks` (worker, hourly; idempotent): each cause has a
`system_key`, and the partial unique index `one_open_task_per_cause` keeps one open task per cause. When the
cause goes away the task is closed (status done, done_by NULL = closed by NivasGo). Reasons are a key and
parameters (counts, dates, BK-/MI- references, room labels), never a person's name: staff may see a task.
"""
from __future__ import annotations

import calendar
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import psycopg
from psycopg.types.json import Jsonb

IST = ZoneInfo("Asia/Kolkata")
RENT_GRACE_DAYS = 5         # rent this many days past its due date (rent_due_date) and still pending is overdue
HOLD_WARNING_HOURS = 24     # a held bed whose hold ends within this many hours
LICENCE_WARNING_DAYS = 30   # licences expiring within 30 days (or already expired)
REOPEN_HOURS = 24           # "Undo" on a done task (follow-up 5; the database allows the same window, migration 056)


def today_ist(now: datetime | None = None) -> date:
    return (now or datetime.now(IST)).astimezone(IST).date()


def _add_month(d: date) -> date:
    y, m = (d.year + 1, 1) if d.month == 12 else (d.year, d.month + 1)
    return date(y, m, min(d.day, calendar.monthrange(y, m)[1]))


def next_due(due_on: date, repeat: str, today: date) -> date:
    """The next due date of a repeating task: one step after the last due date, and never today or earlier
    (a daily task done late does not come back already overdue)."""
    step = {"daily": lambda d: d + timedelta(days=1), "weekly": lambda d: d + timedelta(days=7),
            "monthly": _add_month}[repeat]
    nxt = step(due_on)
    while nxt <= today:
        nxt = step(nxt)
    return nxt


def complete(conn: psycopg.Connection, task: dict, user_id, today: date | None = None) -> dict | None:
    """Mark an open task done; a repeating one gets its next task (same title, assignee, repeat).
    Returns the next task, if any."""
    conn.execute("UPDATE tasks SET status = 'done', done_by = %s, done_at = now() WHERE id = %s",
                 (user_id, task["id"]))
    if task["repeat"] == "none":
        return None
    due = next_due(task["due_on"], task["repeat"], today or today_ist())
    return conn.execute(
        """INSERT INTO tasks (property_id, title, title_key, due_on, assignee_id, repeat, source, previous_task_id,
                              created_by)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
           ON CONFLICT (previous_task_id) DO NOTHING RETURNING *""",
        (task["property_id"], task["title"], task["title_key"], due, task["assignee_id"], task["repeat"],
         task["source"], task["id"], task["created_by"])).fetchone()


def reopenable(task: dict, now: datetime | None = None) -> bool:
    """A done task a person closed (not one NivasGo made: source 'system'), within REOPEN_HOURS."""
    return (task["status"] == "done" and task["source"] != "system" and task["done_by"] is not None
            and task["done_at"] is not None
            and task["done_at"] > (now or datetime.now(IST)) - timedelta(hours=REOPEN_HOURS))


def reopen(conn: psycopg.Connection, task_id) -> None:
    """Back to open (status, done_by and done_at only). A repeating task keeps the next task it already made, and
    marking it done again makes no second one (`complete`: previous_task_id is unique, ON CONFLICT DO NOTHING)."""
    conn.execute("UPDATE tasks SET status = 'open', done_by = NULL, done_at = NULL WHERE id = %s", (task_id,))


# --- system tasks -------------------------------------------------------------------------------------------
# Each query returns: property_id, system_key, title_key, reason_key, due_on, params (jsonb).
_CAUSES = {
    # Rent past its due date by more than RENT_GRACE_DAYS and still pending: one task per property.
    "rent_overdue": """
        SELECT p.id AS property_id, 'rent_overdue:' || p.id AS system_key, 'rent_overdue' AS title_key,
               'rent_overdue' AS reason_key, %(today)s::date AS due_on,
               jsonb_build_object('count', count(*), 'amount_paise', sum(sb.rent_outstanding_paise)::bigint) AS params
        FROM stay_balances sb JOIN stays s ON s.id = sb.stay_id JOIN beds b ON b.id = s.bed_id
        JOIN rooms r ON r.id = b.room_id JOIN properties p ON p.id = r.property_id
        WHERE s.move_out_date IS NULL AND sb.rent_outstanding_paise > 0
          AND EXISTS (SELECT 1 FROM ledger_entries e WHERE e.stay_id = s.id AND e.entry_type = 'rent_due'
                      AND rent_due_date(e.period, s.rent_day, s.move_in_date) <= %(today)s::date - %(grace)s)
        GROUP BY p.id""",
    # A bed held for an accepted booking whose hold ends within HOLD_WARNING_HOURS.
    "hold_expiring": """
        SELECT bk.property_id, 'hold_expiring:' || bk.id AS system_key, 'hold_expiring' AS title_key,
               'hold_expiring' AS reason_key, (bk.hold_expires_at AT TIME ZONE 'Asia/Kolkata')::date AS due_on,
               jsonb_build_object('booking_ref', bk.ref, 'room', r.label, 'bed', b.label,
                                  'expires_at', to_char(bk.hold_expires_at AT TIME ZONE 'Asia/Kolkata',
                                                        'YYYY-MM-DD"T"HH24:MI:SS"+05:30"')) AS params
        FROM bookings bk JOIN beds b ON b.id = bk.bed_id JOIN rooms r ON r.id = b.room_id
        WHERE bk.status = 'accepted' AND bk.hold_expires_at IS NOT NULL
          AND bk.hold_expires_at > now() AND bk.hold_expires_at <= now() + make_interval(hours => %(hold)s)""",
    # The newest document of each type, not rejected, expiring within LICENCE_WARNING_DAYS (or expired).
    "licence_expiring": """
        SELECT d.property_id, 'licence_expiring:' || d.property_id || ':' || d.doc_type AS system_key,
               'licence_expiring' AS title_key, 'licence_expiring' AS reason_key, d.expires_on AS due_on,
               jsonb_build_object('doc_type', d.doc_type::text, 'expires_on', d.expires_on) AS params
        FROM (SELECT DISTINCT ON (property_id, doc_type) * FROM compliance_documents WHERE rejected_at IS NULL
              ORDER BY property_id, doc_type, expires_on DESC NULLS FIRST, created_at DESC) d
        WHERE d.expires_on IS NOT NULL AND d.expires_on <= %(today)s::date + %(licence)s""",
    # A resident on notice: plan the move-out (room, bed and the MI- reference; no name).
    "on_notice": """
        SELECT r.property_id, 'on_notice:' || s.id AS system_key, 'on_notice' AS title_key,
               'on_notice' AS reason_key,
               greatest(%(today)s::date, coalesce(s.expected_move_out_date, s.notice_given_on + p.notice_days))
                   AS due_on,
               jsonb_build_object('stay_ref', s.ref, 'room', r.label, 'bed', b.label,
                                  'move_out_on', coalesce(s.expected_move_out_date,
                                                          s.notice_given_on + p.notice_days)) AS params
        FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
        JOIN properties p ON p.id = r.property_id
        WHERE s.move_out_date IS NULL AND s.notice_given_on IS NOT NULL""",
    # Current residents without police verification: one task per property with the count.
    "police_pending": """
        SELECT r.property_id, 'police_pending:' || r.property_id AS system_key, 'police_pending' AS title_key,
               'police_pending' AS reason_key, %(today)s::date AS due_on,
               jsonb_build_object('count', count(*)) AS params
        FROM stays s JOIN residents res ON res.id = s.resident_id JOIN beds b ON b.id = s.bed_id
        JOIN rooms r ON r.id = b.room_id
        WHERE s.move_out_date IS NULL AND s.move_in_date <= %(today)s::date
          AND res.police_verification <> 'verified' AND res.anonymized_at IS NULL
        GROUP BY r.property_id""",
}


def sync_system_tasks(conn: psycopg.Connection, now: datetime | None = None) -> dict[str, int]:
    """Open a task for every current cause, refresh its reason, close the ones whose cause went away.
    Safe to run any number of times (hourly in the worker)."""
    today = today_ist(now)
    args = {"today": today, "grace": RENT_GRACE_DAYS, "hold": HOLD_WARNING_HOURS, "licence": LICENCE_WARNING_DAYS}
    keys: list[str] = []
    opened = 0
    for sql in _CAUSES.values():
        for c in conn.execute(sql, args).fetchall():
            keys.append(c["system_key"])
            row = conn.execute(
                """INSERT INTO tasks (property_id, title_key, due_on, source, system_key, reason_key, reason_params)
                   VALUES (%s, %s, %s, 'system', %s, %s, %s)
                   ON CONFLICT (system_key) WHERE status = 'open' DO UPDATE
                       SET reason_params = EXCLUDED.reason_params, due_on = EXCLUDED.due_on
                       WHERE tasks.reason_params IS DISTINCT FROM EXCLUDED.reason_params
                          OR tasks.due_on IS DISTINCT FROM EXCLUDED.due_on
                   RETURNING (xmax = 0) AS inserted""",
                (c["property_id"], c["title_key"], c["due_on"], c["system_key"], c["reason_key"],
                 Jsonb(c["params"]))).fetchone()
            opened += bool(row and row["inserted"])
    closed = conn.execute(
        """UPDATE tasks SET status = 'done', done_at = now()
           WHERE source = 'system' AND status = 'open' AND NOT (system_key = ANY(%s))""", (keys,)).rowcount
    return {"opened": opened, "closed": closed, "open": len(keys)}
