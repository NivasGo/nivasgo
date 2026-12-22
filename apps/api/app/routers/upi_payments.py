"""Pay by UPI (ADR 0034 §1, app/upi_payments.py): the tenant's Pay by UPI and "I've paid"; the owner's or a warden's
Received / Not received; the admin's early allowance of booking amounts by UPI for a new owner.

The UPI ID and name are returned only to the payer, in their own order. References (PY-) are shown, never used to
open or pay anything: every call names the order by its id, and only its payer or its operator's owner/warden gets it.
"""
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field, field_validator, model_validator

from app import pay_options as po
from app import payments as pay
from app import requests as rq
from app import resident_accounts
from app import upi_payments as upi
from app.auth import CurrentUser, active_operator, audit, load_property, require, require_authenticated
from app.db import get_conn
from app.errors import ApiError
from app.pagination import Page, PageParams, decode_cursor, make_page, page_params
from app.security import ratelimit

router = APIRouter(tags=["pay by upi"])

Purpose = Literal["booking_amount", "rent", "deposit"]
RefundReasonCode = Literal["booking_cancelled", "no_bed_held"]
NotReceivedCode = Literal["not_in_account", "amount_less", "note_missing"]
Status = Literal["created", "pending", "paid", "failed", "expired", "refunded"]


class UpiPayment(BaseModel):
    """The payer's own Pay by UPI order: what their UPI app needs (link, or a QR code of it) and where it stands."""
    id: UUID = Field(description="Names this order in I've paid; never shown")
    ref: str = Field(description="PY- reference: shown, and sent as the UPI note; opens nothing")
    purpose: Purpose
    status: Status = Field(description="created → pending (you said paid) → paid (the owner confirmed) | failed "
                                       "(not received, see not_received_reason) | expired | refunded")
    amount_paise: int
    property: str
    payee_name: str = Field(description="Who receives the money: the owner's legal name, else its name")
    upi_id: str
    upi_name: str = Field(description="Show as: This should show as <upi_name>")
    upi_link: str = Field(description="upi://pay link (also the QR code's content)")
    expires_at: datetime
    tenant_says_paid_at: datetime | None
    not_received_reason: str | None = Field(description="The owner's own words, shown as typed (None with a code)")
    not_received_reason_code: NotReceivedCode | None = Field(
        description="A ready reason: show uo.nr.<code> in the reader's language with this payment's amount and ref")
    late: bool = Field(description="A booking amount the owner received after the bed hold ended: the owner accepts "
                                   "the booking again (bed still available) or refunds it")
    late_because: Literal["hold_ended", "cancelled"] | None = Field(
        default=None, description="Why a late payment holds no booking: the hold ended (accept again or refund), or "
                                  "the booking was cancelled (the owner sends it back and records the refund)")
    refund_ref: str | None = Field(description="RF- reference when refunded")
    refund_reason: str | None = Field(description="Why it was refunded (owner's words; with a code, its English text)")
    refund_reason_code: RefundReasonCode | None = Field(
        default=None, description="A ready refund reason: show uo.refund.why.<code> in the reader's language")
    refund_escalated: bool = Field(
        default=False, description="A refund due went 7 days unrecorded: NivasGo support is following it up")
    tenant_upi_ref: str | None = Field(description="The UPI reference you gave with I've paid")
    booking_ref: str | None = Field(description="BK- of the booking a booking amount is for")
    stay_ref: str | None = Field(description="The stay rent or a deposit is for (pass it back as stay_ref to pay "
                                             "again when you live at more than one property)")
    receipt_number: str | None = Field(description="Receipt number once rent or a deposit was received")


# --- the payer ---------------------------------------------------------------------------------------

MethodReason = Literal["off_by_owner", "upi_not_set_up", "upi_waiting_check", "upi_new_owner", "upi_refund_overdue",
                       "online_paused", "online_stopped", "online_move_in_far",
                       "online_not_configured", "online_account_pending", "online_no_account"]


class MethodOut(BaseModel):
    offered: bool
    reason: MethodReason | None = Field(description="Why it isn't offered; null when offered")


class PayOptions(BaseModel):
    """Which ways to pay this payment offers now, and why one is left out (ADR 0034 §2). No UPI ID here: it comes
    with the Pay by UPI order."""
    purpose: Purpose
    upi: MethodOut
    online: MethodOut


def _my_stay(conn: psycopg.Connection, user: CurrentUser, stay_ref: str | None) -> dict:
    """The caller's current stay as a resident (their account's mobile), or 404 stay_not_found."""
    stays = conn.execute(
        """SELECT s.id, s.ref, rm.property_id, p.operator_id
           FROM stays s JOIN residents res ON res.id = s.resident_id JOIN beds b ON b.id = s.bed_id
           JOIN rooms rm ON rm.id = b.room_id JOIN properties p ON p.id = rm.property_id
           WHERE """ + resident_accounts.mine() + """ AND res.anonymized_at IS NULL AND s.move_out_date IS NULL
             AND (%s::text IS NULL OR s.ref = %s)""", (user.id, stay_ref, stay_ref)).fetchall()
    if not stays:
        raise ApiError(404, "stay_not_found")
    if len(stays) > 1:
        raise ApiError(422, "validation_failed", "stay_ref: you live at more than one property; say which")
    return stays[0]


@router.get("/me/pay-options", response_model=PayOptions)
def pay_options(purpose: Purpose, booking_id: UUID | None = None, stay_ref: str | None = None,
                user: CurrentUser = Depends(require_authenticated),
                conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Ways to pay your booking amount (booking_id; your own accepted booking) or your rent or deposit (your current
    stay; stay_ref only when you live at more than one property). A booking amount is offered online only within 30
    days of the move-in (reason online_move_in_far)."""
    move_in_date = None
    if purpose == "booking_amount":
        if booking_id is None:
            raise ApiError(422, "validation_failed", "booking_id: required for a booking amount")
        b = rq.booking_for_tenant(conn, user.id, booking_id)
        if b["status"] != "accepted":
            raise ApiError(409, "booking_not_payable")
        operator_id = conn.execute("SELECT operator_id FROM properties WHERE id = %s",
                                   (b["property_id"],)).fetchone()["operator_id"]
        property_id, move_in_date = b["property_id"], b["move_in_date"]
    else:
        s = _my_stay(conn, user, stay_ref)
        operator_id, property_id = s["operator_id"], s["property_id"]
        if purpose == "deposit" and not conn.execute(
                """SELECT 1 FROM payment_links WHERE stay_id = %s AND purpose = 'deposit' AND status = 'active'
                     AND expires_at > now()""", (s["id"],)).fetchone():
            raise ApiError(404, "deposit_not_requested")
    o = po.options(conn, operator_id, property_id, purpose, move_in_date if purpose == "booking_amount" else None)
    return {"purpose": purpose, "upi": {"offered": o.upi.offered, "reason": o.upi.reason},
            "online": {"offered": o.online.offered, "reason": o.online.reason}}

@router.post("/bookings/{booking_id}/pay-by-upi", response_model=UpiPayment)
def pay_booking_amount_by_upi(booking_id: UUID, user: CurrentUser = Depends(require_authenticated),
                              conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Pay the booking amount by UPI to the owner, while the booking is accepted and its bed is held. Tapping it
    again returns the same order (PY-). 409 upi_not_offered (detail: why) when the owner takes it online only, or
    is new on NivasGo (booking amounts go through the gateway until the owner has a track record)."""
    b = rq.booking_for_tenant(conn, user.id, booking_id, lock=True)
    if b["status"] != "accepted" or not b["hold_expires_at"] or b["hold_expires_at"] <= datetime.now(UTC):
        raise ApiError(409, "booking_not_payable")
    order = upi.open_order(conn, purpose="booking_amount", property_id=b["property_id"],
                           amount_paise=b["booking_amount_paise"], expires_at=b["hold_expires_at"],
                           payer_user_id=user.id, booking_id=b["id"])
    return upi.view(conn, order)


class RentIn(BaseModel):
    stay_ref: str | None = Field(None, description="Only when you live at more than one property now")


@router.post("/me/rent/pay-by-upi", response_model=UpiPayment)
def pay_rent_by_upi(body: RentIn, user: CurrentUser = Depends(require_authenticated),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Pay your pending rent by UPI to the owner. You are the resident whose mobile is your account's (current stay
    only); the amount is your pending rent now. 404 stay_not_found when you have no current stay."""
    stays = conn.execute(
        """SELECT s.id, s.ref, rm.property_id, coalesce(sb.rent_outstanding_paise, 0) AS pending
           FROM stays s JOIN residents res ON res.id = s.resident_id JOIN beds b ON b.id = s.bed_id
           JOIN rooms rm ON rm.id = b.room_id LEFT JOIN stay_balances sb ON sb.stay_id = s.id
           WHERE """ + resident_accounts.mine() + """ AND res.anonymized_at IS NULL AND s.move_out_date IS NULL
             AND (%s::text IS NULL OR s.ref = %s)""", (user.id, body.stay_ref, body.stay_ref)).fetchall()
    if not stays:
        raise ApiError(404, "stay_not_found")
    if len(stays) > 1:
        raise ApiError(422, "validation_failed", "stay_ref: you live at more than one property; say which")
    s = stays[0]
    order = upi.open_order(conn, purpose="rent", property_id=s["property_id"], amount_paise=int(s["pending"]),
                           expires_at=upi.rent_expiry(), payer_user_id=user.id, stay_id=s["id"])
    return upi.view(conn, order)


class PaidIn(BaseModel):
    payment_id: UUID
    upi_ref: str | None = Field(None, pattern=r"^[0-9]{12}$",
                                description="The 12-digit UPI reference (UTR) from your UPI app, if you like")


@router.post("/upi-payments/i-have-paid", response_model=UpiPayment)
def say_upi_paid(body: PaidIn, user: CurrentUser = Depends(require_authenticated),
                 conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """You paid in your UPI app. The owner is asked to check and confirm; until then it isn't counted as paid."""
    order = upi.say_paid(conn, upi.payer_order(conn, user.id, body.payment_id), user.name, body.upi_ref)
    return upi.view(conn, order)


class UpiPayments(BaseModel):
    items: list[UpiPayment]


@router.get("/me/upi-payments", response_model=UpiPayments)
def my_upi_payments(user: CurrentUser = Depends(require_authenticated),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Your Pay by UPI orders: open ones, and those answered in the last 30 days."""
    rows = conn.execute(
        """SELECT * FROM payment_orders WHERE payer_user_id = %s AND payment_method = 'upi_direct'
             AND (status IN ('created', 'pending') OR updated_at > now() - interval '30 days')
           ORDER BY created_at DESC LIMIT 50""", (user.id,)).fetchall()
    return {"items": [upi.view(conn, r) for r in rows]}


# --- the owner and wardens -------------------------------------------------------------------------------

class ToConfirm(BaseModel):
    id: UUID
    ref: str
    purpose: Purpose
    status: Literal["created", "pending"]
    amount_paise: int
    property_name: str
    payer_first_name: str
    tenant_says_paid_at: datetime | None = Field(description="When the tenant tapped I've paid; null: not yet")
    tenant_upi_ref: str | None = Field(description="The UPI reference the tenant gave, to match in your UPI app")
    created_at: datetime


class ToConfirmPage(Page[ToConfirm]):
    pass


@router.get("/upi-payments/to-confirm", response_model=ToConfirmPage)
def upi_payments_to_confirm(page: PageParams = Depends(page_params),
                            user: CurrentUser = Depends(require("payments.receive")),
                            conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Pay by UPI orders waiting for Received / Not received: those the tenant says are paid first, then the rest
    (oldest first). Owners and wardens only; operator-wide."""
    op = active_operator(user)
    after = decode_cursor(page.cursor, scope="upi_to_confirm")
    rows = conn.execute(
        """SELECT o.id, o.ref, o.purpose::text AS purpose, o.status::text AS status, o.amount_paise,
                  p.name AS property_name, split_part(coalesce(u.name, ''), ' ', 1) AS payer_first_name,
                  o.tenant_says_paid_at, o.tenant_upi_ref, o.created_at, (o.status = 'created')::int AS later
           FROM payment_orders o JOIN properties p ON p.id = o.property_id LEFT JOIN users u ON u.id = o.payer_user_id
           WHERE o.operator_id = %(op)s AND o.payment_method = 'upi_direct' AND o.status IN ('created', 'pending')
             AND (%(l)s::int IS NULL OR ((o.status = 'created')::int, o.created_at, o.id) > (%(l)s, %(a)s, %(i)s::uuid))
           ORDER BY later, o.created_at, o.id LIMIT %(n)s""",
        {"op": op, "l": after[0] if after else None, "a": after[1] if after else None,
         "i": after[2] if after else None, "n": page.limit + 1}).fetchall()
    for r in rows:
        r["payer_first_name"] = r["payer_first_name"] or "-"
    return make_page(rows, page.limit, scope="upi_to_confirm",
                     key=lambda r: [r["later"], r["created_at"].isoformat(), str(r["id"])])


def _operator_order(conn: psycopg.Connection, user: CurrentUser, payment_id: UUID) -> dict:
    """A Pay by UPI order of one of the caller's operators, locked; another operator's is 404."""
    order = conn.execute("SELECT * FROM payment_orders WHERE id = %s AND payment_method = 'upi_direct' FOR UPDATE",
                         (payment_id,)).fetchone()
    if order is None:
        raise ApiError(404, "payment_not_found")
    load_property(conn, user, order["property_id"])  # 404 for another operator's
    return order


class PaymentIdIn(BaseModel):
    payment_id: UUID


class Answered(BaseModel):
    id: UUID
    ref: str
    status: Literal["paid", "failed"]
    late: bool = Field(description="A booking amount that arrived after the bed hold ended: accept the request again "
                                   "(if the bed is still available) or record a refund")


@router.post("/upi-payments/received", response_model=Answered)
def mark_upi_received(body: PaymentIdIn, user: CurrentUser = Depends(require("payments.receive")),
                      conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """You see the money in your UPI or bank app: confirms the payment (booking confirmed, or rent recorded with a
    receipt), the same way an online payment is. Owners and wardens only; audit-logged."""
    order, outcome = upi.mark_received(conn, _operator_order(conn, user, body.payment_id), user.id)
    audit(conn, user.id, "upi_payment.received", "payment_order", str(order["id"]),
          {"ref": order["ref"], "amount_paise": order["amount_paise"], "late": outcome == "late"})
    return {"id": order["id"], "ref": order["ref"], "status": "paid", "late": outcome == "late"}


class NotReceivedIn(BaseModel):
    """A ready reason (reason_code) or the owner's own words (reason, 5 to 300 characters): exactly one."""
    payment_id: UUID
    reason_code: NotReceivedCode | None = Field(None, description="Told to the tenant in their own language")
    reason: str | None = Field(None, min_length=5, max_length=300, description="Told to the tenant as typed")

    @field_validator("reason")
    @classmethod
    def _trimmed(cls, v: str | None) -> str | None:
        if v is None:
            return v
        v = v.strip()
        if len(v) < 5:
            raise ValueError("at least 5 characters")
        return v

    @model_validator(mode="after")
    def _one_reason(self) -> "NotReceivedIn":
        if (self.reason is None) == (self.reason_code is None):
            raise ValueError("give reason_code or reason, not both")
        return self


@router.post("/upi-payments/not-received", response_model=Answered)
def mark_upi_not_received(body: NotReceivedIn, user: CurrentUser = Depends(require("payments.receive")),
                          conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The money isn't in your UPI or bank app. The tenant is told why. Owners and wardens only; audit-logged."""
    order = upi.mark_not_received(conn, _operator_order(conn, user, body.payment_id), user.id,
                                  reason=body.reason, reason_code=body.reason_code)
    audit(conn, user.id, "upi_payment.not_received", "payment_order", str(order["id"]),
          {"ref": order["ref"], "reason": body.reason, "reason_code": body.reason_code})
    return {"id": order["id"], "ref": order["ref"], "status": "failed", "late": False}


# --- after the fact: late booking amounts, refunds, problems, deposits (UPI direct PR 3b) ------------------------

class LatePayment(BaseModel):
    id: UUID
    ref: str
    amount_paise: int
    property_name: str
    payer_first_name: str
    booking_ref: str
    booking_status: str = Field(description="expired, cancelled, declined, ... (the booking this payment doesn't hold)")
    bed_available: bool = Field(description="Accept again can work: the booking ended unpaid after it was accepted "
                                            "and its bed is available now. False: record the refund you made")
    paid_at: datetime


class LatePaymentsPage(Page[LatePayment]):
    pass


# Booking amounts by UPI the owner confirmed that hold no booking: the hold had ended (late), or the booking this
# payment confirmed was cancelled afterwards. Each is accepted again or refunded (status becomes 'refunded').
_LATE = """SELECT o.id, o.ref, o.amount_paise, p.name AS property_name, o.paid_at, b.ref AS booking_ref,
                  b.status::text AS booking_status, split_part(coalesce(u.name, ''), ' ', 1) AS payer_first_name,
                  (b.status = 'expired' AND b.paid_reference IS NULL AND b.accepted_at IS NOT NULL
                   AND EXISTS (SELECT 1 FROM beds bd WHERE bd.id = b.bed_id AND bd.active)
                   AND NOT EXISTS (SELECT 1 FROM bed_holds h WHERE h.bed_id = b.bed_id AND h.released_at IS NULL)
                   AND NOT EXISTS (SELECT 1 FROM stays s WHERE s.bed_id = b.bed_id AND s.move_out_date IS NULL))
                      AS bed_available
           FROM payment_orders o JOIN bookings b ON b.id = o.booking_id JOIN properties p ON p.id = o.property_id
           LEFT JOIN users u ON u.id = o.payer_user_id
           WHERE o.operator_id = %(op)s AND o.payment_method = 'upi_direct' AND o.purpose = 'booking_amount'
             AND o.status = 'paid'
             AND NOT (b.paid_reference IS NOT DISTINCT FROM o.ref
                      AND b.status IN ('confirmed', 'moved_in', 'moved_out'))
             AND (%(a)s::timestamptz IS NULL OR (o.paid_at, o.id) > (%(a)s, %(i)s::uuid))
           ORDER BY o.paid_at, o.id LIMIT %(n)s"""


@router.get("/upi-payments/late", response_model=LatePaymentsPage)
def late_upi_payments(page: PageParams = Depends(page_params),
                      user: CurrentUser = Depends(require("payments.receive")),
                      conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Booking amounts you confirmed by UPI that hold no booking (the bed hold had ended, or the booking was cancelled
    afterwards): Accept again (when bed_available) or record the refund you made. Owners and wardens; operator-wide."""
    after = decode_cursor(page.cursor, scope="upi_late")
    rows = conn.execute(_LATE, {"op": active_operator(user), "a": after[0] if after else None,
                                "i": after[1] if after else None, "n": page.limit + 1}).fetchall()
    for r in rows:
        r["payer_first_name"] = r["payer_first_name"] or "-"
    return make_page(rows, page.limit, scope="upi_late", key=lambda r: [r["paid_at"].isoformat(), str(r["id"])])


class ReceivedPayment(BaseModel):
    id: UUID
    ref: str
    purpose: Purpose
    status: Literal["paid", "refunded"]
    amount_paise: int
    property_name: str
    payer_first_name: str
    paid_at: datetime
    refund_ref: str | None = Field(description="RF- when refunded")
    refund_blocked: Literal["booking_still_confirmed", "deposit_settled"] | None = Field(
        description="Why Record a refund isn't possible now (cancel the booking first; a deposit settled at "
                    "move-out); null when it is (owners only record refunds)")


class ReceivedPaymentsPage(Page[ReceivedPayment]):
    pass


_RECEIVED = """SELECT o.id, o.ref, o.purpose::text AS purpose, o.status::text AS status, o.amount_paise, o.paid_at,
                      p.name AS property_name, split_part(coalesce(u.name, ''), ' ', 1) AS payer_first_name,
                      (SELECT f.ref FROM refunds f WHERE f.payment_order_id = o.id ORDER BY f.created_at DESC LIMIT 1)
                          AS refund_ref,
                      CASE WHEN o.status <> 'paid' THEN NULL
                           WHEN o.purpose = 'booking_amount' AND b.paid_reference = o.ref
                                AND b.status IN ('confirmed', 'moved_in') THEN 'booking_still_confirmed'
                           WHEN o.purpose = 'deposit' AND (s.move_out_date IS NOT NULL OR EXISTS (
                                SELECT 1 FROM ledger_entries le WHERE le.stay_id = s.id
                                  AND le.entry_type IN ('deposit_refund', 'deposit_deduction')))
                                THEN 'deposit_settled' END AS refund_blocked
               FROM payment_orders o JOIN properties p ON p.id = o.property_id
               LEFT JOIN users u ON u.id = o.payer_user_id LEFT JOIN bookings b ON b.id = o.booking_id
               LEFT JOIN stays s ON s.id = o.stay_id
               WHERE o.operator_id = %(op)s AND o.payment_method = 'upi_direct' AND o.status IN ('paid', 'refunded')
                 AND o.paid_at > now() - interval '90 days'
                 AND (%(a)s::timestamptz IS NULL OR (o.paid_at, o.id) < (%(a)s, %(i)s::uuid))
               ORDER BY o.paid_at DESC, o.id DESC LIMIT %(n)s"""


@router.get("/upi-payments/received-list", response_model=ReceivedPaymentsPage)
def received_upi_payments(page: PageParams = Depends(page_params),
                          user: CurrentUser = Depends(require("payments.receive")),
                          conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Pay by UPI payments you confirmed in the last 90 days (newest first), with any refund. Record a refund from
    here (owners only). Owners and wardens; operator-wide."""
    after = decode_cursor(page.cursor, scope="upi_received")
    rows = conn.execute(_RECEIVED, {"op": active_operator(user), "a": after[0] if after else None,
                                    "i": after[1] if after else None, "n": page.limit + 1}).fetchall()
    for r in rows:
        r["payer_first_name"] = r["payer_first_name"] or "-"
    return make_page(rows, page.limit, scope="upi_received", key=lambda r: [r["paid_at"].isoformat(), str(r["id"])])


class LateConfirmed(BaseModel):
    payment_id: UUID
    booking_ref: str
    booking_status: Literal["confirmed"]


@router.post("/upi-payments/late/confirm-booking", response_model=LateConfirmed)
def confirm_late_upi_booking(body: PaymentIdIn, user: CurrentUser = Depends(require("payments.receive")),
                             conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Accept again: a booking amount that arrived after the hold ended confirms the booking, if its bed is still
    available (409 bed_not_available: record the refund instead). Audit-logged."""
    order = _operator_order(conn, user, body.payment_id)
    b = upi.confirm_late(conn, order, user.id)
    audit(conn, user.id, "upi_payment.late_confirmed", "payment_order", str(order["id"]),
          {"ref": order["ref"], "booking_ref": b["ref"]})
    return {"payment_id": order["id"], "booking_ref": b["ref"], "booking_status": "confirmed"}


class UpiRefundIn(BaseModel):
    payment_id: UUID
    upi_ref: str | None = Field(None, pattern=r"^[0-9]{12}$", description="The refund's UPI reference, if you have it")
    reason_code: RefundReasonCode | None = Field(
        None, description="A ready reason (booking amounts), told to the tenant in their language")
    reason: str | None = Field(None, max_length=300, description="Your own words, told to the tenant as typed")

    @field_validator("reason")
    @classmethod
    def _trimmed(cls, v: str | None) -> str | None:
        return v.strip() or None if v else None

    @model_validator(mode="after")
    def _one_reason(self) -> "UpiRefundIn":
        if (self.reason_code is None) == (self.reason is None):
            raise ValueError("give reason_code or reason, not both")
        if self.reason is not None and len(self.reason) < 5:
            raise ValueError("reason: at least 5 characters")
        return self


class UpiRefund(BaseModel):
    id: UUID
    ref: str = Field(description="RF- reference")
    amount_paise: int
    status: Literal["processed"]


@router.post("/upi-payments/record-refund", status_code=201, response_model=UpiRefund)
def record_upi_refund(body: UpiRefundIn, user: CurrentUser = Depends(require("ledger.reverse")),
                      conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Refunded by UPI: you paid this payment back from your own UPI app (the full amount). Rent or deposit gets a
    ledger reversal; the tenant is told. Owners only; audit-logged. NivasGo moves no money."""
    order = _operator_order(conn, user, body.payment_id)
    if body.reason_code and order["purpose"] != "booking_amount":
        raise ApiError(422, "validation_failed", "ready reasons are for booking amounts")
    refund = upi.record_refund(conn, order, user.id, body.upi_ref, body.reason, body.reason_code)
    audit(conn, user.id, "upi_payment.refund_recorded", "payment_order", str(order["id"]),
          {"ref": order["ref"], "refund_ref": refund["ref"], "amount_paise": refund["amount_paise"],
           "reason": refund["reason"], "reason_code": body.reason_code})
    return refund


class ProblemIn(BaseModel):
    payment_id: UUID
    description: str = Field(min_length=20, max_length=1000)
    upi_ref: str | None = Field(None, pattern=r"^[0-9]{12}$", description="Your payment's 12-digit UPI reference")


class ProblemReported(BaseModel):
    dispute_id: UUID
    payment_ref: str


@router.post("/upi-payments/report-problem", status_code=201, response_model=ProblemReported)
def report_upi_problem(body: ProblemIn, user: CurrentUser = Depends(require("disputes.report")),
                       conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Report a problem with your Pay by UPI payment (for example: you paid, but it was marked Not received). NivasGo
    support looks into it with the owner and records the outcome; one open report per payment."""
    order = upi.payer_order(conn, user.id, body.payment_id)
    row = upi.report_problem(conn, order, user.id, body.description.strip(), body.upi_ref)
    audit(conn, user.id, "dispute.open", "dispute", str(row["id"]), {"kind": "upi_payment", "ref": order["ref"]})
    return {"dispute_id": row["id"], "payment_ref": order["ref"]}


def _link_order(conn: psycopg.Connection, token: str, *, create: bool) -> tuple[dict, dict | None]:
    """The pay link (by its secret token) and its Pay by UPI order. The token is the only credential: 128 random
    bits, stored hashed, for one stay, payment type and amount, until it expires, is paid or is replaced."""
    link = pay.link_by_token(conn, token, lock=True)
    ratelimit.hit(conn, "pay_link_upi", link["token_hash"], (20, 3600))
    if link["status"] != "active" or link["move_out_date"] is not None:
        raise ApiError(409, "pay_link_inactive")
    if not create:
        return link, _latest_link_order(conn, link)
    payer = resident_accounts.account_of(conn, link["resident_id"])
    order = upi.open_order(conn, purpose=str(link["purpose"]), property_id=link["property_id"],
                           amount_paise=link["amount_paise"], expires_at=link["expires_at"],
                           payer_user_id=payer["id"] if payer else None, stay_id=link["stay_id"])
    if order["amount_paise"] != link["amount_paise"]:
        # Another Pay by UPI for this stay (a different amount) is waiting for the owner: never tie this link to it.
        raise ApiError(409, "payment_wrong_state")
    # The link's latest attempt: Received marks the link paid, so it can't be paid again.
    conn.execute("UPDATE payment_links SET payment_order_id = %s WHERE id = %s", (order["id"], link["id"]))
    return link, order


def _latest_link_order(conn: psycopg.Connection, link: dict) -> dict:
    order = conn.execute("""SELECT * FROM payment_orders WHERE id = %s AND payment_method = 'upi_direct'
                            FOR UPDATE""", (link["payment_order_id"],)).fetchone() if link["payment_order_id"] else None
    if order is None:
        raise ApiError(404, "payment_not_found")
    return order


@router.get("/pay/{token}/upi", response_model=UpiPayment)
def get_link_upi_payment(token: str, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """This link's latest Pay by UPI payment, whatever happened to it (waiting, Received with the receipt, Not received
    with the reason): what the pay page shows and re-reads while the owner answers. Changes nothing. 404
    payment_not_found before Pay by UPI."""
    link = pay.link_by_token(conn, token)
    ratelimit.hit(conn, "pay_link_upi_read", link["token_hash"], (600, 3600))
    return upi.view(conn, _latest_link_order(conn, link))


@router.post("/pay/{token}/pay-by-upi", response_model=UpiPayment)
def pay_link_by_upi(token: str, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Pay the owner's payment link (rent or deposit, the link's amount) by UPI, from the app or the web page the
    link opens: no login, the link's token is the proof (it went only to the resident's mobile). Shows the owner's
    UPI ID for this one payment. 409 pay_link_inactive when it was paid, expired or replaced."""
    return upi.view(conn, _link_order(conn, token, create=True)[1])


class LinkPaidIn(BaseModel):
    upi_ref: str | None = Field(None, pattern=r"^[0-9]{12}$",
                                description="The 12-digit UPI reference (UTR) from your UPI app, if you like")


@router.post("/pay/{token}/i-have-paid", response_model=UpiPayment)
def say_link_paid(token: str, body: LinkPaidIn, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """"I've paid" for this link's Pay by UPI payment (no login, like Pay by UPI from the link). The owner is asked
    to check; nothing counts as paid until they confirm Received. 404 payment_not_found before Pay by UPI."""
    link, order = _link_order(conn, token, create=False)
    name = conn.execute("""SELECT res.full_name FROM stays s JOIN residents res ON res.id = s.resident_id
                           WHERE s.id = %s""", (link["stay_id"],)).fetchone()["full_name"]
    return upi.view(conn, upi.say_paid(conn, order, name, body.upi_ref))


@router.post("/me/deposit/pay-by-upi", response_model=UpiPayment)
def pay_deposit_by_upi(body: RentIn, user: CurrentUser = Depends(require_authenticated),
                       conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Pay the deposit your owner asked for (their deposit payment link for your current stay) by UPI to the owner.
    404 deposit_not_requested when there is no open deposit request."""
    stays = conn.execute(
        """SELECT s.id, s.ref, rm.property_id, l.amount_paise
           FROM stays s JOIN residents res ON res.id = s.resident_id JOIN beds b ON b.id = s.bed_id
           JOIN rooms rm ON rm.id = b.room_id
           JOIN LATERAL (SELECT amount_paise FROM payment_links WHERE stay_id = s.id AND purpose = 'deposit'
                         AND status = 'active' AND expires_at > now() ORDER BY created_at DESC LIMIT 1) l ON true
           WHERE """ + resident_accounts.mine() + """ AND res.anonymized_at IS NULL AND s.move_out_date IS NULL
             AND (%s::text IS NULL OR s.ref = %s)""", (user.id, body.stay_ref, body.stay_ref)).fetchall()
    if not stays:
        raise ApiError(404, "deposit_not_requested")
    if len(stays) > 1:
        raise ApiError(422, "validation_failed", "stay_ref: you live at more than one property; say which")
    s = stays[0]
    order = upi.open_order(conn, purpose="deposit", property_id=s["property_id"], amount_paise=int(s["amount_paise"]),
                           expires_at=upi.rent_expiry(), payer_user_id=user.id, stay_id=s["id"])
    return upi.view(conn, order)


# --- admin: booking amounts by UPI for a new owner -------------------------------------------------------

class TrackRecord(BaseModel):
    allowed: bool = Field(description="Booking amounts may go by UPI to this operator")
    move_ins: int = Field(description=f"Completed move-ins (allowed from {po.TRACK_RECORD_MOVE_INS})")
    days_since_verified: int | None = Field(
        description=f"Days since NivasGo first accepted one of their UPI IDs (allowed from {po.TRACK_RECORD_DAYS})")
    allowed_by_admin: bool


class BookingUpiIn(BaseModel):
    allowed: bool = Field(description="True: allow booking amounts by UPI now; false: back to the track-record rule")
    reason: str = Field(min_length=5, max_length=300)


@router.get("/admin/operators/{operator_id}/booking-upi", response_model=TrackRecord)
def get_booking_upi(operator_id: UUID, user: CurrentUser = Depends(require("payouts.configure")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Whether booking amounts may go by UPI to this operator now: their track record and any early allowance."""
    if not conn.execute("SELECT 1 FROM operators WHERE id = %s", (operator_id,)).fetchone():
        raise ApiError(404, "not_found")
    return po.booking_upi_track_record(conn, operator_id)


@router.put("/admin/operators/{operator_id}/booking-upi", response_model=TrackRecord)
def set_booking_upi(operator_id: UUID, body: BookingUpiIn, user: CurrentUser = Depends(require("payouts.configure")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Allow booking amounts by UPI for an operator before they have 3 move-ins or 60 days since their first UPI ID
    check (or take the allowance back). Audit-logged with the reason."""
    if not conn.execute("SELECT 1 FROM operators WHERE id = %s", (operator_id,)).fetchone():
        raise ApiError(404, "not_found")
    reason = body.reason.strip()
    conn.execute(
        """UPDATE operators SET booking_upi_allowed_by = %s, booking_upi_allowed_at = %s,
               booking_upi_allowed_reason = %s WHERE id = %s""",
        (user.id, datetime.now(UTC), reason, operator_id) if body.allowed else (None, None, None, operator_id))
    audit(conn, user.id, "operator.booking_upi", "operator", str(operator_id),
          {"allowed": body.allowed, "reason": reason})
    return po.booking_upi_track_record(conn, operator_id)


# --- escalated refunds (migration 072): support clears them -----------------------------------------------------------

class RefundEscalation(BaseModel):
    id: UUID
    payment_ref: str = Field(description="PY- of the booking amount")
    booking_ref: str
    amount_paise: int
    operator_name: str
    property_name: str
    payer_first_name: str | None
    due_since: datetime
    escalated_at: datetime
    refunded: bool = Field(description="The refund is recorded (by the owner, or by support when clearing)")
    refund_ref: str | None
    refund_recorded_by_support: bool = Field(description="Support recorded the refund when clearing")
    cleared_at: datetime | None
    clear_reason: str | None


class RefundEscalationPage(Page[RefundEscalation]):
    pass


_ESCALATIONS = """
    SELECT x.id, o.ref AS payment_ref, b.ref AS booking_ref, o.amount_paise, op.name AS operator_name,
           p.name AS property_name, nullif(split_part(coalesce(u.name, ''), ' ', 1), '') AS payer_first_name,
           x.due_since, x.escalated_at, o.status = 'refunded' AS refunded,
           (SELECT f.ref FROM refunds f WHERE f.payment_order_id = o.id ORDER BY f.created_at DESC LIMIT 1)
               AS refund_ref,
           EXISTS (SELECT 1 FROM refunds f WHERE f.payment_order_id = o.id AND f.reason_code = 'support_recorded')
               AS refund_recorded_by_support,
           x.cleared_at, x.clear_reason
    FROM upi_refund_escalations x JOIN payment_orders o ON o.id = x.payment_order_id
    JOIN bookings b ON b.id = o.booking_id JOIN properties p ON p.id = o.property_id
    JOIN operators op ON op.id = x.operator_id LEFT JOIN users u ON u.id = o.payer_user_id"""


@router.get("/admin/upi-refund-escalations", response_model=RefundEscalationPage)
def admin_refund_escalations(state: Literal["open", "cleared"] = "open", page: PageParams = Depends(page_params),
                             user: CurrentUser = Depends(require("disputes.resolve")),
                             conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Pay by UPI refunds that went 7 days unrecorded (oldest first). While one of an operator's is open, its
    booking amounts go through the gateway only. Support and platform admins; audit-logged."""
    scope = f"refund_escalations:{state}"
    after = decode_cursor(page.cursor, scope=scope)
    rows = conn.execute(
        _ESCALATIONS + """
        WHERE (x.cleared_at IS NULL) = (%(st)s = 'open')
          AND (%(a)s::timestamptz IS NULL OR (x.escalated_at, x.id) > (%(a)s, %(i)s::uuid))
        ORDER BY x.escalated_at, x.id LIMIT %(n)s""",
        {"st": state, "a": after[0] if after else None, "i": after[1] if after else None,
         "n": page.limit + 1}).fetchall()
    audit(conn, user.id, "admin.upi_refund_escalations.list", "upi_refund_escalation", None, {"state": state})
    return make_page(rows, page.limit, scope=scope, key=lambda r: [r["escalated_at"].isoformat(), str(r["id"])])


class ClearEscalationIn(BaseModel):
    reason: str = Field(min_length=5, max_length=500, description="What support checked (kept with the record)")

    @field_validator("reason")
    @classmethod
    def _trimmed(cls, v: str) -> str:
        v = v.strip()
        if len(v) < 5:
            raise ValueError("at least 5 characters")
        return v


@router.post("/admin/upi-refund-escalations/{escalation_id}/clear", response_model=RefundEscalation)
def clear_refund_escalation(escalation_id: UUID, body: ClearEscalationIn,
                            user: CurrentUser = Depends(require("disputes.resolve")),
                            conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Support checked the refund with the owner and the tenant and clears it: the operator's booking amounts may go by
    UPI again once none of its escalations is open. A refund the owner never recorded is recorded now (RF-, recorded by
    NivasGo support) and the tenant is told. Audit-logged with the reason."""
    row = upi.clear_escalation(conn, escalation_id, user.id, body.reason)
    audit(conn, user.id, "upi_refund.escalation_cleared", "payment_order", str(row["payment_order_id"]),
          {"operator_id": str(row["operator_id"]), "reason": body.reason,
           "refund_recorded": row["recorded_refund_id"] is not None})
    return conn.execute(_ESCALATIONS + " WHERE x.id = %s", (escalation_id,)).fetchone()
