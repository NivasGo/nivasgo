"""Which ways to pay a payment offers (ADR 0034 §2), the owner's Payment settings and the bed hold time.

Order of the rules: the `payments.online` kill switch → (admin gateway rules: added with the gateway work) → the
owner's settings per payment type → what exists (an active UPI ID; an active gateway account). If the owner chose
online but online isn't available, the payment falls back to Pay by UPI when there is an active UPI ID.
"""
from dataclasses import dataclass
from typing import Literal
from uuid import UUID

import psycopg

from app import flags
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
    """The operator's live UPI IDs (waiting for the check or active): its own and each property's."""
    return conn.execute(
        """SELECT u.*, p.name AS property_name FROM operator_upi_ids u
           LEFT JOIN properties p ON p.id = u.property_id
           WHERE u.operator_id = %s AND u.status IN ('waiting_check', 'active')
           ORDER BY u.property_id NULLS FIRST, p.name""", (operator_id,)).fetchall()


def payee_upi_id(conn: psycopg.Connection, operator_id: UUID, property_id: UUID | None) -> tuple[dict | None, str]:
    """The UPI ID a payment for this property goes to, or None with the reason. A property's own UPI ID wins once
    it is active; until then (or without one) the operator's active UPI ID is used."""
    rows = upi_ids(conn, operator_id)
    pid = str(property_id) if property_id is not None else None
    own = next((r for r in rows if pid is not None and str(r["property_id"]) == pid), None)
    general = next((r for r in rows if r["property_id"] is None), None)
    for r in (own, general):
        if r and r["status"] == "active":
            return r, ""
    if any(r and r["status"] == "waiting_check" for r in (own, general)):
        return None, "upi_waiting_check"
    return None, "upi_not_set_up"


def _online_reason(conn: psycopg.Connection, operator_id: UUID) -> str | None:
    if not flags.enabled(conn, "payments.online"):
        return "online_paused"
    status = pay.online_status(conn, operator_id)
    if status["available"]:
        return None
    return {"not_configured": "online_not_configured", "account_pending": "online_account_pending"}.get(
        status["reason"], "online_no_account")


# --- the answer ------------------------------------------------------------------------------------

def options(conn: psycopg.Connection, operator_id: UUID, property_id: UUID | None, purpose: Purpose) -> Options:
    s = type_setting(conn, operator_id, purpose)
    upi_id, upi_missing = payee_upi_id(conn, operator_id, property_id)
    online_missing = _online_reason(conn, operator_id)

    online = Method(True, None) if s["online_enabled"] and online_missing is None else Method(
        False, "off_by_owner" if not s["online_enabled"] else online_missing)
    fallback = False
    if s["upi_enabled"] and upi_id:
        upi = Method(True, None)
    elif not s["upi_enabled"] and upi_id and s["online_enabled"] and not online.offered:
        upi, fallback = Method(True, None), True  # online was the choice but can't be used now
    else:
        upi = Method(False, "off_by_owner" if not s["upi_enabled"] else upi_missing)
    return Options(upi=upi, online=online, upi_fallback=fallback, upi_id=upi_id if upi.offered else None)
