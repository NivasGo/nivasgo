"""Plan limits (docs/adr/0031 §11; Srini, 2026-12-06): enforced only when adding beyond the plan.

- **Counted** like size categories count (migration 040): properties = the owner's properties; beds = active beds
  in all of them (a bed under repair doesn't count); team = active warden and staff grants (logins; a
  `staff_members` row without a login doesn't count).
- **Refused**: an addition (a property, a room's beds, a bed, a warden or staff login) that would take the owner
  beyond the plan's limit: 409 `plan_limit_<key>` with `counts = {"limit": N, "current": M}`. Nothing else is ever
  refused for a plan: edits, a bed back from repair, move-in and move-out, payments, reads and exports all work.
- **Already over** (when enforcement started, or after a downgrade or a move to Free): a 30-day notice starts
  (`plan_limit_notices`). During it additions still work; from `ends_on` only additions beyond the limit stop.
  Back within the limit, or on a plan that allows what they have, the notice clears. A second notice for the
  same limit and plan is given only after a plan change, so freeing beds and taking them back from repair
  doesn't restart the 30 days.
- **Messages**: email (verified) and push to the owner, en + te, when a notice starts and 7 days before it ends
  (`billing.plan_limit_started`, `billing.plan_limit_ending`), each once (billing_notices); and, while any limit is
  still over, a weekly reminder (`billing.plan_limit_weekly`, at most once every 7 days per owner, not in the week
  after a notice started nor in the 7 days before one ends). The warning is on Plan & billing, not on Today
  (Srini, owner experience pass 2026-12-07).
"""
from __future__ import annotations

from datetime import date, timedelta
from typing import Literal
from uuid import UUID

import psycopg

from app import billing
from app.auth import audit
from app.errors import ApiError
from app.pricing import today_ist

LimitKey = Literal["properties", "beds", "team"]
LIMIT_KEYS: tuple[LimitKey, ...] = ("properties", "beds", "team")
NOTICE_DAYS = 30
ENDING_DAYS = 7
WEEKLY_DAYS = 7

# What the limit counts, in the message's language (the template has {what}).
WHAT = {
    "en": {"properties": "properties", "beds": "beds", "team": "warden and staff accounts"},
    "te": {"properties": "ప్రాపర్టీలు", "beds": "బెడ్లు", "team": "వార్డెన్, సిబ్బంది ఖాతాలు"},
}


def usage(conn: psycopg.Connection, operator_id: UUID) -> dict[str, int]:
    row = conn.execute(
        """SELECT (SELECT count(*) FROM properties WHERE operator_id = %(op)s) AS properties,
                  (SELECT count(*) FROM beds b JOIN rooms r ON r.id = b.room_id
                   JOIN properties p ON p.id = r.property_id
                   WHERE p.operator_id = %(op)s AND b.active) AS beds,
                  (SELECT count(*) FROM role_grants WHERE operator_id = %(op)s AND revoked_at IS NULL
                   AND role::text IN ('warden', 'staff')) AS team""", {"op": operator_id}).fetchone()
    return {k: int(row[k]) for k in LIMIT_KEYS}


def plan_limits(conn: psycopg.Connection, operator_id: UUID) -> tuple[str, dict[str, int | None]]:
    """The plan the owner is on now and its limits (None = no limit)."""
    billing.billing_row(conn, operator_id)
    row = conn.execute(
        """SELECT b.plan_key, p.max_properties, p.max_beds, p.max_team FROM operator_billing b
           JOIN billing_plans p ON p.key = b.plan_key WHERE b.operator_id = %s""", (operator_id,)).fetchone()
    return row["plan_key"], {"properties": row["max_properties"], "beds": row["max_beds"], "team": row["max_team"]}


def _may_start(conn: psycopg.Connection, operator_id: UUID, key: str, plan_key: str) -> bool:
    """No second notice for the same limit and plan after the owner came back within it (only a plan change
    gives a new one)."""
    last = conn.execute(
        """SELECT plan_key, cleared_why FROM plan_limit_notices WHERE operator_id = %s AND limit_key = %s
           ORDER BY created_at DESC LIMIT 1""", (operator_id, key)).fetchone()
    return not (last and last["cleared_why"] == "under_limit" and last["plan_key"] == plan_key)


def sync(conn: psycopg.Connection, operator_id: UUID, on: date | None = None) -> list[dict]:
    """Starts a notice for each limit the owner is over (if none is running), clears notices of limits they are
    within again, and returns each limit's state: allowed, have, over, the running notice and whether additions
    beyond the limit are refused today."""
    on = on or today_ist()
    plan_key, limits = plan_limits(conn, operator_id)
    have = usage(conn, operator_id)
    running = {n["limit_key"]: n for n in conn.execute(
        "SELECT * FROM plan_limit_notices WHERE operator_id = %s AND cleared_at IS NULL", (operator_id,))}
    out = []
    for key in LIMIT_KEYS:
        allowed, count = limits[key], have[key]
        over = allowed is not None and count > allowed
        notice = running.get(key)
        if notice and not over:
            why = "under_limit" if notice["plan_key"] == plan_key else "plan_changed"
            conn.execute("UPDATE plan_limit_notices SET cleared_at = now(), cleared_why = %s WHERE id = %s",
                         (why, notice["id"]))
            audit(conn, None, "plan_limit.notice_cleared", "operator", str(operator_id),
                  {"limit": key, "why": why, "plan": plan_key, "allowed": allowed, "have": count})
            notice = None
        elif over and not notice and _may_start(conn, operator_id, key, plan_key):
            notice = conn.execute(
                """INSERT INTO plan_limit_notices (operator_id, limit_key, plan_key, allowed, had, started_on, ends_on)
                   VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING *""",
                (operator_id, key, plan_key, allowed, count, on, on + timedelta(days=NOTICE_DAYS))).fetchone()
            audit(conn, None, "plan_limit.notice_started", "operator", str(operator_id),
                  {"limit": key, "plan": plan_key, "allowed": allowed, "have": count,
                   "ends_on": notice["ends_on"].isoformat()})
        in_notice = notice is not None and on < notice["ends_on"]
        out.append({"limit": key, "allowed": allowed, "have": count, "over": over,
                    "notice_started_on": notice["started_on"] if notice else None,
                    "blocked_from": notice["ends_on"] if notice else None,
                    "blocked": over and not in_notice, "notice_id": notice["id"] if notice else None})
    return out


def check_addition(conn: psycopg.Connection, operator_id: UUID, key: LimitKey, adding: int = 1) -> None:
    """Refuses an addition beyond the plan's limit, unless the owner's 30 days' notice is still running.
    One addition at a time per owner (the billing row is locked), so two at once can't both slip under."""
    billing.billing_row(conn, operator_id, lock=True)
    state = next(s for s in sync(conn, operator_id) if s["limit"] == key)
    allowed = state["allowed"]
    if allowed is None or state["have"] + adding <= allowed:
        return
    if state["over"] and not state["blocked"]:
        return  # still within the 30 days' notice
    raise ApiError(409, f"plan_limit_{key}", counts={"limit": allowed, "current": state["have"]})


def run_daily(conn: psycopg.Connection, on: date | None = None) -> dict[str, int]:
    """Every owner: start and clear notices; tell the owner when one starts and 7 days before it ends (once each)."""
    on = on or today_ist()
    counts: dict[str, int] = {}
    for row in conn.execute("SELECT id FROM operators ORDER BY id").fetchall():
        sync(conn, row["id"], on)
    for n in conn.execute(
            """SELECT n.*, p.name_en FROM plan_limit_notices n JOIN operator_billing b ON b.operator_id = n.operator_id
               JOIN billing_plans p ON p.key = b.plan_key
               WHERE n.cleared_at IS NULL AND n.ends_on > %s ORDER BY n.created_at""", (on,)).fetchall():
        have = usage(conn, n["operator_id"])[n["limit_key"]]
        allowed = plan_limits(conn, n["operator_id"])[1][n["limit_key"]]
        variables = {"plan": n["name_en"], "allowed": str(allowed), "have": str(have),
                     "date": billing.day_text(n["ends_on"])}
        localized = {lang: {"what": words[n["limit_key"]]} for lang, words in WHAT.items()}
        for kind, event, due in (("plan_limit_started", "billing.plan_limit_started", True),
                                 ("plan_limit_ending", "billing.plan_limit_ending",
                                  (n["ends_on"] - on).days <= ENDING_DAYS)):
            if due and billing._tell(conn, n["operator_id"], kind, str(n["id"]), event, variables, localized):
                counts[kind] = counts.get(kind, 0) + 1
    for o in conn.execute(
            """SELECT n.operator_id, p.name_en, max(n.started_on) AS newest_start,
                      bool_or(n.ends_on > %(on)s AND n.ends_on - %(on)s <= %(ending)s) AS ending_soon,
                      (SELECT max(about) FROM billing_notices bn WHERE bn.operator_id = n.operator_id
                       AND bn.kind = 'plan_limit_weekly') AS last_weekly
               FROM plan_limit_notices n JOIN operator_billing b ON b.operator_id = n.operator_id
               JOIN billing_plans p ON p.key = b.plan_key
               WHERE n.cleared_at IS NULL GROUP BY n.operator_id, p.name_en ORDER BY n.operator_id""",
            {"on": on, "ending": ENDING_DAYS}).fetchall():
        if (on - o["newest_start"]).days < WEEKLY_DAYS or o["ending_soon"]:
            continue  # the started or ending message already told them this week
        if o["last_weekly"] and (on - date.fromisoformat(o["last_weekly"])).days < WEEKLY_DAYS:
            continue
        if billing._tell(conn, o["operator_id"], "plan_limit_weekly", on.isoformat(), "billing.plan_limit_weekly",
                         {"plan": o["name_en"]}):
            counts["plan_limit_weekly"] = counts.get("plan_limit_weekly", 0) + 1
    return counts
