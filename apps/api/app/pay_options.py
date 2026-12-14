"""Which ways to pay a payment offers (ADR 0034 §2), the owner's Payment settings and the bed hold time.

Booking amounts by UPI also need the owner's track record and no escalated refund (migration 072).
Order of the rules: the `payments.online` kill switch → admin gateway rules (payment_gateway_rules, migration 073:
the most specific active rule wins) → the owner's settings per payment type → what exists (an active UPI ID; an active
gateway account). If the owner chose online but online isn't available, the payment falls back to Pay by UPI when
there is an active UPI ID.
"""
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Literal
from uuid import UUID
from zoneinfo import ZoneInfo

import psycopg

from app import clock, flags
from app import payments as pay
from app.requests import booking_hold_hours as hold_hours  # noqa: F401 (the rule lives with bookings)

Purpose = Literal["booking_amount", "rent", "deposit"]
PURPOSES: tuple[Purpose, ...] = ("booking_amount", "rent", "deposit")

# Defaults when the owner hasn't saved a choice: rent by UPI, booking amount online, deposit by UPI until the owner
# chooses (the settings screen asks, because `chosen` is false).
DEFAULTS: dict[Purpose, tuple[bool, bool]] = {
    "booking_amount": (False, True),
    "rent": (True, False),
    "deposit": (True, False),
}

HOLD_HOURS_MIN, HOLD_HOURS_MAX = 12, 48

# New-owner guard (Srini, 2026-12-11): a booking amount comes from a stranger, so it goes by UPI straight to the owner
# only once the owner has a track record: this many completed move-ins (bookings made on NivasGo by someone outside
# the operator, paid through the gateway, then Moved in; residents added by hand or bookings marked paid by the owner
# don't count, so the rule can't be self-served), or this long since NivasGo first accepted one
# of their UPI IDs. A finance/platform admin can allow it earlier. Until then booking amounts use the gateway only.
# Rent and deposits by UPI are not affected.
TRACK_RECORD_MOVE_INS, TRACK_RECORD_DAYS = 3, 60


@dataclass(frozen=True)
class Method:
    offered: bool
    reason: str | None  # why it isn't offered (a code for errorMessage), None when offered


@dataclass(frozen=True)
class Options:
    upi: Method
    online: Method
    upi_fallback: bool  # UPI is offered only because the owner's online choice isn't available
    upi_id: dict | None  # the active UPI ID payments go to (property's own, else the operator's)


# --- the owner's choices -------------------------------------------------------------------------

def type_setting(conn: psycopg.Connection, operator_id: UUID, purpose: Purpose) -> dict:
    row = conn.execute("""SELECT upi_enabled, online_enabled FROM operator_payment_settings
                          WHERE operator_id = %s AND purpose = %s""", (operator_id, purpose)).fetchone()
    if row:
        return {"upi_enabled": row["upi_enabled"], "online_enabled": row["online_enabled"], "chosen": True}
    upi, online = DEFAULTS[purpose]
    return {"upi_enabled": upi, "online_enabled": online, "chosen": False}


def save_type_setting(conn: psycopg.Connection, operator_id: UUID, purpose: Purpose, *, upi_enabled: bool,
                      online_enabled: bool, actor_id: UUID) -> None:
    """The database refuses both off (one_way_to_pay); the router turns that into 422 payment_method_required."""
    conn.execute(
        """INSERT INTO operator_payment_settings (operator_id, purpose, upi_enabled, online_enabled, updated_by)
           VALUES (%s, %s, %s, %s, %s)
           ON CONFLICT (operator_id, purpose) DO UPDATE SET upi_enabled = EXCLUDED.upi_enabled,
               online_enabled = EXCLUDED.online_enabled, updated_by = EXCLUDED.updated_by, updated_at = now()""",
        (operator_id, purpose, upi_enabled, online_enabled, actor_id))


# --- what exists -----------------------------------------------------------------------------------

def upi_ids(conn: psycopg.Connection, operator_id: UUID) -> list[dict]:
    """For the owner's Payment settings: per scope (the operator's own, each property's), the active UPI ID, the one
    waiting for NivasGo's check, and the latest refused one (with the reason) when nothing newer was added since."""
    return conn.execute(
        """SELECT u.*, p.name AS property_name FROM operator_upi_ids u
           LEFT JOIN properties p ON p.id = u.property_id
           WHERE u.operator_id = %(o)s AND (u.status IN ('waiting_check', 'active') OR (
               u.status = 'check_failed' AND NOT EXISTS (
                   SELECT 1 FROM operator_upi_ids n WHERE n.operator_id = u.operator_id
                     AND n.property_id IS NOT DISTINCT FROM u.property_id AND n.created_at > u.created_at)))
           ORDER BY u.property_id NULLS FIRST, p.name, u.created_at""", {"o": operator_id}).fetchall()


def payee_upi_id(conn: psycopg.Connection, operator_id: UUID, property_id: UUID | None) -> tuple[dict | None, str]:
    """The UPI ID a payment for this property goes to, or None with the reason. A property's own UPI ID wins once
    it is active; until then (or without one) the operator's active UPI ID is used. A UPI ID waiting for the check
    is never paid to."""
    rows = conn.execute(
        """SELECT * FROM operator_upi_ids WHERE operator_id = %s AND status IN ('waiting_check', 'active')
             AND (property_id IS NULL OR property_id = %s)
           ORDER BY property_id NULLS LAST""", (operator_id, property_id)).fetchall()
    active = [r for r in rows if r["status"] == "active"]
    if active:
        return active[0], ""  # the property's own first (NULLS LAST), else the operator's
    return None, "upi_waiting_check" if rows else "upi_not_set_up"


# Most specific first (ADR 0034 §2): operator + type, operator, city + type, city, type, everything.
_RULE = """
    SELECT r.* FROM payment_gateway_rules r
    WHERE r.ended_at IS NULL
      AND (r.operator_id IS NULL OR r.operator_id = %(o)s)
      AND (r.city_slug IS NULL OR r.city_slug = (SELECT slugify(p.city) FROM properties p WHERE p.id = %(p)s))
      AND (r.purpose IS NULL OR r.purpose = %(t)s::payment_purpose)
    ORDER BY CASE WHEN r.operator_id IS NOT NULL AND r.purpose IS NOT NULL THEN 1
                  WHEN r.operator_id IS NOT NULL THEN 2
                  WHEN r.city_slug IS NOT NULL AND r.purpose IS NOT NULL THEN 3
                  WHEN r.city_slug IS NOT NULL THEN 4
                  WHEN r.purpose IS NOT NULL THEN 5 ELSE 6 END
    LIMIT 1"""


def gateway_rule(conn: psycopg.Connection, operator_id: UUID, property_id: UUID | None,
                 purpose: Purpose) -> dict | None:
    """The admin rule that decides online payment here, if any (city rules need the property)."""
    return conn.execute(_RULE, {"o": operator_id, "p": property_id, "t": purpose}).fetchone()


def rules_by_city(conn: psycopg.Connection, operator_id: UUID, purpose: Purpose) -> list[dict]:
    """The rule that decides online payment for this payment type in each city where the operator has a property
    (one entry with city None when it has none yet): what the admin "What applies" check and the owner's Payment
    settings show. `rule` is None where no rule matches (online allowed by default)."""
    cities = conn.execute(
        """SELECT DISTINCT ON (c.slug) c.slug, c.name, c.name_te, p.id AS property_id
           FROM properties p JOIN cities c ON c.slug = slugify(p.city)
           WHERE p.operator_id = %s ORDER BY c.slug, p.created_at""", (operator_id,)).fetchall()
    places = [(c["slug"], c["name"], c["name_te"], c["property_id"]) for c in cities] or [(None, None, None, None)]
    return [{"city_slug": slug, "city_name": name, "city_name_te": name_te,
             "rule": gateway_rule(conn, operator_id, prop, purpose)} for slug, name, name_te, prop in places]


def rules_for_city_stops(conn: psycopg.Connection, operator_id: UUID, purpose: Purpose) -> list[dict]:
    """The rules_by_city entries whose rule stops online payment, one per rule (an owner-wide stop is listed once)."""
    seen: set = set()
    out = []
    for c in rules_by_city(conn, operator_id, purpose):
        if c["rule"] is not None and not c["rule"]["online_allowed"] and c["rule"]["id"] not in seen:
            seen.add(c["rule"]["id"])
            out.append(c)
    return out


def online_reason(conn: psycopg.Connection, operator_id: UUID, property_id: UUID | None = None,
                  purpose: Purpose | None = None) -> str | None:
    """Why online payment can't be used here (None: it can): the kill switch, NivasGo's rules, the account. Not the
    owner's own switch for the type (pay links the owner sends offer it whatever the switch says)."""
    if not flags.enabled(conn, "payments.online"):
        return "online_paused"
    if purpose is not None:
        rule = gateway_rule(conn, operator_id, property_id, purpose)
        if rule is not None and not rule["online_allowed"]:
            return "online_stopped"
    status = pay.online_status(conn, operator_id)
    if status["available"]:
        return None
    return {"not_configured": "online_not_configured", "account_pending": "online_account_pending"}.get(
        status["reason"], "online_no_account")


def booking_upi_track_record(conn: psycopg.Connection, operator_id: UUID) -> dict:
    """Whether booking amounts may go by UPI to this operator, and why (shown to the owner and to admins)."""
    row = conn.execute(
        """SELECT (SELECT count(*) FROM bookings bk JOIN properties p ON p.id = bk.property_id
                   WHERE p.operator_id = o.id AND bk.status IN ('moved_in', 'moved_out')
                     AND EXISTS (SELECT 1 FROM payment_orders po WHERE po.booking_id = bk.id
                                 AND po.payment_method = 'gateway' AND po.status = 'paid')
                     AND NOT EXISTS (SELECT 1 FROM role_grants g WHERE g.user_id = bk.tenant_user_id
                                     AND g.operator_id = o.id)) AS move_ins,
                  (SELECT min(checked_at) FROM operator_upi_ids
                   WHERE operator_id = o.id AND checked_at IS NOT NULL
                     AND status IN ('active', 'replaced') ) AS verified_at,
                  o.booking_upi_allowed_at
           FROM operators o WHERE o.id = %s""", (operator_id,)).fetchone()
    days = None
    if row["verified_at"] is not None:
        days = conn.execute("SELECT (now()::date - %s::date) AS d", (row["verified_at"],)).fetchone()["d"]
    allowed = (row["booking_upi_allowed_at"] is not None or row["move_ins"] >= TRACK_RECORD_MOVE_INS
               or (days is not None and days >= TRACK_RECORD_DAYS))
    return {"allowed": allowed, "move_ins": row["move_ins"], "days_since_verified": days,
            "allowed_by_admin": row["booking_upi_allowed_at"] is not None}


def refund_escalated(conn: psycopg.Connection, operator_id: UUID) -> bool:
    """A UPI refund of this operator went 7 days unrecorded and support hasn't cleared it yet (migration 072)."""
    return conn.execute("SELECT 1 FROM upi_refund_escalations WHERE operator_id = %s AND cleared_at IS NULL LIMIT 1",
                        (operator_id,)).fetchone() is not None


# --- the answer ------------------------------------------------------------------------------------

ONLINE_BOOKING_WINDOW_DAYS = 30  # ADR 0034 D7: a booking amount is paid online only this close to the move-in


def move_in_too_far(conn: psycopg.Connection, move_in_date: date) -> bool:
    """A booking amount can't be paid online yet: the move-in is more than 30 days after today (IST). The gateway
    holds the owner's transfer until the move-in, and Cashfree can hold it 45 days at most (ADR 0034 D6, D7)."""
    today = clock.now(conn).astimezone(ZoneInfo("Asia/Kolkata")).date()
    return move_in_date > today + timedelta(days=ONLINE_BOOKING_WINDOW_DAYS)


def options(conn: psycopg.Connection, operator_id: UUID, property_id: UUID | None, purpose: Purpose,
            move_in_date: date | None = None) -> Options:
    """What a payer may use. For a booking amount, `move_in_date` (the booking's) applies the 30-day online window."""
    s = type_setting(conn, operator_id, purpose)
    upi_id, upi_missing = payee_upi_id(conn, operator_id, property_id)
    online_missing = online_reason(conn, operator_id, property_id, purpose)
    if online_missing is None and purpose == "booking_amount" and move_in_date and move_in_too_far(conn, move_in_date):
        online_missing = "online_move_in_far"

    online = Method(True, None) if s["online_enabled"] and online_missing is None else Method(
        False, "off_by_owner" if not s["online_enabled"] else online_missing)
    fallback = False
    if s["upi_enabled"] and upi_id:
        upi = Method(True, None)
    elif not s["upi_enabled"] and upi_id and s["online_enabled"] and not online.offered:
        upi, fallback = Method(True, None), True  # online was the choice but can't be used now
    else:
        upi = Method(False, "off_by_owner" if not s["upi_enabled"] else upi_missing)
    if purpose == "booking_amount" and upi.offered:
        # New owner: booking amounts go through the gateway only (whatever the switches say) until the track record.
        # A refund due that went 7 days unrecorded (escalated to support): the same, until support clears it.
        blocked = ("upi_refund_overdue" if refund_escalated(conn, operator_id)
                   else None if booking_upi_track_record(conn, operator_id)["allowed"] else "upi_new_owner")
        if blocked:
            upi, fallback = Method(False, blocked), False
            if not online.offered and online_missing is None:
                online = Method(True, None)
    return Options(upi=upi, online=online, upi_fallback=fallback, upi_id=upi_id if upi.offered else None)
