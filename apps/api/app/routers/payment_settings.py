"""Owner Payment settings (ADR 0034): which ways to pay each payment type offers, the UPI IDs payments go to, and how
long an accepted booking holds its bed. Owner only; operator-wide (X-Operator-Id when you work for more than one).

Also here: NivasGo's check of a new UPI ID's name (admin, finance) and the UPI IDs a tenant may pay to (app/upi_ids.py).
The UPI ID and UPI name are personal data: never in a URL, a log line, an error or an audit detail."""
from datetime import datetime
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field, field_validator

from app import pay_options as po
from app import payment_account_changes as pac
from app import payments as pay
from app import rent, upi_ids
from app.auth import CurrentUser, active_operator, audit, load_property, require, require_authenticated
from app.config import settings
from app.db import get_conn
from app.errors import ApiError
from app.integrations import payments as gw
from app.pagination import Page, PageParams, decode_cursor, make_page, page_params
from app.routers.upi_payments import TrackRecord
from app.security import ratelimit, reauth

FEE_EXAMPLE_PAISE = 200_000  # ₹2,000
router = APIRouter(prefix="/payment-settings", tags=["payment settings"])
admin_router = APIRouter(prefix="/admin/upi-id-checks", tags=["admin"])
me_router = APIRouter(prefix="/me", tags=["payment settings"])

Purpose = Literal["booking_amount", "rent", "deposit"]
MethodReason = Literal["off_by_owner", "upi_not_set_up", "upi_waiting_check", "upi_new_owner", "upi_refund_overdue",
                       "online_paused", "online_stopped",
                       "online_not_configured", "online_account_pending", "online_no_account"]


class MethodOut(BaseModel):
    offered: bool = Field(description="Tenants see this way to pay for this payment type")
    reason: MethodReason | None = Field(description="Why it isn't offered; null when it is")


class OnlineStop(BaseModel):
    city_name: str | None = Field(description="The city where NivasGo stopped it; null = all your places")
    city_name_te: str | None
    reason_code: Literal["owner_asked", "gateway_kyc_pending", "fraud_review", "support_follow_up"] | None = Field(
        description="NivasGo's preset reason; the app shows it in the owner's language")
    reason: str | None = Field(description="NivasGo's own note, as written")


class TypeOut(BaseModel):
    purpose: Purpose
    upi_enabled: bool = Field(description="The owner's switch: Pay by UPI")
    online_enabled: bool = Field(description="The owner's switch: Online payment")
    chosen: bool = Field(description="False while the default applies (the screen asks for deposits)")
    upi: MethodOut
    online: MethodOut
    upi_fallback: bool = Field(description="UPI is offered only because online can't be used now")
    online_stops: list[OnlineStop] = Field(
        description="Where NivasGo's online payment controls stop online payment for this type, with the reason")
    online_paused: bool = Field(description="NivasGo stops online payment for this type at all your places: the "
                                            "switch shows Paused by NivasGo and can't be changed")


class UpiIdOut(BaseModel):
    id: UUID
    property_id: UUID | None = Field(description="Null: used for all the operator's properties")
    property_name: str | None
    upi_id: str
    upi_name: str
    status: Literal["waiting_check", "active", "check_failed"] = Field(
        description="waiting_check: tenants keep paying the active one until NivasGo checks the name; check_failed: "
                    "the latest change was refused (see check_note) and nothing newer was added")
    checked_at: datetime | None
    check_note: str | None = Field(description="Why NivasGo didn't accept it (check_failed only)")
    created_at: datetime


class OnlineOut(BaseModel):
    available: bool
    provider: str | None
    reason: str | None


class FeeExample(BaseModel):
    amount_paise: int = Field(description="An example payment (₹2,000)")
    fee_paise: int = Field(description="About what the gateway charges on it (fee + transfer fee + GST, from the "
                                       "configured rates); the fee actually deducted is the one the gateway reports")


class OnlineChange(BaseModel):
    id: UUID
    bank_last4: str | None = Field(description="Last 4 digits of the new bank account")
    requested_at: datetime


class RentDay(BaseModel):
    mode: Literal["move_in_day", "fixed"] = Field(description="move_in_day: each resident's move-in day of the month "
                                                            "(default); fixed: one date for everyone")
    fixed_day: int | None = Field(description="1–28 when mode is fixed, else null")


class PaymentSettings(BaseModel):
    types: list[TypeOut]
    upi_ids: list[UpiIdOut]
    online: OnlineOut = Field(description="The online payment account (set up by NivasGo finance)")
    booking_hold_hours: int = Field(description="How long an accepted booking holds its bed for the booking amount")
    hold_hours_chosen: bool = Field(description="False while the platform default applies")
    hold_hours_min: int
    hold_hours_max: int
    booking_upi: TrackRecord = Field(description="Booking amounts by UPI need a track record (3 move-ins or 60 days "
                                                 "since NivasGo first checked a UPI ID); until then online only")
    online_fee: FeeExample = Field(description="You pay the online payment fee, never the tenant: shown before you "
                                               "switch Online payment on (ADR 0034 §3)")
    online_change: OnlineChange | None = Field(
        description="NivasGo asked to change your payout account: it changes when you confirm it with a code to your "
                    "mobile (or a second NivasGo admin approves); your current account stays until then")
    support_phone: str | None = Field(description="NivasGo support's phone for Call NivasGo support; null = not set")
    rent_day: RentDay = Field(description="When rent falls due (docs/adr/0035); a change applies to residents who "
                                          "move in after it, never to existing residents")


def _settings(conn: psycopg.Connection, operator_id: UUID) -> dict:
    types = []
    for purpose in po.PURPOSES:
        s = po.type_setting(conn, operator_id, purpose)
        o = po.options(conn, operator_id, None, purpose)
        stops = [{"city_name": c["city_name"] if c["rule"]["city_slug"] else None,
                  "city_name_te": c["city_name_te"] if c["rule"]["city_slug"] else None,
                  "reason_code": c["rule"]["reason_code"], "reason": c["rule"]["reason"]}
                 for c in po.rules_for_city_stops(conn, operator_id, purpose)]
        paused = all(c["rule"] is not None and not c["rule"]["online_allowed"]
                     for c in po.rules_by_city(conn, operator_id, purpose))
        types.append(s | {"purpose": purpose, "upi_fallback": o.upi_fallback, "online_stops": stops,
                          "online_paused": paused,
                          "upi": {"offered": o.upi.offered, "reason": o.upi.reason},
                          "online": {"offered": o.online.offered, "reason": o.online.reason}})
    chosen = conn.execute("SELECT booking_hold_hours FROM operators WHERE id = %s",
                          (operator_id,)).fetchone()["booking_hold_hours"]
    return {"types": types, "upi_ids": po.upi_ids(conn, operator_id), "online": pay.online_status(conn, operator_id),
            "booking_hold_hours": po.hold_hours(conn, operator_id), "hold_hours_chosen": chosen is not None,
            "hold_hours_min": po.HOLD_HOURS_MIN, "hold_hours_max": po.HOLD_HOURS_MAX,
            "booking_upi": po.booking_upi_track_record(conn, operator_id),
            "online_fee": {"amount_paise": FEE_EXAMPLE_PAISE, "fee_paise": gw.expected_fee(FEE_EXAMPLE_PAISE)},
            "online_change": pac.waiting(conn, operator_id), "support_phone": settings.support_phone.strip() or None,
            "rent_day": rent.describe(conn, operator_id)}


@router.get("", response_model=PaymentSettings)
def get_payment_settings(user: CurrentUser = Depends(require("payment_settings.manage")),
                         conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Ways to pay per payment type (the owner's switches and what tenants actually see, with the reason when a
    way isn't offered), the UPI IDs, the online payment account and the bed hold time."""
    return _settings(conn, active_operator(user))


class TypeIn(BaseModel):
    purpose: Purpose
    upi_enabled: bool
    online_enabled: bool


@router.put("/types", response_model=PaymentSettings)
def set_payment_type(body: TypeIn, user: CurrentUser = Depends(require("payment_settings.manage")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Turn Pay by UPI and Online payment on or off for one payment type. At least one stays on
    (422 payment_method_required)."""
    op, purpose = active_operator(user), body.purpose
    if not (body.upi_enabled or body.online_enabled):
        raise ApiError(422, "payment_method_required")
    before = po.type_setting(conn, op, purpose)
    po.save_type_setting(conn, op, purpose, upi_enabled=body.upi_enabled, online_enabled=body.online_enabled,
                         actor_id=user.id)
    audit(conn, user.id, "payment_settings.type", "operator", str(op),
          {"purpose": purpose, "upi": body.upi_enabled, "online": body.online_enabled,
           "was_upi": before["upi_enabled"], "was_online": before["online_enabled"]})
    return _settings(conn, op)


class HoldHoursIn(BaseModel):
    hours: int = Field(ge=po.HOLD_HOURS_MIN, le=po.HOLD_HOURS_MAX,
                       description="How long an accepted booking holds its bed for the booking amount (12–48)")


@router.put("/hold-hours", response_model=PaymentSettings)
def set_booking_hold_hours(body: HoldHoursIn, user: CurrentUser = Depends(require("payment_settings.manage")),
                           conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Bookings accepted from now on hold their bed this long; holds already running keep their end time."""
    op = active_operator(user)
    was = po.hold_hours(conn, op)
    conn.execute("UPDATE operators SET booking_hold_hours = %s WHERE id = %s", (body.hours, op))
    audit(conn, user.id, "payment_settings.hold_hours", "operator", str(op), {"hours": body.hours, "was": was})
    return _settings(conn, op)


class RentDayIn(BaseModel):
    mode: Literal["move_in_day", "fixed"]
    fixed_day: int | None = Field(None, ge=1, le=28, description="Required (1–28) when mode is fixed")


@router.put("/rent-day", response_model=PaymentSettings)
def set_rent_day(body: RentDayIn, user: CurrentUser = Depends(require("payment_settings.manage")),
                 conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """When rent falls due: each resident's move-in day of the month, or one fixed date (1–28). Applies to residents
    who move in from now on; each existing resident keeps their rent day (422 rent_fixed_day_required)."""
    if body.mode == "fixed" and body.fixed_day is None:
        raise ApiError(422, "rent_fixed_day_required")
    op = active_operator(user)
    was = rent.describe(conn, op)
    rent.set_rule(conn, op, body.mode, body.fixed_day)
    audit(conn, user.id, "payment_settings.rent_day", "operator", str(op),
          {"mode": body.mode, "fixed_day": body.fixed_day if body.mode == "fixed" else None,
           "was_mode": was["mode"], "was_fixed_day": was["fixed_day"]})
    return _settings(conn, op)


# --- adding or changing a UPI ID (owner, after "Confirm it's you") ------------------------------------------

class UpiIdIn(BaseModel):
    property_id: UUID | None = Field(None, description="Null: the UPI ID for all your properties; else this "
                                                       "property's own (it wins over the general one)")
    upi_id: str = Field(max_length=320, description="Checked by the API (422 upi_id_invalid); stored in lower case")
    upi_name: str = Field(max_length=200, description="The name the UPI app shows for this UPI ID (2–100 letters); "
                                                      "NivasGo checks it against your details before tenants pay")


@router.post("/upi-ids", status_code=201, response_model=PaymentSettings)
def add_upi_id(body: UpiIdIn, user: CurrentUser = Depends(require("payment_settings.manage")),
               conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Add or change a UPI ID. Needs a recent "Confirm it's you" (403 reauth_required). It waits for NivasGo's check
    of the UPI name; tenants keep paying the current checked UPI ID until then. Your owners are told."""
    op = active_operator(user)
    if body.property_id is not None and str(load_property(conn, user, body.property_id)["operator_id"]) != str(op):
        raise ApiError(404, "property_not_found")
    reauth.require_recent(conn, user)
    row = upi_ids.add(conn, op, body.property_id, body.upi_id, body.upi_name, user.id)
    audit(conn, user.id, "upi_id.add", "operator", str(op),
          {"upi_id_row": str(row["id"]), "property_id": str(body.property_id) if body.property_id else None})
    return _settings(conn, op)


class OverrideIn(BaseModel):
    property_id: UUID


@router.post("/upi-ids/end-override", response_model=PaymentSettings)
def end_property_upi_id(body: OverrideIn, user: CurrentUser = Depends(require("payment_settings.manage")),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """This property goes back to your general UPI ID (its own active and waiting UPI IDs end). Needs a recent
    "Confirm it's you". 404 upi_id_not_found when the property has none of its own."""
    op = active_operator(user)
    if str(load_property(conn, user, body.property_id)["operator_id"]) != str(op):
        raise ApiError(404, "property_not_found")
    reauth.require_recent(conn, user)
    if upi_ids.end_override(conn, op, body.property_id) == 0:
        raise ApiError(404, "upi_id_not_found")
    audit(conn, user.id, "upi_id.end_override", "property", str(body.property_id))
    return _settings(conn, op)


@router.post("/online-account-changes/{account_change_id}/confirm", response_model=PaymentSettings)
def confirm_online_account_change(account_change_id: UUID,
                                  user: CurrentUser = Depends(require("payment_settings.manage")),
                                  conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Confirm the payout account change NivasGo asked for: it applies now. Needs a recent "Confirm it's you" with a
    code to your mobile (403 reauth_code_required; a password does not count here). While SMS codes are off, use
    the emailed link instead (email-link, confirm-by-email). Another business's change: 404."""
    op = active_operator(user)
    reauth.require_recent(conn, user, by_code=True)
    pac.confirm_by_owner(conn, account_change_id, op, user.id)
    audit(conn, user.id, "payment_account.change_applied", "operator", str(op),
          {"change_id": str(account_change_id), "how": "owner_code"})
    return _settings(conn, op)


class ConfirmLinkSent(BaseModel):
    expires_at: datetime = Field(description="The emailed link works until then (30 minutes, once)")


class ConfirmLinkIn(BaseModel):
    token: str = Field(min_length=20, max_length=100, description="From the link emailed to you")


LINK_USES_PER_USER = (10, 15 * 60)


@router.post("/online-account-changes/{account_change_id}/email-link", status_code=202, response_model=ConfirmLinkSent)
def email_online_account_change_link(account_change_id: UUID,
                                     user: CurrentUser = Depends(require("payment_settings.manage")),
                                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Email me a confirm link: to this account's own verified email (never one from the request; 403
    email_not_verified without one). 30 minutes, once, only for you, this business and this change. Rate limited.
    Another business's change: 404."""
    op = active_operator(user)
    expires_at = pac.send_link(conn, account_change_id, op, user.id)
    audit(conn, user.id, "payment_account.confirm_link_sent", "operator", str(op),
          {"change_id": str(account_change_id)})
    return ConfirmLinkSent(expires_at=expires_at)


@router.post("/online-account-changes/confirm-by-email", response_model=PaymentSettings)
def confirm_online_account_change_by_email(body: ConfirmLinkIn,
                                           user: CurrentUser = Depends(require("payment_settings.manage")),
                                           conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Confirm the payout account change with the link emailed to you: needs BOTH your signed-in session and the
    link. Another business's or an unknown link: 404 link_invalid; sent to another account: 403 link_other_account;
    used or expired: 410 link_invalid; within 24 hours of a password change (an inbox alone can reset it): 403
    password_changed_recently. Refusals are audited too."""
    op = active_operator(user)
    try:
        ratelimit.hit(conn, "payout_link_use", str(user.id), LINK_USES_PER_USER)
        change, _ = pac.use_link(conn, body.token, op, user.id)
    except ApiError as e:
        if e.status in (403, 404, 410):
            audit(conn, user.id, "payment_account.confirm_link_refused", "operator", str(op), {"code": e.code})
            conn.commit()  # keep the attempt and the audit row
        raise
    audit(conn, user.id, "payment_account.change_applied", "operator", str(op),
          {"change_id": str(change["id"]), "how": "owner_email"})
    return _settings(conn, op)


# --- NivasGo's check of the UPI name (finance, platform admin) ---------------------------------------------

class CheckDocument(BaseModel):
    doc_type: str
    property_name: str
    upload_id: UUID | None = Field(description="Open with GET /v1/files/{upload_id} (logged, link valid 5 min)")


class UpiIdCheck(BaseModel):
    id: UUID
    operator_name: str
    legal_name: str | None = Field(description="The operator's legal name (invoices)")
    owner_names: list[str] = Field(description="Names on the operator's owner accounts")
    property_name: str | None = Field(description="Null: the UPI ID for all the operator's properties")
    upi_id: str
    upi_name: str
    current_upi_name: str | None = Field(description="The checked UPI name it would replace, if any")
    documents: list[CheckDocument] = Field(description="Verified documents of the operator's properties")
    created_at: datetime


class UpiIdCheckPage(Page[UpiIdCheck]):
    pass


def _check_row(conn: psycopg.Connection, r: dict) -> dict:
    owners = conn.execute(
        """SELECT DISTINCT u.name FROM role_grants g JOIN users u ON u.id = g.user_id
           WHERE g.operator_id = %s AND g.role = 'owner' AND g.revoked_at IS NULL AND u.name IS NOT NULL
           ORDER BY u.name""", (r["operator_id"],)).fetchall()
    current = conn.execute(
        """SELECT upi_name FROM operator_upi_ids WHERE operator_id = %s AND status = 'active'
             AND property_id IS NOT DISTINCT FROM %s""", (r["operator_id"], r["property_id"])).fetchone()
    docs = conn.execute(
        """SELECT d.doc_type::text AS doc_type, p.name AS property_name, d.upload_id
           FROM compliance_documents d JOIN properties p ON p.id = d.property_id
           WHERE p.operator_id = %s AND d.verified_at IS NOT NULL ORDER BY p.name, d.doc_type""",
        (r["operator_id"],)).fetchall()
    return r | {"owner_names": [o["name"] for o in owners], "documents": docs,
                "current_upi_name": current["upi_name"] if current else None}


_CHECK_SQL = """SELECT u.*, o.name AS operator_name, o.legal_name, p.name AS property_name
                FROM operator_upi_ids u JOIN operators o ON o.id = u.operator_id
                LEFT JOIN properties p ON p.id = u.property_id"""


@admin_router.get("", response_model=UpiIdCheckPage)
def upi_id_check_queue(page: PageParams = Depends(page_params), user: CurrentUser = Depends(require("upi_ids.check")),
                       conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """UPI IDs waiting for the check (oldest first), with the owner's details to compare the UPI name against.
    Each read is audit-logged (owners' personal data)."""
    after = decode_cursor(page.cursor, scope="upi_checks")
    rows = conn.execute(
        _CHECK_SQL + """ WHERE u.status = 'waiting_check'
              AND (%(a)s::timestamptz IS NULL OR (u.created_at, u.id) > (%(a)s, %(i)s::uuid))
            ORDER BY u.created_at, u.id LIMIT %(n)s""",
        {"a": after[0] if after else None, "i": after[1] if after else None, "n": page.limit + 1}).fetchall()
    result = make_page(rows, page.limit, scope="upi_checks", key=lambda r: [r["created_at"].isoformat(), str(r["id"])])
    result["items"] = [_check_row(conn, r) for r in result["items"]]
    audit(conn, user.id, "upi_id.check_queue_read", "operator_upi_ids", None,
          {"rows": [str(r["id"]) for r in result["items"]]})
    return result


class CheckReasonIn(BaseModel):
    reason: str = Field(min_length=5, max_length=300, description="Told to the owner, e.g. the name on the UPI "
                                                                  "ID is not the owner's or the business's")

    @field_validator("reason")
    @classmethod
    def _trimmed(cls, v: str) -> str:
        v = v.strip()
        if len(v) < 5:
            raise ValueError("at least 5 characters")
        return v


class UpiIdChecked(BaseModel):
    id: UUID
    status: Literal["active", "check_failed"]
    checked_at: datetime


@admin_router.post("/{upi_id_row}/matches", response_model=UpiIdChecked)
def upi_id_matches(upi_id_row: UUID, user: CurrentUser = Depends(require("upi_ids.check")),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The UPI name matches the owner's details: tenants pay to this UPI ID from now on (the old one ends). The
    owners are told, and tenants with a booking amount or rent to pay at the affected properties too."""
    row = upi_ids.mark_matches(conn, upi_id_row, user.id)
    audit(conn, user.id, "upi_id.check_matches", "operator_upi_ids", str(upi_id_row),
          {"operator_id": str(row["operator_id"])})
    return row


@admin_router.post("/{upi_id_row}/does-not-match", response_model=UpiIdChecked)
def upi_id_does_not_match(upi_id_row: UUID, body: CheckReasonIn, user: CurrentUser = Depends(require("upi_ids.check")),
                          conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The UPI name doesn't match: the owner is told why; payments keep going to the current UPI ID."""
    row = upi_ids.mark_not_matching(conn, upi_id_row, user.id, body.reason)
    audit(conn, user.id, "upi_id.check_does_not_match", "operator_upi_ids", str(upi_id_row),
          {"operator_id": str(row["operator_id"]), "reason": body.reason.strip()})
    return row


# --- the UPI IDs a tenant may pay to -------------------------------------------------------------------------

class UpiPayee(BaseModel):
    property_name: str
    booking_ref: str | None = Field(description="BK- reference, for an accepted or confirmed booking")
    stay_ref: str | None = Field(description="Reference of a current stay as a resident")
    upi_id: str | None = Field(description="The checked UPI ID to pay to; null when there is none (see reason)")
    upi_name: str | None = Field(description="Show as: This should show as <upi_name>")
    reason: Literal["upi_waiting_check", "upi_not_set_up", "upi_not_offered"] | None


class UpiPayees(BaseModel):
    items: list[UpiPayee]


@me_router.get("/upi-payees", response_model=UpiPayees)
def my_upi_payees(user: CurrentUser = Depends(require_authenticated),
                  conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Where you pay by UPI: one item per booking of yours that was accepted (or confirmed) and per current stay at a
    property as its resident. Only then do you see the owner's UPI ID and UPI name; never for any other property."""
    return {"items": upi_ids.payees_for_tenant(conn, user.id)}
