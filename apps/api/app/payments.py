"""Online payments (docs/adr/0019): orders, webhook application, refunds, pay links, reconciliation.

Rules:
- A gateway webhook is applied only after its signature is verified, and at most once
  (payment_events is unique per provider event id; effects are idempotent as well).
- The ledger is the only record of what a resident owes or paid; a paid rent/deposit order adds
  exactly one ledger row (unique per order). Booking amounts enter the ledger at move-in, as a
  payment against rent (they are "adjusted against your first month's rent").
- A payment that arrives for a booking that is no longer held is refunded in full automatically.
- The owner pays the gateway fee, never the tenant (ADR 0034 §3, PR 6): after capture the owner's account gets the
  amount minus the fee the gateway actually charged (and minus any fee still to recover); the fee shows in the
  owner's money book. A refund first takes the money back from the owner's transfer; what can't be taken back (the
  fee the gateway keeps) is recovered from the owner's next transfer. NivasGo never funds a refund or a chargeback.
  A payment refunded before its transfer was sent (a late booking amount) is never transferred.
"""
import hashlib
import logging
import secrets
from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import UUID

import psycopg
from psycopg.types.json import Json

from app import requests as rq
from app.config import settings
from app.errors import ApiError
from app.integrations import payments as gw
from app.money import rupees
from app.notifications.service import notify

log = logging.getLogger(__name__)
Purpose = Literal["booking_amount", "rent", "deposit"]
LEDGER_METHOD = {"upi": "upi", "card": "card", "netbanking": "netbanking", "wallet": "wallet", "other": "other"}


def new_reference() -> str:
    return f"ng_{secrets.token_hex(12)}"


# --- accounts and fees ---------------------------------------------------------------------------

def payment_account(conn: psycopg.Connection, operator_id: UUID, provider_name: str) -> dict | None:
    """The operator's active account at this gateway. The simulated gateway opens one on demand."""
    row = conn.execute("SELECT * FROM payment_accounts WHERE operator_id = %s AND provider = %s",
                       (operator_id, provider_name)).fetchone()
    if row is None and provider_name == "simulated" and not settings.is_production:
        row = conn.execute(
            """INSERT INTO payment_accounts (operator_id, provider, provider_account_id, status)
               VALUES (%s, 'simulated', %s, 'active') ON CONFLICT DO NOTHING RETURNING *""",
            (operator_id, f"sim_acc_{str(operator_id).replace('-', '')[:20]}")).fetchone()
    return row if row and row["status"] == "active" else None


def online_status(conn: psycopg.Connection, operator_id: UUID) -> dict:
    """What the apps show: can this operator take online payments now, and if not, why."""
    adapter = gw.provider()
    if adapter.name == "none":
        return {"available": False, "provider": None, "reason": "not_configured"}
    acct = payment_account(conn, operator_id, adapter.name)
    if acct is None:
        pending = conn.execute("SELECT status FROM payment_accounts WHERE operator_id = %s AND provider = %s",
                               (operator_id, adapter.name)).fetchone()
        return {"available": False, "provider": adapter.name,
                "reason": "account_pending" if pending else "no_account"}
    return {"available": True, "provider": adapter.name, "reason": None}


def platform_fee(conn: psycopg.Connection, purpose: Purpose, amount_paise: int) -> int:
    s = conn.execute("SELECT * FROM platform_fee_settings").fetchone()
    if not s or not s["enabled"] or purpose not in s["applies_to"] or s["fee_bps"] == 0:
        return 0
    return (amount_paise * s["fee_bps"] + 5_000) // 10_000  # integer rounding, half up


# --- orders --------------------------------------------------------------------------------------

def create_order(conn: psycopg.Connection, *, purpose: Purpose, property_id: UUID, amount_paise: int,
                 expires_at: datetime, description: str, booking_id: UUID | None = None,
                 stay_id: UUID | None = None, payer_user_id: UUID | None = None,
                 customer_phone: str | None = None) -> tuple[dict, gw.Checkout]:
    adapter = gw.provider()
    prop = conn.execute("SELECT id, operator_id, name FROM properties WHERE id = %s", (property_id,)).fetchone()
    acct = payment_account(conn, prop["operator_id"], adapter.name) if adapter.name != "none" else None
    if acct is None:
        raise ApiError(409, "online_payments_unavailable")
    from app import pay_options as po  # here: pay_options imports this module
    rule = po.gateway_rule(conn, prop["operator_id"], property_id, purpose)
    if rule is not None and not rule["online_allowed"]:
        raise ApiError(409, "online_payments_unavailable")  # an admin rule stops online payment here (ADR 0034 §2)
    fee = platform_fee(conn, purpose, amount_paise)
    reference = new_reference()
    order = conn.execute(
        """INSERT INTO payment_orders (reference, operator_id, property_id, purpose, booking_id, stay_id,
               payer_user_id, amount_paise, platform_fee_paise, provider, payment_account_id, expires_at)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *""",
        (reference, prop["operator_id"], property_id, purpose, booking_id, stay_id, payer_user_id, amount_paise,
         fee, adapter.name, acct["id"], expires_at)).fetchone()
    req = gw.OrderRequest(
        reference=reference, amount_paise=amount_paise, transfer_paise=amount_paise - fee,
        account_id=acct["provider_account_id"], purpose=purpose, description=description,
        customer_id=f"ng_{hashlib.sha256(str(payer_user_id or stay_id).encode()).hexdigest()[:20]}",
        customer_phone=customer_phone, return_url=f"{settings.web_base_url}/payment/{reference}")
    try:
        checkout = gw.call(adapter, "create_order", lambda: adapter.create_order(req))
    except gw.PaymentProviderError:
        raise ApiError(503, "payments_unavailable") from None
    order = conn.execute("UPDATE payment_orders SET provider_order_id = %s WHERE id = %s RETURNING *",
                         (checkout.provider_order_id, order["id"])).fetchone()
    return order, checkout


def payment_start(order: dict, start: gw.Checkout) -> dict:
    return {"reference": order["reference"], "provider": start.provider, "amount_paise": order["amount_paise"],
            "expires_at": order["expires_at"], "gateway": start.data}


# --- applying gateway updates --------------------------------------------------------------------

def _find_order(conn, u: gw.PaymentUpdate) -> dict | None:
    if u.reference:
        row = conn.execute("SELECT * FROM payment_orders WHERE reference = %s FOR UPDATE", (u.reference,)).fetchone()
        if row:
            return row
    if u.provider_order_id:
        row = conn.execute("SELECT * FROM payment_orders WHERE provider_order_id = %s FOR UPDATE",
                           (u.provider_order_id,)).fetchone()
        if row:
            return row
    if u.provider_payment_id:
        return conn.execute("SELECT * FROM payment_orders WHERE provider_payment_id = %s FOR UPDATE",
                            (u.provider_payment_id,)).fetchone()
    return None


def apply_update(conn: psycopg.Connection, provider_name: str, u: gw.PaymentUpdate) -> str:
    """Applies one verified gateway update. Returns the outcome (also stored in payment_events).
    A repeated event id returns 'duplicate' and changes nothing."""
    if conn.execute("SELECT 1 FROM payment_events WHERE provider = %s AND provider_event_id = %s",
                    (provider_name, u.event_id)).fetchone():
        return "duplicate"
    order = _find_order(conn, u)
    if order is None or order["provider"] != provider_name:
        outcome = "unmatched"
    elif u.status == "paid":
        outcome = _apply_paid(conn, order, u)
    elif u.status == "failed":
        cur = conn.execute("""UPDATE payment_orders SET status = 'failed', failure_code = %s
                              WHERE id = %s AND status IN ('created', 'pending')""",
                           (u.failure_code or "payment_failed", order["id"]))
        outcome = "applied" if cur.rowcount else "ignored"
    elif u.status == "pending":
        cur = conn.execute("UPDATE payment_orders SET status = 'pending' WHERE id = %s AND status = 'created'",
                           (order["id"],))
        outcome = "applied" if cur.rowcount else "ignored"
    elif u.status in ("refund_processed", "refund_failed"):
        outcome = _apply_refund_update(conn, order, u)
    elif u.status == "dispute":
        outcome = _apply_dispute(conn, order, u)
    else:
        outcome = "ignored"
    conn.execute(
        """INSERT INTO payment_events (provider, provider_event_id, event_type, payment_order_id,
               provider_payment_id, amount_paise, outcome) VALUES (%s,%s,%s,%s,%s,%s,%s)""",
        (provider_name, u.event_id, u.event_type, order["id"] if order else None, u.provider_payment_id,
         u.amount_paise, outcome))
    return outcome


def _apply_paid(conn, order: dict, u: gw.PaymentUpdate) -> str:
    if order["status"] in ("paid", "refunded"):
        return "ignored"  # already applied (a replay with a new event id, or a poll)
    if u.amount_paise != order["amount_paise"] or not u.provider_payment_id:
        log.error("payment amount mismatch on order %s (expected %s)", order["id"], order["amount_paise"])
        return "ignored"
    order = conn.execute(
        """UPDATE payment_orders SET status = 'paid', provider_payment_id = %s, method = %s, paid_at = now(),
               failure_code = NULL WHERE id = %s RETURNING *""",
        (u.provider_payment_id, u.method or "other", order["id"])).fetchone()
    if confirm_payment(conn, order) == "late":
        # Expired, cancelled, or already paid by another order: the money goes straight back (never transferred).
        start_refund(conn, order, "The bed was no longer held for you when this payment arrived.", None)
        return "refund_started"
    transfer = conn.execute(
        """INSERT INTO gateway_transfers (payment_order_id, operator_id, fee_paise, platform_fee_paise)
           VALUES (%s, %s, %s, %s) ON CONFLICT (payment_order_id) DO NOTHING RETURNING *""",
        (order["id"], order["operator_id"], u.fee_paise, order["platform_fee_paise"])).fetchone()
    if transfer:
        send_transfer(conn, transfer)  # a failure leaves it due; reconciliation retries
    return "applied"


# --- the transfer to the owner, after capture (ADR 0034 §3) ----------------------------------------------------

def _transfer_ref(transfer: dict) -> str:
    return f"tr_{str(transfer['id']).replace('-', '')[:24]}"


def send_transfer(conn: psycopg.Connection, transfer: dict) -> dict:
    """Sends a due transfer: the amount minus the gateway's fee (asked for when the event didn't carry it), the
    platform fee, any refund made before it was sent, and fees still to recover from this owner (oldest first).
    Idempotent at the gateway: an earlier attempt whose outcome was lost is found by its reference first."""
    transfer = conn.execute("SELECT * FROM gateway_transfers WHERE id = %s FOR UPDATE", (transfer["id"],)).fetchone()
    if transfer["status"] != "due":
        return transfer
    order = conn.execute("SELECT * FROM payment_orders WHERE id = %s", (transfer["payment_order_id"],)).fetchone()
    adapter = gw.provider(order["provider"])
    refunded = conn.execute("SELECT coalesce(sum(amount_paise), 0)::bigint AS n FROM refunds "
                            "WHERE payment_order_id = %s AND status <> 'failed'", (order["id"],)).fetchone()["n"]
    if refunded >= order["amount_paise"]:
        return conn.execute("UPDATE gateway_transfers SET status = 'not_sent' WHERE id = %s RETURNING *",
                            (transfer["id"],)).fetchone()
    fee = transfer["fee_paise"]
    try:
        if fee is None:
            fee = gw.call(adapter, "payment_fee", lambda: adapter.payment_fee(
                reference=order["reference"], provider_payment_id=order["provider_payment_id"]))
            if fee is None:
                return transfer  # not reported yet (Cashfree: after settlement); reconciliation asks again
        base = order["amount_paise"] - refunded - fee - transfer["platform_fee_paise"]
        owed = conn.execute(
            """SELECT * FROM gateway_fee_recoveries WHERE operator_id = %s AND recovered_in IS NULL
               ORDER BY created_at, id FOR UPDATE""", (order["operator_id"],)).fetchall()
        taken, recovered = [], 0
        for r in owed:
            if recovered + r["amount_paise"] > base:
                break
            taken.append(r)
            recovered += r["amount_paise"]
        amount = base - recovered
        ref = _transfer_ref(transfer)
        acct = conn.execute("SELECT provider_account_id FROM payment_accounts WHERE id = %s",
                            (order["payment_account_id"],)).fetchone()
        provider_id = None
        if transfer["attempts"] > 0:  # an earlier attempt may have reached the gateway
            provider_id = gw.call(adapter, "find_transfer", lambda: adapter.find_transfer(
                reference=order["reference"], provider_payment_id=order["provider_payment_id"], transfer_ref=ref))
        conn.execute("UPDATE gateway_transfers SET attempts = attempts + 1, fee_paise = %s WHERE id = %s",
                     (fee, transfer["id"]))
        if provider_id is None and amount > 0:
            provider_id = gw.call(adapter, "transfer", lambda: adapter.transfer(
                reference=order["reference"], provider_payment_id=order["provider_payment_id"],
                account_id=acct["provider_account_id"], amount_paise=amount, transfer_ref=ref))
    except gw.PaymentProviderError as e:
        log.warning("transfer %s not sent: %s", transfer["id"], e.code)
        return conn.execute("UPDATE gateway_transfers SET failure_code = %s WHERE id = %s RETURNING *",
                            (e.code, transfer["id"])).fetchone()
    transfer = conn.execute(
        """UPDATE gateway_transfers SET status = 'sent', sent_at = now(), provider_transfer_id = %s, fee_paise = %s,
               recovered_paise = %s, amount_paise = %s, failure_code = NULL WHERE id = %s RETURNING *""",
        (provider_id or f"none_{ref}", fee, recovered, amount, transfer["id"])).fetchone()
    for r in taken:
        conn.execute("UPDATE gateway_fee_recoveries SET recovered_in = %s WHERE id = %s", (transfer["id"], r["id"]))
    return transfer


def _take_back(conn, order: dict, amount_paise: int, *, refund_id: UUID | None = None,
               dispute_id: UUID | None = None, reversal_ref: str) -> int:
    """Takes up to `amount_paise` back from the owner's sent transfer for this order (a refund or a lost chargeback).
    What can't be taken back (more than was transferred: the fee the gateway keeps) is owed by the owner and recovered
    from their next transfer. Returns the amount taken back now (for Cashfree, inside the refund itself)."""
    transfer = conn.execute("SELECT * FROM gateway_transfers WHERE payment_order_id = %s FOR UPDATE",
                            (order["id"],)).fetchone()
    if transfer is None or transfer["status"] != "sent":
        return 0  # not transferred: the money is still at the gateway, nothing to take back or recover
    back = conn.execute("SELECT coalesce(sum(amount_paise), 0)::bigint AS n FROM gateway_transfer_reversals "
                        "WHERE transfer_id = %s", (transfer["id"],)).fetchone()["n"]
    take = min(amount_paise, transfer["amount_paise"] - back)
    if take > 0:
        adapter = gw.provider(order["provider"])
        if adapter.reverses_in_refund and refund_id:
            provider_id = f"in_refund_{reversal_ref}"
        else:
            try:
                provider_id = gw.call(adapter, "reverse_transfer", lambda: adapter.reverse_transfer(
                    provider_transfer_id=transfer["provider_transfer_id"], amount_paise=take,
                    reversal_ref=reversal_ref))
            except gw.PaymentProviderError:
                take, provider_id = 0, None  # all of it is recovered from the next transfers instead
        if take > 0:
            conn.execute(
                """INSERT INTO gateway_transfer_reversals (transfer_id, refund_id, dispute_id, amount_paise,
                       provider_reversal_id) VALUES (%s, %s, %s, %s, %s)""",
                (transfer["id"], refund_id, dispute_id, take, provider_id))
    if amount_paise - max(take, 0) > 0:
        conn.execute("""INSERT INTO gateway_fee_recoveries (operator_id, payment_order_id, amount_paise)
                        VALUES (%s, %s, %s)""", (order["operator_id"], order["id"], amount_paise - max(take, 0)))
    return max(take, 0)


def confirming_order(conn, booking: dict, *, lock: bool = False) -> dict | None:
    """The paid order that confirmed this booking (its proof is bookings.paid_reference). A booking can have another
    paid order, e.g. a late Pay by UPI payment the owner confirmed after the hold ended; that one isn't it."""
    for order in conn.execute("SELECT * FROM payment_orders WHERE booking_id = %s AND status = 'paid' ORDER BY paid_at"
                              + (" FOR UPDATE" if lock else ""), (booking["id"],)).fetchall():
        if booking.get("paid_reference") and payment_proof(order) == booking["paid_reference"]:
            return order
    return None


def payment_proof(order: dict) -> str:
    """What the ledger and the booking record as proof: the gateway's payment id, or the PY- reference of a Pay by
    UPI order the owner confirmed (unique either way)."""
    return order["provider_payment_id"] if order["payment_method"] == "gateway" else order["ref"]


def confirm_payment(conn, order: dict) -> str:
    """The one confirmation for both ways to pay (ADR 0034 §1), on an order just marked paid: the booking is
    confirmed, or the rent/deposit gets its single ledger row (unique per order) and numbered receipt, and the payer
    is told. Returns 'applied', or 'late' for a booking amount whose bed is no longer held (the caller decides: the
    gateway refunds at once; for Pay by UPI the owner accepts again or records a refund)."""
    if order["purpose"] == "booking_amount":
        booking = conn.execute("SELECT * FROM bookings WHERE id = %s FOR UPDATE", (order["booking_id"],)).fetchone()
        if booking["status"] != "accepted":
            return "late"
        rq.confirm_booking(conn, order["payer_user_id"], booking, payment_proof(order))
        return "applied"

    entry_type = "payment" if order["purpose"] == "rent" else "deposit_received"
    conn.execute(
        """INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, method, external_ref, payment_order_id)
           VALUES (%s, %s, %s, %s, %s, %s) ON CONFLICT DO NOTHING""",
        (order["stay_id"], entry_type, order["amount_paise"], LEDGER_METHOD[order["method"]],
         payment_proof(order), order["id"]))
    # The link this order came from is paid; a deposit paid any way (e.g. by UPI) also fulfils the owner's open
    # deposit request for the stay, so it can't be paid twice.
    conn.execute("""UPDATE payment_links SET status = 'paid' WHERE status = 'active' AND (payment_order_id = %(o)s
                      OR (%(p)s = 'deposit' AND purpose = 'deposit' AND stay_id = %(s)s))""",
                 {"o": order["id"], "p": order["purpose"], "s": order["stay_id"]})
    _send_receipt(conn, order)
    return "applied"


def _send_receipt(conn, order: dict) -> None:
    row = conn.execute(
        """SELECT res.phone, res.language, p.name AS property, d.number
           FROM ledger_entries le JOIN ledger_documents d ON d.ledger_entry_id = le.id
           JOIN stays s ON s.id = le.stay_id JOIN residents res ON res.id = s.resident_id
           JOIN properties p ON p.id = %s
           WHERE le.payment_order_id = %s AND le.entry_type <> 'reversal'""",
        (order["property_id"], order["id"])).fetchone()
    if row:
        notify(conn, event_key="payment.receipt", channels=["sms_dlt", "whatsapp"], language=row["language"],
               variables={"amount": rupees(order["amount_paise"]), "property": row["property"],
                          "number": row["number"]},
               to_phone=row["phone"], dedupe_key=f"receipt:{order['id']}")


# --- refunds -------------------------------------------------------------------------------------

def start_refund(conn: psycopg.Connection, order: dict, reason: str, actor_id: UUID | None,
                 amount_paise: int | None = None) -> dict:
    """Refund of a paid order: in full, or part of a deposit (the database refuses any other part). The money is first
    taken back from the owner's transfer; the gateway call is made now; if it fails, the refund stays 'requested' and
    the reconciliation job retries it."""
    if order["status"] != "paid":
        raise ApiError(409, "payment_not_refundable")
    if order["payment_method"] != "gateway":
        raise ApiError(409, "upi_refund_by_owner")  # the owner paid back from their own UPI app; never the gateway
    amount = amount_paise or order["amount_paise"]
    if not 0 < amount <= order["amount_paise"] or (amount < order["amount_paise"] and order["purpose"] != "deposit"):
        raise ApiError(422, "refund_amount_invalid")
    refund = conn.execute(
        """INSERT INTO refunds (payment_order_id, amount_paise, reason, created_by)
           VALUES (%s, %s, %s, %s) ON CONFLICT DO NOTHING RETURNING *""",
        (order["id"], amount, reason, actor_id)).fetchone()
    if refund is None:
        raise ApiError(409, "refund_exists")
    _send_refund_notice(conn, order, reason, amount)
    return _call_refund(conn, order, refund)


def _note_attempt(refund_ref: str, order_id: UUID) -> None:
    """Commits a refund attempt BEFORE the gateway is called, on its own connection, so it survives a
    rollback of the caller's transaction. The caller's transaction marks it resolved; one left open
    means the outcome was lost, and reconciliation asks the gateway (see reconcile)."""
    with psycopg.connect(settings.database_url, autocommit=True) as side:
        side.execute("""INSERT INTO refund_attempts (refund_ref, payment_order_id) VALUES (%s, %s)
                        ON CONFLICT (refund_ref) DO UPDATE SET attempted_at = now(), resolved_at = NULL,
                            outcome = NULL""", (refund_ref, order_id))


def _resolve_attempt(conn, refund_ref: str, outcome: str) -> None:
    conn.execute("UPDATE refund_attempts SET resolved_at = now(), outcome = %s WHERE refund_ref = %s",
                 (outcome, refund_ref))


def _call_refund(conn, order: dict, refund: dict) -> dict:
    adapter = gw.provider(order["provider"])
    acct = conn.execute("SELECT provider_account_id FROM payment_accounts WHERE id = %s",
                        (order["payment_account_id"],)).fetchone()
    refund_ref = f"rf_{str(refund['id']).replace('-', '')[:24]}"
    taken = conn.execute("SELECT amount_paise FROM gateway_transfer_reversals WHERE refund_id = %s",
                         (refund["id"],)).fetchone()
    taken = taken["amount_paise"] if taken else _take_back(conn, order, refund["amount_paise"],
                                                           refund_id=refund["id"], reversal_ref=refund_ref)
    _note_attempt(refund_ref, order["id"])
    try:
        result = gw.call(adapter, "refund", lambda: adapter.refund(
            reference=order["reference"], provider_order_id=order["provider_order_id"],
            provider_payment_id=order["provider_payment_id"], amount_paise=refund["amount_paise"],
            transfer_paise=taken if adapter.reverses_in_refund else 0,
            account_id=acct["provider_account_id"], refund_ref=refund_ref, reason=refund["reason"]))
    except gw.PaymentProviderError as e:
        # The attempt stays open: after a timeout the gateway may still have refunded.
        log.warning("refund %s not started: %s", refund["id"], e.code)
        return conn.execute("UPDATE refunds SET failure_code = %s, updated_at = now() WHERE id = %s RETURNING *",
                            (e.code, refund["id"])).fetchone()
    _resolve_attempt(conn, refund_ref, "sent")
    refund = conn.execute(
        """UPDATE refunds SET provider_refund_id = %s, status = %s, failure_code = NULL, updated_at = now()
           WHERE id = %s RETURNING *""", (result.provider_refund_id, result.status, refund["id"])).fetchone()
    if result.status == "processed":
        _mark_refunded(conn, order, refund)
    return refund


def _mark_refunded(conn, order: dict, refund: dict) -> None:
    """A processed refund: a full one makes the order refunded (a part of a deposit leaves it paid)."""
    if refund["amount_paise"] >= order["amount_paise"]:
        conn.execute("UPDATE payment_orders SET status = 'refunded' WHERE id = %s AND status = 'paid'",
                     (order["id"],))


def _apply_refund_update(conn, order: dict, u: gw.PaymentUpdate) -> str:
    refund = conn.execute(
        """SELECT * FROM refunds WHERE payment_order_id = %s AND status IN ('requested', 'processing')
           ORDER BY created_at DESC LIMIT 1 FOR UPDATE""", (order["id"],)).fetchone()
    if refund is None:
        # No refund of ours is waiting: if one was made at the gateway (our transaction rolled back
        # after the call, or a refund from the gateway's dashboard), record it.
        if u.status == "refund_processed" and u.provider_refund_id and record_gateway_refund(
                conn, order, gw.GatewayRefund(u.provider_refund_id, u.amount_paise or order["amount_paise"],
                                              "processed")):
            return "applied"
        return "ignored"
    if u.status == "refund_processed":
        conn.execute("""UPDATE refunds SET status = 'processed', provider_refund_id = coalesce(provider_refund_id, %s),
                        updated_at = now() WHERE id = %s""", (u.provider_refund_id, refund["id"]))
        _mark_refunded(conn, order, refund)
    else:
        conn.execute("UPDATE refunds SET status = 'failed', failure_code = 'gateway_failed', updated_at = now() "
                     "WHERE id = %s", (refund["id"],))
    return "applied"


GATEWAY_REFUND_REASON = "Refund made at the payment gateway, recorded by reconciliation."


def reverse_ledger_payment(conn, order: dict, reason: str, actor_id: UUID | None) -> None:
    """Rent/deposit orders: a refund reverses the ledger payment (append-only; a reversal entry)."""
    entry = conn.execute("SELECT id FROM ledger_entries WHERE payment_order_id = %s AND entry_type <> 'reversal'",
                         (order["id"],)).fetchone()
    if entry and not conn.execute("SELECT 1 FROM ledger_entries WHERE reverses_entry_id = %s",
                                  (entry["id"],)).fetchone():
        conn.execute(
            """INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, reason, reverses_entry_id, created_by)
               SELECT stay_id, 'reversal', amount_paise, %s, id, %s FROM ledger_entries WHERE id = %s""",
            (f"Refunded: {reason}", actor_id, entry["id"]))


def record_gateway_refund(conn, order: dict, gr: gw.GatewayRefund) -> bool:
    """Brings our records in line with a refund the gateway has made. Returns True if anything changed.
    A refund of ours still waiting for its gateway id takes this one; otherwise a refund row is added
    (with the ledger reversal and the tenant's notice that the lost transaction would have made)."""
    if conn.execute("SELECT 1 FROM refunds WHERE provider_refund_id = %s", (gr.provider_refund_id,)).fetchone():
        return False
    waiting = conn.execute(
        """SELECT id FROM refunds WHERE payment_order_id = %s AND status IN ('requested', 'processing')
             AND provider_refund_id IS NULL FOR UPDATE""", (order["id"],)).fetchone()
    if waiting:
        conn.execute("""UPDATE refunds SET provider_refund_id = %s, status = %s, failure_code = NULL,
                            updated_at = now() WHERE id = %s""", (gr.provider_refund_id, gr.status, waiting["id"]))
    elif gr.status == "failed":
        return False
    else:
        added = conn.execute(
            """INSERT INTO refunds (payment_order_id, amount_paise, reason, status, provider_refund_id)
               VALUES (%s, %s, %s, %s, %s) ON CONFLICT DO NOTHING RETURNING id""",
            (order["id"], gr.amount_paise, GATEWAY_REFUND_REASON, gr.status, gr.provider_refund_id)).fetchone()
        if added is None:
            return False  # another refund of ours already covers this order
        reverse_ledger_payment(conn, order, GATEWAY_REFUND_REASON, None)
        _send_refund_notice(conn, order, GATEWAY_REFUND_REASON)
        conn.execute("""INSERT INTO audit_log (actor_id, action, entity, entity_id, detail)
                        VALUES (NULL, 'payment.refund_recorded', 'payment_order', %s, '{}')""", (str(order["id"]),))
        log.warning("refund %s found at the gateway for order %s and recorded", added["id"], order["id"])
    if gr.status == "processed" and gr.amount_paise >= order["amount_paise"]:
        conn.execute("UPDATE payment_orders SET status = 'refunded' WHERE id = %s AND status = 'paid'",
                     (order["id"],))
    return True


def _send_refund_notice(conn, order: dict, reason: str, amount_paise: int | None = None) -> None:
    """To the payer's account; a pay link has none, so then to the resident's phone (like the receipt)."""
    p = conn.execute("SELECT name FROM properties WHERE id = %s", (order["property_id"],)).fetchone()
    variables = {"amount": rupees(amount_paise or order["amount_paise"]), "property": p["name"], "reason": reason}
    if order["payer_user_id"] is not None:
        rq._send(conn, order["payer_user_id"], "payment.refund", variables, dedupe=f"refund:{order['id']}")
        return
    res = conn.execute("""SELECT res.phone, res.language FROM stays s JOIN residents res ON res.id = s.resident_id
                          WHERE s.id = %s""", (order["stay_id"],)).fetchone() if order["stay_id"] else None
    if res:
        notify(conn, event_key="payment.refund", channels=["sms_dlt", "whatsapp"], language=res["language"],
               variables=variables, to_phone=res["phone"], dedupe_key=f"refund:{order['id']}")


# --- gateway chargebacks (ADR 0034 §6) --------------------------------------------------------------------------

CHARGEBACK_REASON = "Chargeback lost at the payment gateway"


def _apply_dispute(conn, order: dict, u: gw.PaymentUpdate) -> str:
    """A chargeback: stored and moved forward only (open -> won | lost | closed). Opened: the owners are told (they
    answer through NivasGo support with their proof). Lost: the money is taken back from the owner's transfer (the
    rest recovered from their next transfers), a rent or deposit payment is reversed in the ledger, and the owners are
    told. Audit-logged."""
    if not u.provider_dispute_id or u.dispute_status is None:
        return "ignored"
    d = conn.execute("SELECT * FROM payment_disputes WHERE provider_dispute_id = %s FOR UPDATE",
                     (u.provider_dispute_id,)).fetchone()
    if d is None:
        d = conn.execute(
            """INSERT INTO payment_disputes (payment_order_id, provider_dispute_id, amount_paise, reason_code, status,
                   respond_by) VALUES (%s, %s, %s, %s, 'open', to_timestamp(%s)) RETURNING *""",
            (order["id"], u.provider_dispute_id, u.amount_paise or order["amount_paise"], u.dispute_reason,
             u.respond_by)).fetchone()
        prop = conn.execute("SELECT name FROM properties WHERE id = %s", (order["property_id"],)).fetchone()
        rq.tell_owners(conn, order["property_id"], "payment.chargeback",
                       {"property": prop["name"], "amount": rupees(d["amount_paise"]), "ref": order["ref"]},
                       dedupe=f"chargeback:{d['id']}")
        _audit(conn, "payment.chargeback_opened", order, {"amount_paise": d["amount_paise"]})
    if u.dispute_status == "open" or d["status"] != "open":
        return "applied" if u.dispute_status == "open" else "ignored"
    conn.execute("UPDATE payment_disputes SET status = %s, updated_at = now() WHERE id = %s",
                 (u.dispute_status, d["id"]))
    _audit(conn, f"payment.chargeback_{u.dispute_status}", order, {"amount_paise": d["amount_paise"]})
    if u.dispute_status == "lost":
        _take_back(conn, order, d["amount_paise"], dispute_id=d["id"], reversal_ref=f"cb_{str(d['id'])[:8]}")
        if order["purpose"] != "booking_amount" or conn.execute(
                "SELECT 1 FROM ledger_entries WHERE payment_order_id = %s", (order["id"],)).fetchone():
            reverse_ledger_payment(conn, order, CHARGEBACK_REASON, None)
        prop = conn.execute("SELECT name FROM properties WHERE id = %s", (order["property_id"],)).fetchone()
        rq.tell_owners(conn, order["property_id"], "payment.chargeback_lost",
                       {"property": prop["name"], "amount": rupees(d["amount_paise"]), "ref": order["ref"]},
                       dedupe=f"chargeback-lost:{d['id']}")
    return "applied"


def _audit(conn, action: str, order: dict, detail: dict) -> None:
    conn.execute("""INSERT INTO audit_log (actor_id, action, entity, entity_id, detail)
                    VALUES (NULL, %s, 'payment_order', %s, %s::jsonb)""",
                 (action, str(order["id"]), Json({"ref": order["ref"], **detail})))


def on_booking_closed(conn: psycopg.Connection, booking_id: UUID, by: Literal["owner", "tenant", "system"],
                      actor_id: UUID | None) -> None:
    """A confirmed (paid) booking was cancelled: refund the booking amount, unless the tenant cancelled
    and BOOKING_REFUND_ON_TENANT_CANCEL=none."""
    booking = conn.execute("SELECT * FROM bookings WHERE id = %s", (booking_id,)).fetchone()
    order = confirming_order(conn, booking, lock=True)
    if order is None or (by == "tenant" and settings.booking_refund_on_tenant_cancel == "none"):
        return
    if order["payment_method"] != "gateway":
        return  # paid by UPI to the owner: the owner records the refund they make (UPI PR 3b)
    reason = ("The owner cancelled your booking." if by == "owner" else "You cancelled your booking.")
    start_refund(conn, order, reason, actor_id)


TenantCancelMoney = Literal["refund_online", "owner_refunds_upi", "owner_refunds_direct", "not_refunded"]


def if_tenant_cancels(conn: psycopg.Connection, booking: dict) -> TenantCancelMoney | None:
    """What happens to money paid for this open booking if its tenant cancels now (the same rules as
    on_booking_closed): refund_online (gateway, refunded automatically), owner_refunds_upi (paid, or said paid, by
    UPI to the owner: the owner sends it back and records the refund), owner_refunds_direct (the owner marked it
    received: settle with the owner), not_refunded (BOOKING_REFUND_ON_TENANT_CANCEL=none). None: nothing paid."""
    if str(booking["status"]) not in ("requested", "accepted", "confirmed"):
        return None
    kept = settings.booking_refund_on_tenant_cancel == "none"
    order = confirming_order(conn, booking)
    if order:
        return "not_refunded" if kept else "refund_online" if order["payment_method"] == "gateway" \
            else "owner_refunds_upi"
    if booking.get("paid_reference"):
        return "not_refunded" if kept else "owner_refunds_direct"
    said_paid = conn.execute("SELECT 1 FROM payment_orders WHERE booking_id = %s AND payment_method = 'upi_direct' "
                             "AND status = 'pending'", (booking["id"],)).fetchone()
    return "owner_refunds_upi" if said_paid else None  # if it reaches the owner, it is late: they send it back


# --- booking amount at move-in -------------------------------------------------------------------

def credit_booking_amount(conn: psycopg.Connection, booking: dict, stay_id: UUID, actor_id: UUID) -> None:
    """The booking amount counts as rent already paid (it is adjusted against the first month)."""
    if booking["booking_amount_paise"] <= 0:
        return
    order = confirming_order(conn, booking)
    if order:
        conn.execute(
            """INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, method, external_ref, payment_order_id,
                   reason, created_by)
               VALUES (%s, 'payment', %s, %s, %s, %s, 'Booking amount', %s)""",
            (stay_id, order["amount_paise"], LEDGER_METHOD[order["method"]], payment_proof(order),
             order["id"], actor_id))
    elif booking.get("paid_reference"):  # marked received by the owner (paid to the PG directly)
        conn.execute(
            """INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, method, external_ref, reason, created_by)
               VALUES (%s, 'payment', %s, 'other', %s, 'Booking amount', %s)""",
            (stay_id, booking["booking_amount_paise"], booking["ref"], actor_id))  # BK-: readable on the receipt


# --- pay links -----------------------------------------------------------------------------------

def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def create_link(conn: psycopg.Connection, *, stay_id: UUID, purpose: Literal["rent", "deposit"],
                amount_paise: int, actor_id: UUID) -> tuple[dict, str]:
    """A new pay link for this stay; earlier active links for the same purpose are cancelled."""
    conn.execute("UPDATE payment_links SET status = 'cancelled' WHERE stay_id = %s AND purpose = %s "
                 "AND status = 'active'", (stay_id, purpose))
    token = secrets.token_urlsafe(16)
    link = conn.execute(
        """INSERT INTO payment_links (token_hash, stay_id, purpose, amount_paise, expires_at, created_by)
           VALUES (%s, %s, %s, %s, now() + make_interval(days => %s), %s) RETURNING *""",
        (token_hash(token), stay_id, purpose, amount_paise, settings.pay_link_days, actor_id)).fetchone()
    return link, f"{settings.web_base_url}/pay/{token}"


def link_by_token(conn: psycopg.Connection, token: str, *, lock: bool = False) -> dict:
    if not (16 <= len(token) <= 64):
        raise ApiError(404, "pay_link_not_found")
    row = conn.execute(
        f"""SELECT l.*, p.id AS property_id, p.name AS property, p.operator_id, s.move_out_date,
                   res.phone AS resident_phone
            FROM payment_links l JOIN stays s ON s.id = l.stay_id JOIN beds b ON b.id = s.bed_id
            JOIN rooms r ON r.id = b.room_id JOIN properties p ON p.id = r.property_id
            JOIN residents res ON res.id = s.resident_id
            WHERE l.token_hash = %s {'FOR UPDATE OF l' if lock else ''}""", (token_hash(token),)).fetchone()
    if row is None:
        raise ApiError(404, "pay_link_not_found")
    if row["status"] == "active" and row["expires_at"] < datetime.now(UTC):
        row["status"] = "expired"
    return row


# --- reconciliation (worker) ---------------------------------------------------------------------

def reconcile(conn: psycopg.Connection, *, older_than: timedelta = timedelta(minutes=5)) -> dict:
    """Catches up on missed webhooks, expires stale orders and links, retries refunds that did not
    reach the gateway. Safe to run repeatedly; every change goes through apply_update."""
    counts = {"checked": 0, "applied": 0, "expired": 0, "refunds_recorded": 0, "refunds_retried": 0}
    stale = conn.execute(
        """SELECT * FROM payment_orders WHERE status IN ('created', 'pending') AND provider_order_id IS NOT NULL
             AND created_at < now() - %s AND created_at > now() - interval '3 days'
           ORDER BY created_at LIMIT 200""", (older_than,)).fetchall()
    for order in stale:
        adapter = gw.provider(order["provider"])
        try:
            updates = gw.call(adapter, "fetch_status",
                              lambda a=adapter, o=order: a.fetch_status(o["reference"], o["provider_order_id"]))
        except gw.PaymentProviderError:
            continue
        counts["checked"] += 1
        for u in sorted(updates, key=lambda x: x.status != "paid"):  # a success wins over earlier failures
            u.reference = u.reference or order["reference"]
            if apply_update(conn, order["provider"], u) in ("applied", "refund_started"):
                counts["applied"] += 1
        conn.commit()
    # A Pay by UPI order the tenant says they paid waits for the owner's Received / Not received; it never expires.
    cur = conn.execute("""UPDATE payment_orders SET status = 'expired'
                          WHERE status IN ('created', 'pending') AND expires_at < now() - interval '30 minutes'
                            AND (payment_method = 'gateway' OR status = 'created')""")
    counts["expired"] = cur.rowcount
    conn.execute("UPDATE payment_links SET status = 'expired' WHERE status = 'active' AND expires_at < now()")
    # Refund attempts whose outcome was never recorded (our transaction rolled back after the
    # gateway call, or the call timed out): ask the gateway what it actually did.
    for attempt in conn.execute(
            """SELECT * FROM refund_attempts WHERE resolved_at IS NULL AND attempted_at < now() - %s
               ORDER BY attempted_at LIMIT 50 FOR UPDATE SKIP LOCKED""", (older_than,)).fetchall():
        order = conn.execute("SELECT * FROM payment_orders WHERE id = %s FOR UPDATE",
                             (attempt["payment_order_id"],)).fetchone()
        if order is None:
            _resolve_attempt(conn, attempt["refund_ref"], "order_missing")
            continue
        adapter = gw.provider(order["provider"])
        try:
            found = gw.call(adapter, "fetch_refunds", lambda a=adapter, o=order: a.fetch_refunds(
                reference=o["reference"], provider_payment_id=o["provider_payment_id"]))
        except gw.PaymentProviderError:
            continue
        recorded = sum(record_gateway_refund(conn, order, gr) for gr in found)
        counts["refunds_recorded"] += recorded
        _resolve_attempt(conn, attempt["refund_ref"],
                         "recorded" if recorded else "matched" if found else "not_at_gateway")
    conn.commit()
    for refund in conn.execute(
            """SELECT r.* FROM refunds r WHERE r.status = 'requested' AND r.created_at < now() - %s
               ORDER BY r.created_at LIMIT 50""", (older_than,)).fetchall():
        order = conn.execute("SELECT * FROM payment_orders WHERE id = %s", (refund["payment_order_id"],)).fetchone()
        _call_refund(conn, order, refund)
        counts["refunds_retried"] += 1
    conn.commit()
    # Transfers to owners still due (the fee not reported yet, or the gateway call failed).
    counts["transfers_sent"] = 0
    for transfer in conn.execute(
            """SELECT * FROM gateway_transfers WHERE status = 'due' AND created_at < now() - %s
               ORDER BY created_at LIMIT 50""", (older_than,)).fetchall():
        if send_transfer(conn, transfer)["status"] == "sent":
            counts["transfers_sent"] += 1
        conn.commit()
    return counts
