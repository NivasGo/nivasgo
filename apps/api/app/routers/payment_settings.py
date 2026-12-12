"""Owner Payment settings (ADR 0034): which ways to pay each payment type offers, the UPI IDs payments go to, and how
long an accepted booking holds its bed. Owner only; operator-wide (X-Operator-Id when you work for more than one)."""
from datetime import datetime
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app import pay_options as po
from app import payments as pay
from app.auth import CurrentUser, active_operator, audit, require
from app.db import get_conn
from app.errors import ApiError

router = APIRouter(prefix="/payment-settings", tags=["payment settings"])

Purpose = Literal["booking_amount", "rent", "deposit"]
MethodReason = Literal["off_by_owner", "upi_not_set_up", "upi_waiting_check", "online_paused",
                       "online_not_configured", "online_account_pending", "online_no_account"]


class MethodOut(BaseModel):
    offered: bool = Field(description="Tenants see this way to pay for this payment type")
    reason: MethodReason | None = Field(description="Why it isn't offered; null when it is")


class TypeOut(BaseModel):
    purpose: Purpose
    upi_enabled: bool = Field(description="The owner's switch: Pay by UPI")
    online_enabled: bool = Field(description="The owner's switch: Online payment")
    chosen: bool = Field(description="False while the default applies (the screen asks for deposits)")
    upi: MethodOut
    online: MethodOut
    upi_fallback: bool = Field(description="UPI is offered only because online can't be used now")


class UpiIdOut(BaseModel):
    id: UUID
    property_id: UUID | None = Field(description="Null: used for all the operator's properties")
    property_name: str | None
    upi_id: str
    upi_name: str
    status: Literal["waiting_check", "active"]
    checked_at: datetime | None


class OnlineOut(BaseModel):
    available: bool
    provider: str | None
    reason: str | None


class PaymentSettings(BaseModel):
    types: list[TypeOut]
    upi_ids: list[UpiIdOut]
    online: OnlineOut = Field(description="The online payment account (set up by NivasGo finance)")
    booking_hold_hours: int = Field(description="How long an accepted booking holds its bed for the booking amount")
    hold_hours_chosen: bool = Field(description="False while the platform default applies")
    hold_hours_min: int
    hold_hours_max: int


def _settings(conn: psycopg.Connection, operator_id: UUID) -> dict:
    types = []
    for purpose in po.PURPOSES:
        s = po.type_setting(conn, operator_id, purpose)
        o = po.options(conn, operator_id, None, purpose)
        types.append(s | {"purpose": purpose, "upi_fallback": o.upi_fallback,
                          "upi": {"offered": o.upi.offered, "reason": o.upi.reason},
                          "online": {"offered": o.online.offered, "reason": o.online.reason}})
    chosen = conn.execute("SELECT booking_hold_hours FROM operators WHERE id = %s",
                          (operator_id,)).fetchone()["booking_hold_hours"]
    return {"types": types, "upi_ids": po.upi_ids(conn, operator_id), "online": pay.online_status(conn, operator_id),
            "booking_hold_hours": po.hold_hours(conn, operator_id), "hold_hours_chosen": chosen is not None,
            "hold_hours_min": po.HOLD_HOURS_MIN, "hold_hours_max": po.HOLD_HOURS_MAX}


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
