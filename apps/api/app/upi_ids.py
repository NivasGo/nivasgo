"""UPI IDs payments go to (ADR 0034): adding or changing one, NivasGo's check of the UPI name, who may see it.

- An owner adds a UPI ID (the operator's own, or one property's override) after "Confirm it's you". It waits for
  NivasGo's check; tenants keep paying the current, checked UPI ID meanwhile. The operator's owners are told.
- A finance/platform admin compares the UPI name with the owner's details (legal name, owner name, verified
  documents): Matches -> the new row is active and the old one replaced; Doesn't match -> check_failed with the
  reason, the old one stays. Owners are told either way.
- When the UPI ID a property's payments go to changes, tenants there with a booking amount or rent to pay are
  told to check the UPI ID in the app (notify(), en + te). No message carries the UPI ID.

The UPI ID and UPI name are personal data of the owner. They are shown only to the operator's owners, to the
admins who check them (audit-logged), and to a tenant with an accepted booking or a current stay at that property.
Never in public endpoints, logs, analytics, URLs, error messages, audit details or message text.
"""
import re
from uuid import UUID

import psycopg

from app import pay_options as po
from app import requests as rq
from app import resident_accounts, upi_payments
from app.config import settings
from app.errors import ApiError
from app.notifications import notify

# Same rule as the operator_upi_ids CHECK (066): lower case handle, a provider handle after the @.
UPI_ID_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{1,255}@[a-z][a-z0-9]{1,63}$")


def clean_upi_id(raw: str) -> str:
    """Trimmed and lower-cased (UPI IDs are case-insensitive). 422 upi_id_invalid, never echoing the value."""
    value = (raw or "").strip().lower()
    if not UPI_ID_RE.match(value):
        raise ApiError(422, "upi_id_invalid")
    return value


def clean_upi_name(raw: str) -> str:
    value = " ".join((raw or "").split())
    if not 2 <= len(value) <= 100:
        raise ApiError(422, "upi_name_invalid")
    return value


# --- which UPI ID each property's payments go to ----------------------------------------------------

def _effective(conn: psycopg.Connection, operator_id: UUID) -> dict[str, str | None]:
    """property id -> id of the UPI ID row its payments go to now (None: no active UPI ID)."""
    props = conn.execute("SELECT id FROM properties WHERE operator_id = %s", (operator_id,)).fetchall()
    out: dict[str, str | None] = {}
    for p in props:
        row, _ = po.payee_upi_id(conn, operator_id, p["id"])
        out[str(p["id"])] = str(row["id"]) if row else None
    return out


def _changed(before: dict[str, str | None], after: dict[str, str | None]) -> list[str]:
    """Properties whose payments went to a checked UPI ID and now go to another checked one (a first UPI ID is not
    a change; with none left, Pay by UPI simply isn't offered and the Pay screen says why)."""
    return [pid for pid, was in before.items() if was is not None and after.get(pid) not in (None, was)]


def _upi_offered(conn: psycopg.Connection, operator_id: UUID, property_id, purposes=po.PURPOSES) -> bool:
    """Pay by UPI is offered for at least one of these payment types here (the owner's switch or the fallback)."""
    return any(po.options(conn, operator_id, property_id, p).upi.offered for p in purposes)


def _expire_orders(conn: psycopg.Connection, upi_id_ids: list) -> None:
    upi_payments.expire_unpaid_orders_to(conn, upi_id_ids)


# --- owners -----------------------------------------------------------------------------------------

def _owners(conn: psycopg.Connection, operator_id: UUID) -> list[UUID]:
    return [r["user_id"] for r in conn.execute(
        """SELECT DISTINCT g.user_id FROM role_grants g JOIN users u ON u.id = g.user_id
           WHERE g.operator_id = %s AND g.role = 'owner' AND g.revoked_at IS NULL AND u.active""",
        (operator_id,)).fetchall()]


def _scope_name(conn: psycopg.Connection, row: dict) -> str:
    if row["property_id"] is not None:
        return conn.execute("SELECT name FROM properties WHERE id = %s", (row["property_id"],)).fetchone()["name"]
    return conn.execute("SELECT name FROM operators WHERE id = %s", (row["operator_id"],)).fetchone()["name"]


def _tell_owners(conn: psycopg.Connection, row: dict, event: str, extra: dict | None = None) -> None:
    variables = {"scope": _scope_name(conn, row)} | (extra or {})
    for uid in _owners(conn, row["operator_id"]):
        rq.send_to_user(conn, uid, event, variables, dedupe=f"{event}:{row['id']}:{uid}")


def add(conn: psycopg.Connection, operator_id: UUID, property_id: UUID | None, upi_id: str, upi_name: str,
        actor_id: UUID) -> dict:
    """A new UPI ID for the operator (property_id None) or one property, waiting for NivasGo's check. A UPI ID
    already waiting in that scope is replaced by this one. 409 upi_id_unchanged when it is the same UPI ID and
    name as the active or waiting one."""
    upi_id, upi_name = clean_upi_id(upi_id), clean_upi_name(upi_name)
    # One change at a time per operator: two adds at once would both miss the other's waiting row.
    conn.execute("SELECT 1 FROM operators WHERE id = %s FOR UPDATE", (operator_id,))
    scope_sql = "property_id = %s" if property_id is not None else "property_id IS NULL AND %s::uuid IS NULL"
    live = conn.execute(
        f"""SELECT id, status, upi_id, upi_name FROM operator_upi_ids
            WHERE operator_id = %s AND {scope_sql} AND status IN ('waiting_check', 'active') FOR UPDATE""",
        (operator_id, property_id)).fetchall()
    if any(r["upi_id"] == upi_id and r["upi_name"] == upi_name for r in live):
        raise ApiError(409, "upi_id_unchanged")
    for r in live:
        if r["status"] == "waiting_check":
            conn.execute("UPDATE operator_upi_ids SET status = 'replaced', replaced_at = now() WHERE id = %s",
                         (r["id"],))
    row = conn.execute(
        """INSERT INTO operator_upi_ids (operator_id, property_id, upi_id, upi_name, created_by)
           VALUES (%s, %s, %s, %s, %s) RETURNING *""",
        (operator_id, property_id, upi_id, upi_name, actor_id)).fetchone()
    _tell_owners(conn, row, "upi.added")
    return row


def end_override(conn: psycopg.Connection, operator_id: UUID, property_id: UUID) -> int:
    """The property goes back to the operator's UPI ID: its own active and waiting rows are replaced. Tenants
    there are told if the UPI ID they pay to changes. Returns how many rows ended (0: there was no override)."""
    conn.execute("SELECT 1 FROM operators WHERE id = %s FOR UPDATE", (operator_id,))
    before = _effective(conn, operator_id)
    ended = conn.execute(
        """UPDATE operator_upi_ids SET status = 'replaced', replaced_at = now()
           WHERE operator_id = %s AND property_id = %s AND status IN ('waiting_check', 'active') RETURNING *""",
        (operator_id, property_id)).fetchall()
    if ended:
        _tell_owners(conn, ended[0], "upi.removed")
        _expire_orders(conn, [r["id"] for r in ended])
    _tell_tenants(conn, operator_id, _changed(before, _effective(conn, operator_id)), tag=f"end:{property_id}")
    return len(ended)


# --- NivasGo's check ----------------------------------------------------------------------------------

def _waiting(conn: psycopg.Connection, row_id: UUID, admin_id: UUID) -> dict:
    row = conn.execute("SELECT * FROM operator_upi_ids WHERE id = %s FOR UPDATE", (row_id,)).fetchone()
    if row is None:
        raise ApiError(404, "upi_check_not_found")
    if row["status"] != "waiting_check":
        raise ApiError(409, "upi_check_wrong_state")
    if str(row["created_by"]) == str(admin_id):
        raise ApiError(403, "upi_check_own")
    return row


def mark_matches(conn: psycopg.Connection, row_id: UUID, admin_id: UUID) -> dict:
    """The UPI name matches the owner's details: this UPI ID becomes active, the old one in its scope replaced."""
    row = _waiting(conn, row_id, admin_id)
    before = _effective(conn, row["operator_id"])
    scope_sql = "property_id = %s" if row["property_id"] is not None else "property_id IS NULL AND %s::uuid IS NULL"
    replaced = conn.execute(
        f"""UPDATE operator_upi_ids SET status = 'replaced', replaced_at = now()
            WHERE operator_id = %s AND {scope_sql} AND status = 'active' RETURNING id""",
        (row["operator_id"], row["property_id"])).fetchall()
    _expire_orders(conn, [r["id"] for r in replaced])
    row = conn.execute(
        """UPDATE operator_upi_ids SET status = 'active', checked_by = %s, checked_at = now()
           WHERE id = %s RETURNING *""", (admin_id, row_id)).fetchone()
    _tell_owners(conn, row, "upi.checked")
    _tell_tenants(conn, row["operator_id"], _changed(before, _effective(conn, row["operator_id"])),
                  tag=str(row["id"]))
    return row


def mark_not_matching(conn: psycopg.Connection, row_id: UUID, admin_id: UUID, reason: str) -> dict:
    """The UPI name doesn't match: check_failed with the reason (told to the owners); the old UPI ID stays."""
    _waiting(conn, row_id, admin_id)
    row = conn.execute(
        """UPDATE operator_upi_ids SET status = 'check_failed', checked_by = %s, checked_at = now(), check_note = %s
           WHERE id = %s RETURNING *""", (admin_id, reason.strip(), row_id)).fetchone()
    _tell_owners(conn, row, "upi.check_failed", {"reason": row["check_note"]})
    return row


# --- tenants ------------------------------------------------------------------------------------------

def _tell_tenants(conn: psycopg.Connection, operator_id: UUID, property_ids: list[str], *, tag: str) -> None:
    """Tell tenants at these properties who have something to pay by UPI: an accepted booking (booking amount)
    or a current stay with pending rent, each only while Pay by UPI is offered for that payment type."""
    told: set[str] = set()
    for pid in property_ids:
        prop = conn.execute("SELECT name FROM properties WHERE id = %s", (pid,)).fetchone()["name"]
        # As the Pay screen decides it (the owner's switch, or UPI as the fallback when online can't be used).
        booking_upi = _upi_offered(conn, operator_id, pid, ("booking_amount", "deposit"))
        rent_upi = _upi_offered(conn, operator_id, pid, ("rent",))
        if booking_upi:
            for b in conn.execute(
                    """SELECT b.id, b.ref, b.tenant_user_id, u.phone
                       FROM bookings b JOIN users u ON u.id = b.tenant_user_id
                       WHERE b.property_id = %s AND b.status = 'accepted'""", (pid,)).fetchall():
                told.add(b["phone"])
                rq.send_to_user(conn, b["tenant_user_id"], "upi.changed",
                                {"property": prop, "link": rq.request_link(b["ref"])},
                                dedupe=f"upi-changed:{tag}:{b['id']}")
        if rent_upi:
            for r in conn.execute(
                    """SELECT res.id, res.phone, res.language FROM stays s JOIN residents res ON res.id = s.resident_id
                       JOIN beds b ON b.id = s.bed_id JOIN rooms rm ON rm.id = b.room_id
                       JOIN stay_balances sb ON sb.stay_id = s.id
                       WHERE rm.property_id = %s AND s.move_out_date IS NULL AND res.anonymized_at IS NULL
                         AND sb.rent_outstanding_paise > 0""", (pid,)).fetchall():
                if r["phone"] in told:
                    continue
                told.add(r["phone"])
                notify(conn, event_key="upi.changed", channels=["sms_dlt", "whatsapp"], language=r["language"],
                       variables={"property": prop, "link": settings.web_base_url}, to_phone=r["phone"],
                       dedupe_key=f"upi-changed:{tag}:{pid}:{r['phone']}")
                resident_accounts.email_resident(conn, r["id"], "upi.changed",
                                                 {"property": prop, "link": settings.web_base_url},
                                                 dedupe=f"upi-changed:{tag}:{pid}:{r['phone']}:email")


def payees_for_tenant(conn: psycopg.Connection, user_id: UUID) -> list[dict]:
    """What this person may pay by UPI to: one item per accepted or confirmed booking of theirs and per current
    stay as a resident (ADR 0036 §8), with the property's active UPI ID, or the reason there is none.
    Anyone else (no booking accepted, moved out, another tenant) gets nothing for that property."""
    places = conn.execute(
        """SELECT p.id AS property_id, p.operator_id, p.name AS property_name, b.ref AS booking_ref,
                  NULL::text AS stay_ref
           FROM bookings b JOIN properties p ON p.id = b.property_id
           WHERE b.tenant_user_id = %(u)s AND b.status IN ('accepted', 'confirmed')
           UNION ALL
           SELECT p.id, p.operator_id, p.name, NULL, s.ref
           FROM stays s JOIN residents res ON res.id = s.resident_id JOIN beds bd ON bd.id = s.bed_id
           JOIN rooms rm ON rm.id = bd.room_id JOIN properties p ON p.id = rm.property_id
           WHERE """ + resident_accounts.mine(param="%(u)s") + """ AND res.anonymized_at IS NULL
             AND s.move_out_date IS NULL
           ORDER BY 3""", {"u": user_id}).fetchall()
    out = []
    for pl in places:
        row, reason = po.payee_upi_id(conn, pl["operator_id"], pl["property_id"])
        if row and not _upi_offered(conn, pl["operator_id"], pl["property_id"]):
            row, reason = None, "upi_not_offered"  # online only here: the owner's UPI ID isn't needed, so not shown
        out.append({"property_name": pl["property_name"], "booking_ref": pl["booking_ref"],
                    "stay_ref": pl["stay_ref"], "upi_id": row["upi_id"] if row else None,
                    "upi_name": row["upi_name"] if row else None, "reason": reason or None})
    return out
