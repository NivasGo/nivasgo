"""Payments API (docs/adr/0019): paying booking amounts and rent pay links, receipts and
invoices, owner payment views, platform settings, and the gateways' webhooks."""
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Request, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field

from app import electricity, flags, payee
from app import pay_options as po
from app import payment_account_changes as pac
from app import payments as pay
from app import requests as rq
from app.auth import CurrentUser, audit, load_property, load_stay, require, require_authenticated
from app.config import settings
from app.db import get_conn
from app.electricity import PendingParts
from app.errors import ApiError
from app.flags import require_flag
from app.integrations import payments as gw
from app.languages import Language
from app.money import rupees
from app.notifications.service import notify
from app.pagination import Page, PageParams, decode_cursor, make_page, page_params
from app.pdf import document_pdf
from app.security import ratelimit

router = APIRouter(tags=["payments"])
webhooks = APIRouter(prefix="/webhooks", tags=["webhooks"])

Purpose = Literal["booking_amount", "rent", "deposit"]
OrderStatus = Literal["created", "pending", "paid", "failed", "expired", "refunded"]


class PaymentStart(BaseModel):
    """Opens the gateway's payment page in the browser. `gateway` holds no secrets: Razorpay
    {key_id, order_id, amount_paise, currency, description}; Cashfree {payment_session_id, mode};
    simulated {url}."""
    reference: str
    provider: Literal["razorpay", "cashfree", "simulated"]
    amount_paise: int
    expires_at: datetime
    gateway: dict[str, str | int]


class OnlinePayments(BaseModel):
    available: bool
    provider: Literal["razorpay", "cashfree", "simulated"] | None
    reason: Literal["not_configured", "no_account", "account_pending"] | None


class PaymentStatus(BaseModel):
    """Public by reference (an unguessable id from the gateway return URL); no personal data."""
    reference: str = Field(description="The unguessable ng_ reference: opens this page; never shown to people")
    ref: str = Field(description="Readable payment reference (PY-) to show and quote; opens nothing",
                     examples=["PY-7KQ4XM"])
    purpose: Purpose
    status: OrderStatus
    amount_paise: int
    property: str
    payee_name: str = Field(description="Who receives the money: the owner's legal name, else its name")
    refund_status: Literal["requested", "processing", "processed", "failed"] | None
    refund_ref: str | None = Field(default=None, description="The latest refund's readable reference (RF-)")


# --- tenant: booking amount ----------------------------------------------------------------------

@router.post("/bookings/{booking_id}/pay", response_model=PaymentStart)
def pay_booking_amount(booking_id: UUID, user: CurrentUser = Depends(require_authenticated),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Pay the booking amount online. Only while the booking is accepted and its bed is held, and within 30 days of
    the move-in (409 online_move_in_far; ADR 0034 D7)."""
    require_flag(conn, "payments.online")
    b = rq.booking_for_tenant(conn, user.id, booking_id, lock=True)
    now = datetime.now(UTC)
    if b["status"] != "accepted" or not b["hold_expires_at"] or b["hold_expires_at"] <= now:
        raise ApiError(409, "booking_not_payable")
    if b["booking_amount_paise"] < 100:
        raise ApiError(409, "nothing_to_pay")
    p = conn.execute("SELECT name FROM properties WHERE id = %s", (b["property_id"],)).fetchone()
    phone = conn.execute("SELECT phone FROM users WHERE id = %s", (user.id,)).fetchone()["phone"]
    order, start = pay.create_order(
        conn, purpose="booking_amount", property_id=b["property_id"], amount_paise=b["booking_amount_paise"],
        expires_at=b["hold_expires_at"], description=payee.order_description("Booking amount", p["name"],
                                            payee.payee_name(conn, b["property_id"])),
        booking_id=b["id"], payer_user_id=user.id, customer_phone=phone)
    return pay.payment_start(order, start)


@router.get("/payments/{reference}", response_model=PaymentStatus)
def payment_status(reference: str, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Where the gateway sends the payer back: polled until the gateway confirms."""
    if not reference.startswith("ng_") or len(reference) != 27:
        raise ApiError(404, "payment_not_found")
    row = conn.execute(
        """SELECT o.reference, o.ref, o.purpose::text AS purpose, o.status::text AS status, o.amount_paise,
                  p.name AS property, coalesce(op.legal_name, op.name) AS payee_name,
                  r.status AS refund_status, r.ref AS refund_ref
           FROM payment_orders o JOIN properties p ON p.id = o.property_id
           JOIN operators op ON op.id = p.operator_id
           LEFT JOIN LATERAL (SELECT status, ref FROM refunds WHERE payment_order_id = o.id
                              ORDER BY created_at DESC LIMIT 1) r ON true
           WHERE o.reference = %s""",
        (reference,)).fetchone()
    if row is None:
        raise ApiError(404, "payment_not_found")
    return row


# --- residents: pay links (public, token-gated) --------------------------------------------------

class PayLink(BaseModel):
    """No personal data: the token is the only credential, and the page shows the PG and the amount."""
    property: str
    payee_name: str = Field(description="Who receives the money: the owner's legal name, else its name")
    purpose: Literal["rent", "deposit"]
    amount_paise: int
    status: Literal["active", "paid", "expired", "cancelled"]
    expires_at: datetime
    online_available: bool
    upi_offered: bool = Field(description="Pay by UPI is offered: POST /pay/{token}/pay-by-upi shows the owner's UPI "
                                          "ID for this payment (not part of this response)")
    order_status: OrderStatus | None
    receipt_number: str | None
    pending: PendingParts | None = Field(
        default=None, description="Rent link that asks for exactly the Pending rent now: its rent and electricity "
                                  "(units x rate). Null otherwise.")


def _link_out(conn, link: dict) -> dict:
    order = conn.execute("SELECT status FROM payment_orders WHERE id = %s", (link["payment_order_id"],)).fetchone() \
        if link["payment_order_id"] else None
    receipt = conn.execute(
        """SELECT d.number FROM ledger_entries le JOIN ledger_documents d ON d.ledger_entry_id = le.id
           WHERE le.payment_order_id = %s AND le.entry_type <> 'reversal'""",
        (link["payment_order_id"],)).fetchone() if link["status"] == "paid" else None
    purpose = str(link["purpose"])
    return {"property": link["property"], "payee_name": link["payee_name"], "purpose": str(link["purpose"]),
            "amount_paise": link["amount_paise"],
            "status": link["status"], "expires_at": link["expires_at"],
            # NivasGo's rules and kill switch too, as at /start (ADR 0034 §2), not only the account
            "online_available": po.online_reason(conn, link["operator_id"], link["property_id"], purpose) is None,
            "upi_offered": po.options(conn, link["operator_id"], link["property_id"], purpose).upi.offered,
            "order_status": str(order["status"]) if order else None,
            "receipt_number": receipt["number"] if receipt else None,
            "pending": _link_pending(conn, link)}


def _link_pending(conn, link: dict) -> dict | None:
    """The breakdown of an active rent link's amount, when it is the Pending rent as it stands."""
    if str(link["purpose"]) != "rent" or link["status"] != "active":
        return None
    parts = electricity.pending_parts(conn, link["stay_id"])
    return parts if parts["pending_paise"] == link["amount_paise"] else None


@router.get("/pay/{token}", response_model=PayLink)
def get_pay_link(token: str, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    return _link_out(conn, pay.link_by_token(conn, token))


@router.post("/pay/{token}/start", response_model=PaymentStart)
def start_link_payment(token: str, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    require_flag(conn, "payments.online")
    link = pay.link_by_token(conn, token, lock=True)
    ratelimit.hit(conn, "pay_link_start", link["token_hash"], (10, 3600))
    if link["status"] != "active" or link["move_out_date"] is not None:
        raise ApiError(409, "pay_link_inactive")
    order, start = pay.create_order(
        conn, purpose=link["purpose"], property_id=link["property_id"], amount_paise=link["amount_paise"],
        expires_at=link["expires_at"],
        description=payee.order_description("Rent" if link["purpose"] == "rent" else "Deposit", link["property"],
                                           link["payee_name"]),
        stay_id=link["stay_id"], customer_phone=link["resident_phone"])
    conn.execute("UPDATE payment_links SET payment_order_id = %s WHERE id = %s", (order["id"], link["id"]))
    return pay.payment_start(order, start)


@router.get("/pay/{token}/receipt.pdf", response_class=Response,
            responses={200: {"description": "Receipt (PDF)", "content": {"application/pdf": {
                "schema": {"type": "string", "format": "binary"}}}}})
def pay_link_receipt(token: str, language: Language = "en",
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    link = pay.link_by_token(conn, token)
    entry = conn.execute("SELECT id FROM ledger_entries WHERE payment_order_id = %s AND entry_type <> 'reversal'",
                         (link["payment_order_id"],)).fetchone() if link["status"] == "paid" else None
    if entry is None:
        raise ApiError(404, "payment_not_found")
    return _document_response(conn, entry["id"], language)


# --- owner -------------------------------------------------------------------------------------

@router.get("/properties/{property_id}/online-payments", response_model=OnlinePayments)
def online_payments(property_id: UUID, user: CurrentUser = Depends(require("ledger.read")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    p = load_property(conn, user, property_id)
    return pay.online_status(conn, p["operator_id"])


class PayLinkIn(BaseModel):
    purpose: Literal["rent", "deposit"] = "rent"
    amount_paise: int | None = Field(default=None, ge=100, le=50_000_000,
                                     description="Defaults to the pending rent (or the deposit not yet received)")
    send: bool = Field(default=True, description="Send the link to the resident by SMS/WhatsApp")


class PayLinkOut(BaseModel):
    url: str = Field(description="Shown once; share it only with the resident")
    amount_paise: int
    expires_at: datetime
    sent: bool


@router.post("/stays/{stay_id}/payment-link", status_code=201, response_model=PayLinkOut)
def create_payment_link(stay_id: UUID, body: PayLinkIn, user: CurrentUser = Depends(require("ledger.write")),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    stay = load_stay(conn, user, stay_id)
    if stay["move_out_date"] is not None:
        raise ApiError(409, "stay_closed")
    info = conn.execute(
        """SELECT p.id AS property_id, p.name AS property, p.operator_id, res.full_name, res.phone, res.language,
                  sb.rent_outstanding_paise, sb.deposit_held_paise, s.deposit_paise
           FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
           JOIN properties p ON p.id = r.property_id JOIN residents res ON res.id = s.resident_id
           JOIN stay_balances sb ON sb.stay_id = s.id WHERE s.id = %s""", (stay_id,)).fetchone()
    if not pay.online_status(conn, info["operator_id"])["available"]:
        raise ApiError(409, "online_payments_unavailable")
    default = info["rent_outstanding_paise"] if body.purpose == "rent" \
        else info["deposit_paise"] - info["deposit_held_paise"]
    amount = int(body.amount_paise or default)  # balances are numeric sums
    if amount < 100:
        raise ApiError(409, "nothing_to_pay")
    link, url = pay.create_link(conn, stay_id=stay_id, purpose=body.purpose, amount_paise=amount, actor_id=user.id)
    if body.send:
        first = info["full_name"].split(" ")[0]
        event = "rent.payment_link" if body.purpose == "rent" else "deposit.payment_link"
        notify(conn, event_key=event, channels=["sms_dlt", "whatsapp"], language=info["language"],
               variables={"name": first, "property": info["property"], "amount": rupees(amount), "link": url},
               to_phone=info["phone"], dedupe_key=f"pay-link:{link['id']}")
    audit(conn, user.id, "payment_link.create", "stay", str(stay_id),
          {"purpose": body.purpose, "amount_paise": amount, "sent": body.send})
    return {"url": url, "amount_paise": amount, "expires_at": link["expires_at"], "sent": body.send}


class PaymentRow(BaseModel):
    """Owner/warden only (resident names). Every listing is audit-logged."""
    ledger_entry_id: int
    stay_id: UUID
    entry_type: Literal["payment", "deposit_received", "deposit_refund", "reversal"]
    amount_paise: int
    method: Literal["upi", "cash", "bank", "card", "netbanking", "wallet", "other"] | None
    external_ref: str | None
    online: bool
    payment_ref: str | None = Field(description="Readable reference (PY-) of an online payment")
    resident: str
    room: str
    bed: str
    document_number: str | None
    reason: str | None
    reversed: bool
    created_at: datetime


class PaymentPage(Page[PaymentRow]):
    pass


@router.get("/properties/{property_id}/payments", response_model=PaymentPage)
def property_payments(property_id: UUID, page: PageParams = Depends(page_params),
                      user: CurrentUser = Depends(require("ledger.read")),
                      conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Money received and refunded at this PG, newest first: by hand and online."""
    load_property(conn, user, property_id)
    after = decode_cursor(page.cursor, scope="property_payments")
    rows = conn.execute(
        """SELECT le.id AS ledger_entry_id, le.stay_id, le.entry_type::text AS entry_type, le.amount_paise, le.method,
                  le.external_ref, le.payment_order_id IS NOT NULL AS online, po.ref AS payment_ref, le.reason,
                  le.created_at,
                  res.full_name AS resident, r.label AS room, b.label AS bed, d.number AS document_number,
                  EXISTS (SELECT 1 FROM ledger_entries x WHERE x.reverses_entry_id = le.id) AS reversed
           FROM ledger_entries le JOIN stays s ON s.id = le.stay_id JOIN beds b ON b.id = s.bed_id
           JOIN rooms r ON r.id = b.room_id JOIN residents res ON res.id = s.resident_id
           LEFT JOIN ledger_documents d ON d.ledger_entry_id = le.id
           LEFT JOIN payment_orders po ON po.id = le.payment_order_id
           WHERE r.property_id = %(p)s
             AND le.entry_type IN ('payment', 'deposit_received', 'deposit_refund', 'reversal')
             AND (%(a)s::bigint IS NULL OR le.id < %(a)s)
           ORDER BY le.id DESC LIMIT %(n)s""",
        {"p": property_id, "a": after[0] if after else None, "n": page.limit + 1}).fetchall()
    audit(conn, user.id, "payments.list", "property", str(property_id), {"rows": min(len(rows), page.limit)})
    return make_page(rows, page.limit, scope="property_payments", key=lambda r: [r["ledger_entry_id"]])


def _document_response(conn, entry_id: int, language: str) -> Response:
    row = conn.execute(
        """SELECT le.*, coalesce(po.ref, le.external_ref) AS external_ref,  -- online: our PY-, not the gateway id
                  d.number, d.kind, d.issued_at, d.seller_legal_name, d.seller_gstin, d.sac_code,
                  d.taxable_paise, d.tax_paise, p.name AS property, p.address, res.full_name AS resident,
                  r.label AS room, b.label AS bed
           FROM ledger_entries le JOIN ledger_documents d ON d.ledger_entry_id = le.id
           LEFT JOIN payment_orders po ON po.id = le.payment_order_id
           JOIN stays s ON s.id = le.stay_id JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
           JOIN properties p ON p.id = r.property_id JOIN residents res ON res.id = s.resident_id
           WHERE le.id = %s""", (entry_id,)).fetchone()
    if row is None:
        raise ApiError(404, "payment_not_found")
    pdf = document_pdf(row, language)
    return Response(pdf, media_type="application/pdf", headers={
        "Content-Disposition": f'attachment; filename="{row["number"].replace("/", "-")}.pdf"',
        "Cache-Control": "no-store"})


@router.get("/ledger/{entry_id}/document.pdf", response_class=Response,
            responses={200: {"description": "Invoice (rent charge) or receipt (payment), PDF",
                             "content": {"application/pdf": {"schema": {"type": "string", "format": "binary"}}}}})
def ledger_document(entry_id: int, language: Language = "en",
                    user: CurrentUser = Depends(require("ledger.read")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    entry = conn.execute("SELECT stay_id FROM ledger_entries WHERE id = %s", (entry_id,)).fetchone()
    if entry is None:
        raise ApiError(404, "payment_not_found")
    load_stay(conn, user, entry["stay_id"])
    audit(conn, user.id, "document.download", "ledger_entry", str(entry_id), {"language": language})
    return _document_response(conn, entry_id, language)


# --- platform (finance / admin) --------------------------------------------------------------------

class PaymentAccountIn(BaseModel):
    provider: Literal["razorpay", "cashfree"]
    provider_account_id: str = Field(pattern=r"^[A-Za-z0-9_\-]{3,64}$",
                                     description="Razorpay linked account (acc_…) or Cashfree vendor id")
    status: Literal["pending", "active", "suspended"]
    bank_last4: str | None = Field(default=None, pattern=r"^[0-9]{4}$")


class PaymentAccount(BaseModel):
    id: UUID
    operator_id: UUID
    provider: Literal["razorpay", "cashfree", "simulated"]
    provider_account_id: str
    status: Literal["pending", "active", "suspended"]
    bank_last4: str | None
    updated_at: datetime


class AccountChange(BaseModel):
    id: UUID
    provider: Literal["razorpay", "cashfree"]
    provider_account_id: str
    bank_last4: str | None
    status: Literal["pending", "active", "suspended"] = Field(description="The account status it sets")
    requested_by_name: str | None
    requested_at: datetime


class PaymentAccountState(BaseModel):
    account: PaymentAccount | None = Field(description="The account payments settle to now")
    waiting_change: AccountChange | None = Field(
        description="A change waiting for an owner's code or a second admin; the account above stays until then")


def _account_state(conn: psycopg.Connection, operator_id: UUID) -> dict:
    return {"account": pac.account(conn, operator_id), "waiting_change": pac.waiting(conn, operator_id)}


def _operator_or_404(conn: psycopg.Connection, operator_id: UUID) -> None:
    if not conn.execute("SELECT 1 FROM operators WHERE id = %s", (operator_id,)).fetchone():
        raise ApiError(404, "not_found")


@router.get("/admin/operators/{operator_id}/payment-account", response_model=PaymentAccountState)
def get_payment_account(operator_id: UUID, user: CurrentUser = Depends(require("finance.read")),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The account an operator's online payments settle to, and a change waiting for confirmation."""
    _operator_or_404(conn, operator_id)
    return _account_state(conn, operator_id)


@router.put("/admin/operators/{operator_id}/payment-account", response_model=PaymentAccountState)
def set_payment_account(operator_id: UUID, body: PaymentAccountIn,
                        user: CurrentUser = Depends(require("payouts.configure")),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Link or change the account the gateway settles to (created and KYC-verified at the gateway). A new account or
    bank waits until an owner confirms it with a code to their mobile or a second admin approves it; the owners are
    told at once and the current account stays until then. A status change of the same account applies at once.
    409 account_change_waiting, 409 payment_account_in_use."""
    _operator_or_404(conn, operator_id)
    applied, change = pac.request(conn, operator_id, provider=body.provider,
                                  provider_account_id=body.provider_account_id, status=body.status,
                                  bank_last4=body.bank_last4, actor_id=user.id)
    if applied:
        audit(conn, user.id, "payment_account.set", "operator", str(operator_id),
              {"provider": body.provider, "status": body.status})
    else:
        audit(conn, user.id, "payment_account.change_requested", "operator", str(operator_id),
              {"provider": body.provider, "status": body.status, "change_id": str(change["id"])})
    return _account_state(conn, operator_id)


@router.post("/admin/payment-account-changes/{change_id}/approve", response_model=PaymentAccountState)
def approve_payment_account_change(change_id: UUID, user: CurrentUser = Depends(require("payouts.configure")),
                                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """A second admin approves a waiting account change: it applies now. 403 second_admin_required for the admin who
    asked; 404 account_change_not_found when it is not waiting."""
    change, _ = pac.approve(conn, change_id, user.id)
    audit(conn, user.id, "payment_account.change_applied", "operator", str(change["operator_id"]),
          {"change_id": str(change_id), "how": "second_admin"})
    return _account_state(conn, change["operator_id"])


@router.post("/admin/payment-account-changes/{change_id}/cancel", response_model=PaymentAccountState)
def cancel_payment_account_change(change_id: UUID, user: CurrentUser = Depends(require("payouts.configure")),
                                  conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Cancel a waiting account change; the current account stays."""
    change = pac.cancel(conn, change_id, user.id)
    audit(conn, user.id, "payment_account.change_cancelled", "operator", str(change["operator_id"]),
          {"change_id": str(change_id)})
    return _account_state(conn, change["operator_id"])


class PlatformFee(BaseModel):
    enabled: bool
    fee_bps: int = Field(ge=0, le=1000, description="Basis points: 100 = 1%. Maximum 10%.")
    applies_to: list[Purpose]
    updated_at: datetime | None = None


@router.get("/admin/platform-fee", response_model=PlatformFee)
def get_platform_fee(user: CurrentUser = Depends(require("finance.read")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    return conn.execute("SELECT enabled, fee_bps, applies_to, updated_at FROM platform_fee_settings").fetchone()


@router.put("/admin/platform-fee", response_model=PlatformFee)
def set_platform_fee(body: PlatformFee, user: CurrentUser = Depends(require("platform_fee.set")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Off by default. Applies to orders created after the change."""
    row = conn.execute(
        """UPDATE platform_fee_settings SET enabled = %s, fee_bps = %s, applies_to = %s, updated_by = %s,
               updated_at = now() RETURNING enabled, fee_bps, applies_to, updated_at""",
        (body.enabled, body.fee_bps, sorted(set(body.applies_to)), user.id)).fetchone()
    audit(conn, user.id, "platform_fee.set", "platform", "fee",
          {"enabled": body.enabled, "fee_bps": body.fee_bps, "applies_to": sorted(set(body.applies_to))})
    return row


class RefundIn(BaseModel):
    reason: str = Field(min_length=5, max_length=200, description="Shown to the payer")


class Refund(BaseModel):
    id: UUID
    ref: str = Field(description="Readable refund reference (RF-)", examples=["RF-7KQ4XM"])
    amount_paise: int
    reason: str
    status: Literal["requested", "processing", "processed", "failed"]
    created_at: datetime


@router.post("/admin/payments/{reference}/refund", status_code=201, response_model=Refund)
def refund_payment(reference: str, body: RefundIn, user: CurrentUser = Depends(require("payments.refund")),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Full refund of an online payment (disputes, mistakes). Rent/deposit refunds also post a
    reversal of the ledger payment."""
    order = conn.execute("SELECT * FROM payment_orders WHERE reference = %s FOR UPDATE", (reference,)).fetchone()
    if order is None:
        raise ApiError(404, "payment_not_found")
    refund = pay.start_refund(conn, order, body.reason, user.id)
    pay.reverse_ledger_payment(conn, order, body.reason, user.id)
    audit(conn, user.id, "payment.refund", "payment_order", str(order["id"]), {"reason": body.reason})
    return refund


# --- admin: online payment rules (ADR 0034 §2; migration 073) -------------------------------------------------

RuleReason = Literal["owner_asked", "gateway_kyc_pending", "fraud_review", "support_follow_up"]


class GatewayRule(BaseModel):
    id: UUID
    city_slug: str | None = Field(description="A city (cities.slug); null = any")
    operator_id: UUID | None = Field(description="One owner's business; null = any")
    operator_name: str | None
    purpose: Purpose | None = Field(description="One payment type; null = all")
    online_allowed: bool = Field(description="false stops online payment where this rule is the most specific one")
    reason_code: RuleReason | None = Field(description="A preset reason; apps show it in the reader's language")
    reason: str | None = Field(description="The admin's own note (as written), with or instead of the preset")
    created_at: datetime
    ended_at: datetime | None
    end_reason: str | None
    city_name: str | None
    city_name_te: str | None
    created_by_name: str | None = Field(description="The admin who added it (recent changes)")
    ended_by_name: str | None


class GatewayRulePage(Page[GatewayRule]):
    pass


class GatewayRuleIn(BaseModel):
    city_slug: str | None = Field(default=None, pattern=r"^[a-z0-9-]{2,60}$")
    operator_id: UUID | None = None
    purpose: Purpose | None = None
    online_allowed: bool
    reason_code: RuleReason | None = Field(default=None, description="A preset reason (shown to owners translated)")
    reason: str | None = Field(default=None, min_length=5, max_length=300,
                               description="An optional note, or the reason when no preset fits; shown to owners")


class GatewayRuleEndIn(BaseModel):
    reason: str = Field(min_length=5, max_length=300)


_RULES = """SELECT r.*, o.name AS operator_name, c.name AS city_name, c.name_te AS city_name_te,
                   cu.name AS created_by_name, eu.name AS ended_by_name
            FROM payment_gateway_rules r
            LEFT JOIN operators o ON o.id = r.operator_id LEFT JOIN cities c ON c.slug = r.city_slug
            JOIN users cu ON cu.id = r.created_by LEFT JOIN users eu ON eu.id = r.ended_by"""


class RuleApplies(BaseModel):
    purpose: Purpose
    city_slug: str | None = Field(description="A city where the operator has a property; null when it has none")
    city_name: str | None
    city_name_te: str | None
    online_allowed: bool = Field(description="What the rules decide (true when no rule matches)")
    rule: GatewayRule | None = Field(description="The most specific active rule; null = the default (allowed)")


class GatewayRuleApplies(BaseModel):
    operator_id: UUID
    operator_name: str
    online_paused: bool = Field(description="The payments.online switch is off: online payment is off everywhere")
    items: list[RuleApplies]


@router.get("/admin/payment-gateway-rules/applies", response_model=GatewayRuleApplies)
def gateway_rule_applies(operator_id: UUID, purpose: Purpose | None = None,
                         user: CurrentUser = Depends(require("payments.rules")),
                         conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """What applies: for an operator (and one payment type, or all three), the rule that decides online payment in
    each city where it has a property, and the outcome. Read-only."""
    op = conn.execute("SELECT id, name FROM operators WHERE id = %s", (operator_id,)).fetchone()
    if op is None:
        raise ApiError(404, "operator_not_found")
    items = []
    for p in [purpose] if purpose else list(po.PURPOSES):
        for c in po.rules_by_city(conn, operator_id, p):
            rule = conn.execute(_RULES + " WHERE r.id = %s", (c["rule"]["id"],)).fetchone() if c["rule"] else None
            items.append({"purpose": p, "city_slug": c["city_slug"], "city_name": c["city_name"],
                          "city_name_te": c["city_name_te"], "online_allowed": rule is None or rule["online_allowed"],
                          "rule": rule})
    return {"operator_id": op["id"], "operator_name": op["name"],
            "online_paused": not flags.enabled(conn, "payments.online"), "items": items}


@router.get("/admin/payment-gateway-rules", response_model=GatewayRulePage)
def admin_gateway_rules(state: Literal["active", "ended"] = "active", page: PageParams = Depends(page_params),
                        user: CurrentUser = Depends(require("payments.rules")),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Rules that allow or stop online payment by city, owner and/or payment type. The most specific active rule
    wins: owner + type, owner, city + type, city, type, everything. Finance and platform admins."""
    scope = f"gateway_rules:{state}"
    after = decode_cursor(page.cursor, scope=scope)
    rows = conn.execute(
        _RULES + """ WHERE (r.ended_at IS NULL) = (%(st)s = 'active')
           AND (%(a)s::timestamptz IS NULL OR (r.created_at, r.id) < (%(a)s, %(i)s::uuid))
           ORDER BY r.created_at DESC, r.id DESC LIMIT %(n)s""",
        {"st": state, "a": after[0] if after else None, "i": after[1] if after else None,
         "n": page.limit + 1}).fetchall()
    return make_page(rows, page.limit, scope=scope, key=lambda r: [r["created_at"].isoformat(), str(r["id"])])


@router.post("/admin/payment-gateway-rules", status_code=201, response_model=GatewayRule)
def create_gateway_rule(body: GatewayRuleIn, user: CurrentUser = Depends(require("payments.rules")),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """A new rule (audit-logged with its reason). One active rule per scope: end the old one first."""
    note = body.reason.strip() if body.reason and body.reason.strip() else None
    if body.reason_code is None and note is None:
        raise ApiError(422, "validation_failed", "pick a reason or write one")
    if body.city_slug and body.operator_id:
        raise ApiError(422, "validation_failed", "a rule is for a city or for an owner, not both")
    if body.city_slug and not conn.execute("SELECT 1 FROM cities WHERE slug = %s", (body.city_slug,)).fetchone():
        raise ApiError(422, "validation_failed", "unknown city")
    if body.operator_id and not conn.execute("SELECT 1 FROM operators WHERE id = %s", (body.operator_id,)).fetchone():
        raise ApiError(404, "operator_not_found")
    try:
        with conn.transaction():
            row = conn.execute(
                """INSERT INTO payment_gateway_rules (city_slug, operator_id, purpose, online_allowed, reason_code,
                       reason, created_by) VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING id""",
                (body.city_slug, body.operator_id, body.purpose, body.online_allowed, body.reason_code, note,
                 user.id)).fetchone()
    except psycopg.errors.UniqueViolation:
        raise ApiError(409, "gateway_rule_exists") from None
    audit(conn, user.id, "payment_gateway_rule.create", "payment_gateway_rule", str(row["id"]),
          body.model_dump(mode="json"))
    return conn.execute(_RULES + " WHERE r.id = %s", (row["id"],)).fetchone()


@router.post("/admin/payment-gateway-rules/{rule_id}/end", response_model=GatewayRule)
def end_gateway_rule(rule_id: UUID, body: GatewayRuleEndIn, user: CurrentUser = Depends(require("payments.rules")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Ends a rule (once; audit-logged with the reason). The next most specific active rule then applies."""
    row = conn.execute(
        """UPDATE payment_gateway_rules SET ended_at = now(), ended_by = %s, end_reason = %s
           WHERE id = %s AND ended_at IS NULL RETURNING id""", (user.id, body.reason.strip(), rule_id)).fetchone()
    if row is None:
        raise ApiError(404, "gateway_rule_not_found")
    audit(conn, user.id, "payment_gateway_rule.end", "payment_gateway_rule", str(rule_id),
          {"reason": body.reason.strip()})
    return conn.execute(_RULES + " WHERE r.id = %s", (rule_id,)).fetchone()


# --- webhooks ------------------------------------------------------------------------------------

class WebhookAck(BaseModel):
    outcome: Literal["applied", "ignored", "unmatched", "refund_started", "duplicate"]


def _handle_webhook(conn: psycopg.Connection, name: str, headers: dict[str, str], body: bytes) -> dict:
    adapter = gw.provider(name)
    if adapter.name != name or not adapter.verify_webhook(headers, body):
        gw.health.record("payments", name, False, "signature_invalid")
        raise ApiError(401, "signature_invalid")
    try:
        update = adapter.parse_webhook(headers, body)
    except (ValueError, KeyError, TypeError) as e:
        raise ApiError(422, "validation_failed", "Unrecognised webhook payload") from e
    return {"outcome": pay.apply_update(conn, name, update)}


async def _webhook(request: Request, conn: psycopg.Connection, name: str) -> dict:
    body = await request.body()
    headers = {k.lower(): v for k, v in request.headers.items()}
    # psycopg is synchronous: the DB work runs in the threadpool, never on the event loop. On the loop, a second
    # webhook for the same order (Razorpay sends payment.captured and order.paid together) waits there for the
    # first one's row lock, and the whole API, health checks included, stops answering.
    return await run_in_threadpool(_handle_webhook, conn, name, headers, body)


@webhooks.post("/razorpay", response_model=WebhookAck)
async def razorpay_webhook(request: Request, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Razorpay events: payment.captured, payment.failed, order.paid, refund.processed, refund.failed."""
    return await _webhook(request, conn, "razorpay")


@webhooks.post("/cashfree", response_model=WebhookAck)
async def cashfree_webhook(request: Request, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Cashfree PG webhooks (2023-08-01): payment success/failed/user dropped, refund status."""
    return await _webhook(request, conn, "cashfree")


@webhooks.post("/simulated", response_model=WebhookAck)
async def simulated_webhook(request: Request, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The simulated gateway (development and tests only)."""
    return await _webhook(request, conn, "simulated")


# --- simulated payment page (development and tests only) ---------------------------------------------

class SimulatedOrder(BaseModel):
    reference: str
    amount_paise: int
    property: str
    purpose: Purpose
    status: OrderStatus


class SimulatedOutcomeIn(BaseModel):
    outcome: Literal["success", "failure"]
    method: Literal["upi", "card", "netbanking", "wallet"] = "upi"


def _simulated_order(conn, reference: str) -> dict:
    if settings.is_production or settings.payments_provider == "none":
        raise ApiError(404, "not_found")
    row = conn.execute(
        """SELECT o.*, p.name AS property FROM payment_orders o JOIN properties p ON p.id = o.property_id
           WHERE o.reference = %s AND o.provider = 'simulated'""", (reference,)).fetchone()
    if row is None:
        raise ApiError(404, "payment_not_found")
    return row


@router.get("/payments/simulated/{reference}", response_model=SimulatedOrder)
def simulated_order(reference: str, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    o = _simulated_order(conn, reference)
    return {**o, "purpose": str(o["purpose"]), "status": str(o["status"])}


@router.post("/payments/simulated/{reference}/complete", response_model=WebhookAck)
def simulated_complete(reference: str,
                       body: SimulatedOutcomeIn, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The simulated payment page's Pay / Fail buttons: posts a signed webhook through the real handler."""
    o = _simulated_order(conn, reference)
    event = gw.SimulatedPayments.event("payment.captured" if body.outcome == "success" else "payment.failed",
                                       reference=o["reference"], order_id=o["provider_order_id"],
                                       amount_paise=o["amount_paise"], method=body.method)
    headers = {gw.SIMULATED_SIGNATURE_HEADER: gw.SimulatedPayments.sign(event)}
    return _handle_webhook(conn, "simulated", headers, event)

