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

from app import clock, datefmt, ops
from app import requests as rq
from app.config import settings
from app.errors import ApiError
from app.integrations import payments as gw
from app.money import rupees
from app.notifications.catalog import RECEIPT_TEXT
from app.notifications.service import notify
from app.resident_accounts import email_resident

log = logging.getLogger(__name__)

# A transfer the gateway refuses is retried after 2, 4, 8 ... 128 minutes, then stopped after this many failed calls
# (about 4 hours in all) until support resumes it (migration 091). Fee look-ups and transfer calls both count. A stopped
# transfer is never looked up again, so one whose last call timed out may be at the gateway: support checks its
# transfer ref there before resuming (docs/runbooks/razorpay-test-mode.md).
TRANSFER_MAX_FAILURES = 8
TRANSFER_MAX_BACKOFF = timedelta(hours=6)


def transfer_backoff(failures: int) -> timedelta:
    """How long the worker waits after the given number of failed sends of one transfer."""
    return min(timedelta(minutes=2 ** min(failures, 20)), TRANSFER_MAX_BACKOFF)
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
    if purpose == "booking_amount" and booking_id is not None:
        b = conn.execute("SELECT move_in_date FROM bookings WHERE id = %s", (booking_id,)).fetchone()
        if po.move_in_too_far(conn, b["move_in_date"]):
            raise ApiError(409, "online_move_in_far")  # only within 30 days of the move-in (ADR 0034 D7)
    fee = platform_fee(conn, purpose, amount_paise)
    reference = new_reference()
    order = conn.execute(
        """INSERT INTO payment_orders (reference, operator_id, property_id, purpose, booking_id, stay_id,
               payer_user_id, amount_paise, platform_fee_paise, provider, payment_account_id, settle_account_id,
               expires_at)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *""",
        (reference, prop["operator_id"], property_id, purpose, booking_id, stay_id, payer_user_id, amount_paise,
         fee, adapter.name, acct["id"], acct["provider_account_id"], expires_at)).fetchone()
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
        # Expired, cancelled, or already paid by another order: the money goes straight back. It was never the
        # owner's, so no transfer is made (NivasGo bears the gateway's fee on it).
        start_refund(conn, order, "The bed was no longer held for you when this payment arrived.", None)
        return "refund_started"
    # The owner's money: the worker sends it (settle), never this webhook's transaction. A booking amount's transfer is
    # held until move-in (released then by the worker), at the latest the move-in date plus BOOKING_TRANSFER_HOLD_DAYS
    # (end of that day, IST) and never more than 40 days after payment. Rent and deposits go at once (ADR 0034 D6); on
    # a gateway that defers every transfer (release_always), their hold ends at once and the worker releases them.
    release_always = getattr(gw.provider(order["provider"]), "release_always", False)
    conn.execute(
        """INSERT INTO gateway_transfers (payment_order_id, operator_id, fee_paise, platform_fee_paise, hold_until)
           SELECT %(o)s, %(op)s, %(fee)s, %(pf)s,
                  coalesce((SELECT least(((b.move_in_date + %(days)s + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'),
                                         %(now)s::timestamptz + interval '40 days')
                            FROM bookings b WHERE b.id = %(b)s AND %(purpose)s = 'booking_amount'),
                           CASE WHEN %(always)s THEN %(now)s::timestamptz END)
           ON CONFLICT (payment_order_id) DO NOTHING""",
        {"o": order["id"], "op": order["operator_id"], "fee": u.fee_paise, "pf": order["platform_fee_paise"],
         "days": settings.booking_transfer_hold_days, "b": order["booking_id"], "purpose": order["purpose"],
         "now": clock.now(conn), "always": release_always})
    return "applied"


# --- settling with the owner (ADR 0034 §3, addendum D1-D5) -----------------------------------------------------
# Runs in the worker (`settle`), each step in its own short transactions, never inside a webhook or a request: what
# is about to be sent is committed before the gateway is called, under a reference that never changes, and a retry
# first looks for an earlier attempt. An advisory lock keeps two runs off the same transfer or owed amount.

def _hex24(value: UUID) -> str:
    return str(value).replace("-", "")[:24]


def _try_lock(conn, key: str) -> bool:
    return conn.execute("SELECT pg_try_advisory_lock(hashtextextended(%s, 0)) AS ok", (key,)).fetchone()["ok"]


def _unlock(conn, key: str) -> None:
    conn.rollback()  # everything meant to stay is committed already; an aborted transaction is cleared first
    conn.execute("SELECT pg_advisory_unlock(hashtextextended(%s, 0))", (key,))
    conn.commit()


def owner_share(order: dict, returned_paise: int) -> int:
    """Of money returned to the tenant (a refund or a lost chargeback), the part the owner pays back: the platform fee
    on it is returned by NivasGo, never borne by the owner (ADR 0034 D3, as amended). Pro rata, the platform part
    rounded up, so any paisa of rounding is NivasGo's."""
    platform_part = -(-order["platform_fee_paise"] * returned_paise // order["amount_paise"])
    return returned_paise - platform_part


def owe(conn, order: dict, returned_paise: int, *, refund_id: UUID | None = None,
        dispute_id: UUID | None = None) -> dict | None:
    """The owner owes their share of a processed refund or a lost chargeback of a payment that is theirs (it has a
    transfer), once per cause. The worker takes it back from that transfer or deducts it from their next ones.
    Never more in all, for one payment, than the owner's share of it: if the tenant got the money back twice (a refund
    still processing when a chargeback was lost), that is NivasGo's to recover, not the owner's.
    Returns the new owed row (None if nothing is owed, or it was recorded before)."""
    conn.execute("SELECT 1 FROM payment_orders WHERE id = %s FOR UPDATE", (order["id"],))  # one cause at a time
    already = conn.execute("SELECT coalesce(sum(amount_paise), 0)::bigint AS n FROM gateway_owed "
                           "WHERE payment_order_id = %s", (order["id"],)).fetchone()["n"]
    amount = min(owner_share(order, returned_paise), owner_share(order, order["amount_paise"]) - already)
    if amount <= 0:
        return None
    return conn.execute(
        """INSERT INTO gateway_owed (operator_id, payment_order_id, refund_id, dispute_id, amount_paise)
           SELECT t.operator_id, t.payment_order_id, %s, %s, %s FROM gateway_transfers t
           WHERE t.payment_order_id = %s ON CONFLICT DO NOTHING RETURNING *""",
        (refund_id, dispute_id, amount, order["id"])).fetchone()


# A refund taking the payment's held transfer back is on its way: it settles what is owed on that payment when it is
# processed, so meanwhile nothing owed on it is taken back or deducted (that would charge the owner twice).
_TAKEBACK_PENDING = """EXISTS (SELECT 1 FROM refunds r WHERE r.payment_order_id = o.payment_order_id
                                  AND r.transfer_reversed_paise > 0 AND r.status IN ('requested', 'processing'))"""

_OPEN_OWED = """
    SELECT o.id, o.amount_paise - coalesce((SELECT sum(s.amount_paise) FROM gateway_owed_settlements s
                                            WHERE s.owed_id = o.id), 0) AS open_paise
    FROM gateway_owed o"""


def _deduct_owed(conn, transfer: dict, base: int) -> int:
    """Takes what this owner owes from a transfer being planned (oldest first, in part if need be). An owed amount
    with a take-back still in progress is left to it."""
    rows = conn.execute(
        _OPEN_OWED + """ WHERE o.operator_id = %s AND NOT EXISTS (SELECT 1 FROM gateway_takeback_attempts a
                                                                 WHERE a.owed_id = o.id AND a.resolved_at IS NULL)
             AND NOT """ + _TAKEBACK_PENDING + """
           ORDER BY o.created_at, o.id""", (transfer["operator_id"],)).fetchall()
    deducted = 0
    for r in rows:
        take = min(r["open_paise"], base - deducted)
        if take <= 0:
            continue
        conn.execute("""INSERT INTO gateway_owed_settlements (owed_id, transfer_id, kind, amount_paise)
                        VALUES (%s, %s, 'deducted', %s)""", (r["id"], transfer["id"], take))
        deducted += take
    return deducted


def send_transfer(conn: psycopg.Connection, transfer_id: UUID) -> str:
    """Plans (once) and sends a due transfer: the payment minus the gateway's fee (asked for if the event didn't carry
    it; it waits until known), minus the platform fee, minus what the owner owes. Returns its status. Commits."""
    key = f"transfer:{transfer_id}"
    if not _try_lock(conn, key):
        conn.commit()
        return "due"
    try:
        t = conn.execute("SELECT * FROM gateway_transfers WHERE id = %s FOR UPDATE", (transfer_id,)).fetchone()
        if t["status"] == "due" and t["stopped_at"] is not None:
            conn.commit()
            return "stopped"
        if t["status"] != "due":
            conn.commit()
            return t["status"]
        order = conn.execute("SELECT * FROM payment_orders WHERE id = %s", (t["payment_order_id"],)).fetchone()
        if t["attempts"] == 0 and conn.execute(
                "SELECT 1 FROM refunds WHERE payment_order_id = %s AND status IN ('requested', 'processing')",
                (order["id"],)).fetchone():
            conn.commit()
            return "due"  # a refund is on its way: once processed, what is owed is deducted here instead
        adapter = gw.provider(order["provider"])
        ref = f"tr_{_hex24(t['id'])}"
        # Held at the gateway with no end date: only release_transfer ends it. A hold already over is sent unheld,
        # except on a gateway that defers every transfer (release_always): the worker releases it next.
        hold = t["hold_until"] is not None and t["hold_until"] > clock.now(conn)
        needs_release = t["hold_until"] is not None and (hold or getattr(adapter, "release_always", False))
        try:
            if t["amount_paise"] is None:
                fee = t["fee_paise"]
                if fee is None:
                    fee = gw.call(adapter, "payment_fee", lambda: adapter.payment_fee(
                        reference=order["reference"], provider_payment_id=order["provider_payment_id"]))
                    if fee is None:
                        conn.commit()
                        return "due"  # not reported yet (Cashfree: after settlement)
                base = max(0, order["amount_paise"] - fee - t["platform_fee_paise"])
                deducted = _deduct_owed(conn, t, base)
                t = conn.execute(
                    """UPDATE gateway_transfers SET fee_paise = %s, deducted_paise = %s, amount_paise = %s
                       WHERE id = %s RETURNING *""", (fee, deducted, base - deducted, t["id"])).fetchone()
            t = conn.execute("UPDATE gateway_transfers SET attempts = attempts + 1 WHERE id = %s RETURNING *",
                             (t["id"],)).fetchone()
            conn.commit()  # the plan and the attempt are kept before the gateway is called
            provider_id = f"none_{ref}" if t["amount_paise"] == 0 else None
            if provider_id is None and t["attempts"] > 1:  # an earlier attempt may have reached the gateway
                provider_id = gw.call(adapter, "find_transfer", lambda: adapter.find_transfer(
                    reference=order["reference"], provider_payment_id=order["provider_payment_id"], transfer_ref=ref))
            if provider_id is None:
                acct = settle_account(conn, order)
                provider_id = gw.call(adapter, "transfer", lambda: adapter.transfer(
                    reference=order["reference"], provider_payment_id=order["provider_payment_id"],
                    account_id=acct["provider_account_id"], amount_paise=t["amount_paise"], transfer_ref=ref,
                    hold=hold))
        except gw.PaymentProviderError as e:
            conn.rollback()
            log.warning("transfer %s not sent: %s", transfer_id, e.code)
            t = conn.execute("UPDATE gateway_transfers SET failure_code = %s, failures = failures + 1 WHERE id = %s "
                             "RETURNING failures", (e.code, transfer_id)).fetchone()
            if t["failures"] >= TRANSFER_MAX_FAILURES:
                conn.execute("UPDATE gateway_transfers SET stopped_at = now(), next_try_at = NULL WHERE id = %s",
                             (transfer_id,))
                log.error("transfer %s stopped after %s failed sends: %s (support resumes it)", transfer_id,
                          t["failures"], e.code)
                ops.ops_event("gateway_transfer_stopped", reason=e.code, failures=t["failures"])
            else:
                conn.execute("UPDATE gateway_transfers SET next_try_at = now() + %s WHERE id = %s",
                             (transfer_backoff(t["failures"]), transfer_id))
            conn.commit()
            return "due"
        # A hold that ended before the transfer went (or a transfer of nothing) needs no release.
        conn.execute("""UPDATE gateway_transfers SET status = 'sent', sent_at = now(), provider_transfer_id = %s,
                            failure_code = NULL,
                            released_at = CASE WHEN hold_until IS NOT NULL AND (NOT %s OR amount_paise = 0)
                                               THEN now() END
                        WHERE id = %s""", (provider_id, needs_release, transfer_id))
        conn.commit()
        return "sent"
    finally:
        _unlock(conn, key)


TAKEBACK_TRIES = 3


def take_back(conn: psycopg.Connection, owed_id: UUID) -> str:
    """Takes an owed amount back from the owner's sent transfer for that same payment, at most what was transferred
    less earlier take-backs. One reversal per owed amount, under a fixed reference; after a lost outcome it is looked
    up first. If the gateway can't (Cashfree, or repeated failures), the rest is deducted from the next transfers.
    Returns 'taken_back', 'not_possible', 'pending' or 'skipped'. Commits."""
    key = f"owed:{owed_id}"
    if not _try_lock(conn, key):
        conn.commit()
        return "skipped"
    try:
        row = conn.execute(
            _OPEN_OWED + """, gateway_transfers t
               WHERE o.id = %s AND t.payment_order_id = o.payment_order_id AND t.status = 'sent'""",
            (owed_id,)).fetchone()
        t = conn.execute("""SELECT t.*, t.amount_paise - coalesce((SELECT sum(s.amount_paise)
                                FROM gateway_owed_settlements s WHERE s.transfer_id = t.id
                                  AND s.kind IN ('taken_back', 'with_refund')), 0) AS reversible
                            FROM gateway_transfers t JOIN gateway_owed o ON o.payment_order_id = t.payment_order_id
                            WHERE o.id = %s AND t.status = 'sent'""", (owed_id,)).fetchone()
        attempt = conn.execute("SELECT * FROM gateway_takeback_attempts WHERE owed_id = %s FOR UPDATE",
                               (owed_id,)).fetchone()
        if row is None or t is None or (attempt and attempt["resolved_at"]):
            conn.commit()
            return "skipped"
        if attempt is None:
            amount = min(row["open_paise"], t["reversible"])
            if amount <= 0:  # nothing left to take back from this transfer: the next transfers carry it
                conn.execute(
                    """INSERT INTO gateway_takeback_attempts (owed_id, transfer_id, reversal_ref, amount_paise,
                           attempts, outcome, resolved_at) VALUES (%s, %s, %s, %s, 0, 'not_possible', now())""",
                    (owed_id, t["id"], f"rv_{_hex24(owed_id)}", row["open_paise"]))
                conn.commit()
                return "not_possible"
            attempt = conn.execute(
                """INSERT INTO gateway_takeback_attempts (owed_id, transfer_id, reversal_ref, amount_paise)
                   VALUES (%s, %s, %s, %s) RETURNING *""",
                (owed_id, t["id"], f"rv_{_hex24(owed_id)}", amount)).fetchone()
        else:
            attempt = conn.execute("""UPDATE gateway_takeback_attempts SET attempts = attempts + 1,
                                          attempted_at = now() WHERE owed_id = %s RETURNING *""",
                                   (owed_id,)).fetchone()
        conn.commit()  # the attempt is kept before the gateway is called
        order = conn.execute("SELECT provider FROM payment_orders WHERE id = %s", (t["payment_order_id"],)).fetchone()
        adapter = gw.provider(order["provider"])
        try:
            provider_id = None
            if attempt["attempts"] > 1:
                provider_id = gw.call(adapter, "find_reversal", lambda: adapter.find_reversal(
                    provider_transfer_id=t["provider_transfer_id"], reversal_ref=attempt["reversal_ref"]))
            if provider_id is None and attempt["attempts"] > TAKEBACK_TRIES:
                # Tried enough, and the last try's outcome was looked up just now and isn't there: give up, so the
                # next transfers carry it. Never given up without that look-up (a lost success would charge twice).
                conn.execute("""UPDATE gateway_takeback_attempts SET outcome = 'not_possible', resolved_at = now()
                                WHERE owed_id = %s""", (owed_id,))
                conn.commit()
                return "not_possible"
            if provider_id is None:
                provider_id = gw.call(adapter, "reverse_transfer", lambda: adapter.reverse_transfer(
                    provider_transfer_id=t["provider_transfer_id"], amount_paise=attempt["amount_paise"],
                    reversal_ref=attempt["reversal_ref"]))
        except gw.PaymentProviderError as e:
            conn.rollback()
            if e.code in ("not_supported", "not_configured"):  # this gateway can't: nothing was taken back
                conn.execute("""UPDATE gateway_takeback_attempts SET outcome = 'not_possible', resolved_at = now()
                                WHERE owed_id = %s""", (owed_id,))
                conn.commit()
                return "not_possible"  # deducted from the owner's next transfers instead
            conn.commit()
            return "pending"
        conn.execute("""INSERT INTO gateway_owed_settlements (owed_id, transfer_id, kind, amount_paise,
                            provider_reversal_id) VALUES (%s, %s, 'taken_back', %s, %s)""",
                     (owed_id, t["id"], attempt["amount_paise"], provider_id))
        conn.execute("""UPDATE gateway_takeback_attempts SET outcome = 'taken_back', resolved_at = now()
                        WHERE owed_id = %s""", (owed_id,))
        conn.commit()
        return "taken_back"
    finally:
        _unlock(conn, key)


def release_at_move_in(conn, order: dict) -> None:
    """The resident moved in: a booking amount's held transfer is released now (by the worker, within a minute)."""
    now = clock.now(conn)
    conn.execute("""UPDATE gateway_transfers SET hold_until = %s
                    WHERE payment_order_id = %s AND released_at IS NULL AND hold_until > %s""", (now, order["id"], now))


_RELEASABLE = """
    SELECT t.* FROM gateway_transfers t
    WHERE t.status = 'sent' AND t.released_at IS NULL AND t.hold_until <= %s
      -- a failed release is retried after 15 minutes, so failing ones never hold up the rest
      AND (t.release_tried_at IS NULL OR t.release_tried_at < now() - interval '15 minutes')
      -- not while any refund of it is on its way; taken back with a refund, or a refund tried to (its outcome may be
      -- lost): never released
      AND NOT EXISTS (SELECT 1 FROM refunds r WHERE r.payment_order_id = t.payment_order_id
                                                AND r.status IN ('requested', 'processing'))
      AND NOT EXISTS (SELECT 1 FROM refunds r WHERE r.payment_order_id = t.payment_order_id
                                                AND r.transfer_reversed_paise > 0)
      AND NOT EXISTS (SELECT 1 FROM refund_attempts ra WHERE ra.payment_order_id = t.payment_order_id
                                                         AND ra.transfer_reversed_paise > 0)
      -- nothing left in it (taken back in full)
      AND t.amount_paise > coalesce((SELECT sum(s.amount_paise) FROM gateway_owed_settlements s
                                     WHERE s.transfer_id = t.id AND s.kind IN ('taken_back', 'with_refund')), 0)
      -- kept while a chargeback on it is open, or while the owner owes anything on this payment: the held money
      -- covers it (on Cashfree, which can't take a split back, it stays held until the owed amount is settled)
      AND NOT EXISTS (SELECT 1 FROM payment_disputes d WHERE d.payment_order_id = t.payment_order_id
                                                         AND d.status = 'open')
      AND NOT EXISTS (SELECT 1 FROM gateway_owed o WHERE o.payment_order_id = t.payment_order_id
                        AND o.amount_paise > coalesce((SELECT sum(s.amount_paise) FROM gateway_owed_settlements s
                                                       WHERE s.owed_id = o.id), 0))"""


def release_transfer(conn: psycopg.Connection, transfer_id: UUID) -> str:
    """Tells the gateway to release a held transfer whose hold has ended. Returns 'released', 'failed' or 'skipped'.
    Repeating a release is harmless at both gateways. Commits."""
    key = f"transfer:{transfer_id}"
    if not _try_lock(conn, key):
        conn.commit()
        return "skipped"
    try:
        t = conn.execute(_RELEASABLE + " AND t.id = %s FOR UPDATE", (clock.now(conn), transfer_id)).fetchone()
        if t is None:
            conn.commit()
            return "skipped"
        order = conn.execute("SELECT * FROM payment_orders WHERE id = %s", (t["payment_order_id"],)).fetchone()
        acct = settle_account(conn, order)
        conn.commit()
        adapter = gw.provider(order["provider"])
        try:
            gw.call(adapter, "release_transfer", lambda: adapter.release_transfer(
                reference=order["reference"], provider_transfer_id=t["provider_transfer_id"],
                account_id=acct["provider_account_id"]))
        except gw.PaymentProviderError as e:
            conn.rollback()
            log.warning("transfer %s not released: %s", transfer_id, e.code)
            conn.execute("""UPDATE gateway_transfers SET release_failure_code = %s, release_tried_at = now()
                            WHERE id = %s""", (e.code, transfer_id))
            conn.commit()
            return "failed"
        conn.execute("""UPDATE gateway_transfers SET released_at = now(), release_failure_code = NULL
                        WHERE id = %s""", (transfer_id,))
        conn.commit()
        return "released"
    finally:
        _unlock(conn, key)


def settle(conn: psycopg.Connection) -> dict:
    """The worker's job (every minute): due transfers are sent, held ones whose hold ended are released, then owed
    amounts are taken back where they can be. One run at a time (a job-wide lock); safe to repeat. A database error on
    one item is logged and skipped, so it never stops the rest."""
    conn.commit()
    counts = {"transfers_sent": 0, "released": 0, "taken_back": 0}
    if not _try_lock(conn, "gateway_settle"):
        conn.commit()
        return counts
    try:
        # Not a stopped one, nor one waiting out its backoff after a failed send (migration 091).
        for t in conn.execute("""SELECT id FROM gateway_transfers WHERE status = 'due' AND stopped_at IS NULL
                                   AND (next_try_at IS NULL OR next_try_at <= now())
                                 ORDER BY created_at LIMIT 100""").fetchall():
            counts["transfers_sent"] += _safely(conn, send_transfer, t["id"]) == "sent"
        for t in conn.execute(_RELEASABLE + " ORDER BY t.release_tried_at NULLS FIRST, t.hold_until LIMIT 100",
                              (clock.now(conn),)).fetchall():
            counts["released"] += _safely(conn, release_transfer, t["id"]) == "released"
        # Held more than 7 days past the window (a refund that took it back failed, a chargeback still open, an owed
        # amount not settled): NivasGo support decides. Logged as an error every run until resolved.
        stuck = conn.execute("""SELECT count(*) AS n FROM gateway_transfers WHERE status = 'sent'
                                AND released_at IS NULL AND hold_until < %s - interval '7 days'""",
                             (clock.now(conn),)).fetchone()["n"]
        conn.commit()
        if stuck:
            log.error("gateway settle: %s transfers held more than 7 days past their window (support)", stuck)
        for o in conn.execute(
                """SELECT o.id FROM gateway_owed o
                   JOIN gateway_transfers t ON t.payment_order_id = o.payment_order_id AND t.status = 'sent'
                   WHERE o.amount_paise > coalesce((SELECT sum(s.amount_paise) FROM gateway_owed_settlements s
                                                    WHERE s.owed_id = o.id), 0)
                     AND NOT EXISTS (SELECT 1 FROM gateway_takeback_attempts a
                                     WHERE a.owed_id = o.id AND a.resolved_at IS NOT NULL)
                     AND NOT """ + _TAKEBACK_PENDING + """
                   ORDER BY o.created_at LIMIT 100""").fetchall():
            counts["taken_back"] += _safely(conn, take_back, o["id"]) == "taken_back"
    finally:
        _unlock(conn, "gateway_settle")
    return counts


def _safely(conn, step, item_id: UUID) -> str:
    try:
        return step(conn, item_id)
    except psycopg.OperationalError:
        raise  # the database is gone: the worker reconnects
    except psycopg.Error:
        log.exception("gateway settle: %s %s failed", step.__name__, item_id)
        conn.rollback()
        return "failed"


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
        """SELECT res.id AS resident_id, res.phone, res.language, res.full_name, p.name AS property, d.number,
                  d.seller_legal_name, le.stay_id,
                  (SELECT max(due.period) FROM ledger_entries due
                   WHERE due.stay_id = le.stay_id AND due.entry_type = 'rent_due'
                     AND due.period <= (le.created_at AT TIME ZONE 'Asia/Kolkata')::date) AS rent_period
           FROM ledger_entries le JOIN ledger_documents d ON d.ledger_entry_id = le.id
           JOIN stays s ON s.id = le.stay_id JOIN residents res ON res.id = s.resident_id
           JOIN properties p ON p.id = %s
           WHERE le.payment_order_id = %s AND le.entry_type <> 'reversal'""",
        (order["property_id"], order["id"])).fetchone()
    if row:
        variables = {"amount": rupees(order["amount_paise"]), "property": row["property"], "number": row["number"]}
        notify(conn, event_key="payment.receipt", channels=["sms_dlt", "whatsapp"], language=row["language"],
               variables=variables, to_phone=row["phone"], dedupe_key=f"receipt:{order['id']}")
        email_resident(conn, row["resident_id"], "payment.receipt", lambda lang: _receipt_email(conn, order, row, lang),
                       dedupe=f"receipt:{order['id']}:email")


def _receipt_email(conn, order: dict, row: dict, language: str) -> dict:
    """The emailed receipt: date paid, who paid whom, for what, how, the PY- reference and the receipt number."""
    words = RECEIPT_TEXT.get(language, RECEIPT_TEXT["en"])
    paid_at = order["paid_at"] or clock.now(conn)
    if order["purpose"] == "rent":
        month = row["rent_period"] or paid_at.astimezone(datefmt.IST).date()
        purpose = words["rent"].format(month=datefmt.month(month, language))
    else:
        purpose = words["deposit"]
    method = "upi" if order["payment_method"] != "gateway" else (order["method"] or "other")
    payee = row["seller_legal_name"] or row["property"]
    if payee != row["property"]:
        payee = f"{payee} ({row['property']})"
    return {"amount": rupees(order["amount_paise"]), "date": datefmt.full_day(paid_at, language),
            "payer": row["full_name"], "payee": payee, "purpose": purpose, "method": words.get(method, words["other"]),
            "ref": order["ref"], "number": row["number"]}


# --- refunds -------------------------------------------------------------------------------------

def start_refund(conn: psycopg.Connection, order: dict, reason: str, actor_id: UUID | None,
                 amount_paise: int | None = None) -> dict:
    """Refund of a paid order: in full, or part of a deposit (the database refuses any other part). It is paid from
    NivasGo's gateway balance; once processed, the owner owes it (settled by the worker). The gateway call is made
    now; if it fails, the refund stays 'requested' and the reconciliation job retries it. Never after a lost
    chargeback: the bank has already given that money back."""
    if order["status"] != "paid" or conn.execute(
            "SELECT 1 FROM payment_disputes WHERE payment_order_id = %s AND status = 'lost'",
            (order["id"],)).fetchone():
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


REFUSED_TAKEBACK_AFTER = timedelta(days=1)


def _no_refund_at_gateway(adapter, order: dict) -> bool:
    """Asked once more just before refunding without the take-back: a slow gateway may only now show the earlier
    refund (made with it). Anything found, or no answer, keeps the take-back (reconciliation records what is found)."""
    try:
        return not gw.call(adapter, "fetch_refunds", lambda: adapter.fetch_refunds(
            reference=order["reference"], provider_payment_id=order["provider_payment_id"]))
    except gw.PaymentProviderError:
        return False


def _note_attempt(refund_ref: str, order_id: UUID, transfer_reversed_paise: int = 0, *, replace: bool = False) -> None:
    """Commits a refund attempt BEFORE the gateway is called, on its own connection, so it survives a
    rollback of the caller's transaction. The caller's transaction marks it resolved; one left open
    means the outcome was lost, and reconciliation asks the gateway (see reconcile). It keeps what the call takes
    back from a held transfer, so a refund found later is recorded with it (never charged to the owner twice); a
    retry never changes it, unless every earlier try was proven not to have reached the gateway (see _call_refund)."""
    with psycopg.connect(settings.database_url, autocommit=True) as side:
        side.execute("""INSERT INTO refund_attempts (refund_ref, payment_order_id, transfer_reversed_paise)
                        VALUES (%s, %s, %s)
                        ON CONFLICT (refund_ref) DO UPDATE SET attempted_at = now(), resolved_at = NULL,
                            outcome = NULL,
                            transfer_reversed_paise = CASE WHEN %s AND refund_attempts.outcome = 'not_at_gateway'
                                                           THEN EXCLUDED.transfer_reversed_paise
                                                           ELSE refund_attempts.transfer_reversed_paise END""",
                     (refund_ref, order_id, transfer_reversed_paise, replace))


def _resolve_attempt(conn, refund_ref: str, outcome: str) -> None:
    conn.execute("UPDATE refund_attempts SET resolved_at = now(), outcome = %s WHERE refund_ref = %s",
                 (outcome, refund_ref))


TRANSFER_WAIT_TRIES = 3


def _held_transfer_back(conn, order: dict, refund: dict) -> int | None:
    """What this refund takes back from the payment's held transfer in the same gateway call (ADR 0034 D6), so the
    refund never comes out of NivasGo's balance: the whole transfer, for a full refund made before release. 0: none
    (not held, released, or nothing sent). None: a send is in progress, so the refund waits for it (reconcile
    retries), for at most TRANSFER_WAIT_TRIES send attempts. Waits for the worker to finish with the transfer first
    (the same lock as send and release). Held means not released: the gateway holds it until NivasGo releases it."""
    t = conn.execute("SELECT id FROM gateway_transfers WHERE payment_order_id = %s", (order["id"],)).fetchone()
    if t is None:
        return 0
    conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (f"transfer:{t['id']}",))
    t = conn.execute(
        """SELECT t.*, t.amount_paise - coalesce((SELECT sum(s.amount_paise) FROM gateway_owed_settlements s
                                                  WHERE s.transfer_id = t.id
                                                    AND s.kind IN ('taken_back', 'with_refund')), 0) AS reversible
           FROM gateway_transfers t WHERE t.id = %s FOR UPDATE""", (t["id"],)).fetchone()
    if t["hold_until"] is None or t["released_at"] is not None:
        return 0
    if t["status"] == "due":
        # Sent or not: only the transfer's next look-up can tell. If sending keeps failing, the refund stops waiting:
        # it is paid from NivasGo's balance, and if the transfer turns out to have gone, it is taken back (owed).
        # A stopped transfer (migration 091) is not being sent: the refund doesn't wait for it either.
        return None if 0 < t["attempts"] < TRANSFER_WAIT_TRIES and t["stopped_at"] is None else 0
    if refund["amount_paise"] < order["amount_paise"]:
        return 0  # only a full refund takes a transfer back with it (Razorpay refuses reverse_all on a part)
    return max(0, t["reversible"])


def settle_account(conn, order: dict) -> dict:
    """The linked account this order was made for (migration 076): never the account linked since."""
    if order.get("settle_account_id"):
        return {"provider_account_id": order["settle_account_id"]}
    return conn.execute("SELECT provider_account_id FROM payment_accounts WHERE id = %s",
                        (order["payment_account_id"],)).fetchone()


def _call_refund(conn, order: dict, refund: dict) -> dict:
    adapter = gw.provider(order["provider"])
    acct = settle_account(conn, order)
    refund_ref = f"rf_{str(refund['id']).replace('-', '')[:24]}"
    earlier = conn.execute("SELECT transfer_reversed_paise, outcome FROM refund_attempts WHERE refund_ref = %s",
                           (refund_ref,)).fetchone()
    replace = False
    if earlier is not None and earlier["transfer_reversed_paise"] > 0 and earlier["outcome"] == "not_at_gateway" \
            and refund["created_at"] < datetime.now(UTC) - REFUSED_TAKEBACK_AFTER \
            and _no_refund_at_gateway(adapter, order):
        # The gateway has refused the refund with the take-back for a day (each refusal confirmed not at the gateway):
        # the tenant isn't kept waiting. Paid from NivasGo's balance; the owner owes it, and the held transfer, still
        # held because of what is owed, is taken back by the worker.
        log.warning("refund %s: take-back refused for a day, refunding without it", refund["id"])
        back, replace = 0, True
    elif earlier is not None:
        back = earlier["transfer_reversed_paise"]  # a retry repeats the first attempt exactly (it may have gone)
    else:
        back = _held_transfer_back(conn, order, refund)
        if back is None:
            return conn.execute("""UPDATE refunds SET failure_code = 'transfer_in_progress', updated_at = now()
                                   WHERE id = %s RETURNING *""", (refund["id"],)).fetchone()
    refund = conn.execute("UPDATE refunds SET transfer_reversed_paise = %s WHERE id = %s RETURNING *",
                          (back, refund["id"])).fetchone()
    _note_attempt(refund_ref, order["id"], back, replace=replace)
    try:
        result = gw.call(adapter, "refund", lambda: adapter.refund(
            reference=order["reference"], provider_order_id=order["provider_order_id"],
            provider_payment_id=order["provider_payment_id"], amount_paise=refund["amount_paise"],
            transfer_paise=back,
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
        _refund_processed(conn, order, refund)
    return refund


def _refund_processed(conn, order: dict, refund: dict) -> None:
    """A refund the gateway has processed: a full one makes the order refunded (a part of a deposit leaves it paid),
    and the owner owes it if the payment was theirs (only now: a refund that fails is never charged to them)."""
    if refund["amount_paise"] >= order["amount_paise"]:
        conn.execute("UPDATE payment_orders SET status = 'refunded' WHERE id = %s AND status = 'paid'",
                     (order["id"],))
    owe(conn, order, refund["amount_paise"], refund_id=refund["id"])
    if refund["transfer_reversed_paise"] <= 0:
        return
    # The held transfer came back with the refund itself (at most what was still in it): that settles what is owed on
    # this payment, oldest first (this refund, or a chargeback lost meanwhile). The rest is deducted from the owner's
    # next transfers.
    t = conn.execute(
        """SELECT t.id, t.amount_paise - coalesce((SELECT sum(s.amount_paise) FROM gateway_owed_settlements s
                                                   WHERE s.transfer_id = t.id
                                                     AND s.kind IN ('taken_back', 'with_refund')), 0) AS reversible
           FROM gateway_transfers t WHERE t.payment_order_id = %s AND t.status = 'sent' FOR UPDATE""",
        (order["id"],)).fetchone()
    left = min(refund["transfer_reversed_paise"], t["reversible"]) if t else 0
    for o in conn.execute(_OPEN_OWED + " WHERE o.payment_order_id = %s ORDER BY o.created_at, o.id",
                          (order["id"],)).fetchall():
        take = min(o["open_paise"], left)
        if take <= 0:
            break
        conn.execute(
            """INSERT INTO gateway_owed_settlements (owed_id, transfer_id, kind, amount_paise, provider_reversal_id)
               VALUES (%s, %s, 'with_refund', %s, %s)""",
            (o["id"], t["id"], take, f"with_refund_{_hex24(refund['id'])}_{_hex24(o['id'])}"))
        left -= take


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
        _refund_processed(conn, order, refund)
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
    # What our own attempt for this refund took back from a held transfer (committed before the call): matched by
    # our reference when the gateway echoes it, else the order's attempt whose outcome is still unknown. A refund we
    # never attempted (made in the gateway's dashboard) took nothing back with it.
    attempt = conn.execute("SELECT transfer_reversed_paise FROM refund_attempts WHERE refund_ref = %s",
                           (gr.refund_ref,)).fetchone() if gr.refund_ref else conn.execute(
        """SELECT transfer_reversed_paise FROM refund_attempts WHERE payment_order_id = %s AND resolved_at IS NULL
           ORDER BY attempted_at DESC LIMIT 1""", (order["id"],)).fetchone()
    back = attempt["transfer_reversed_paise"] if attempt and gr.amount_paise >= order["amount_paise"] else 0
    waiting = conn.execute(
        """SELECT id FROM refunds WHERE payment_order_id = %s AND status IN ('requested', 'processing')
             AND provider_refund_id IS NULL FOR UPDATE""", (order["id"],)).fetchone()
    if waiting:
        refund = conn.execute("""UPDATE refunds SET provider_refund_id = %s, status = %s, failure_code = NULL,
                                     transfer_reversed_paise = greatest(transfer_reversed_paise, %s),
                                     updated_at = now() WHERE id = %s RETURNING *""",
                              (gr.provider_refund_id, gr.status, back, waiting["id"])).fetchone()
    elif gr.status == "failed":
        return False
    else:
        refund = conn.execute(
            """INSERT INTO refunds (payment_order_id, amount_paise, reason, status, provider_refund_id,
                   transfer_reversed_paise)
               VALUES (%s, %s, %s, %s, %s, %s) ON CONFLICT DO NOTHING RETURNING *""",
            (order["id"], gr.amount_paise, GATEWAY_REFUND_REASON, gr.status, gr.provider_refund_id,
             back)).fetchone()
        if refund is None:
            return False  # another refund of ours already covers this order
        if gr.amount_paise >= order["amount_paise"]:  # a part of a deposit is recorded by the move-out, not here
            reverse_ledger_payment(conn, order, GATEWAY_REFUND_REASON, None)
        _send_refund_notice(conn, order, GATEWAY_REFUND_REASON, gr.amount_paise)
        conn.execute("""INSERT INTO audit_log (actor_id, action, entity, entity_id, detail)
                        VALUES (NULL, 'payment.refund_recorded', 'payment_order', %s, '{}')""", (str(order["id"]),))
        log.warning("refund %s found at the gateway for order %s and recorded", refund["id"], order["id"])
    if gr.status == "processed":
        _refund_processed(conn, order, refund)
    return True


def _send_refund_notice(conn, order: dict, reason: str, amount_paise: int | None = None) -> None:
    """To the payer's account; a pay link has none, so then to the resident's phone (like the receipt)."""
    p = conn.execute("SELECT name FROM properties WHERE id = %s", (order["property_id"],)).fetchone()
    variables = {"amount": rupees(amount_paise or order["amount_paise"]), "property": p["name"], "reason": reason}
    if order["payer_user_id"] is not None:
        rq._send(conn, order["payer_user_id"], "payment.refund", variables, dedupe=f"refund:{order['id']}")
        return
    res = conn.execute("""SELECT res.id, res.phone, res.language FROM stays s
                          JOIN residents res ON res.id = s.resident_id
                          WHERE s.id = %s""", (order["stay_id"],)).fetchone() if order["stay_id"] else None
    if res:
        notify(conn, event_key="payment.refund", channels=["sms_dlt", "whatsapp"], language=res["language"],
               variables=variables, to_phone=res["phone"], dedupe_key=f"refund:{order['id']}")
        email_resident(conn, res["id"], "payment.refund", variables, dedupe=f"refund:{order['id']}:email")


# --- gateway chargebacks (ADR 0034 §6) --------------------------------------------------------------------------

CHARGEBACK_REASON = "Chargeback lost at the payment gateway"


def _apply_dispute(conn, order: dict, u: gw.PaymentUpdate) -> str:
    """A chargeback: stored and moved forward only (open -> won | lost | closed). Opened: the owners are told (they
    answer through NivasGo support with their proof). Lost: the owner owes the amount (taken back from the transfer or
    their next ones by the worker), a rent or deposit payment is reversed in the ledger, and the owners are told.
    Audit-logged."""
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
        # What was already refunded to the tenant isn't charged again: NivasGo contests that part with the refund.
        refunded = conn.execute("""SELECT coalesce(sum(amount_paise), 0)::bigint AS n FROM refunds
                                   WHERE payment_order_id = %s AND status = 'processed'""",
                                (order["id"],)).fetchone()["n"]
        if d["amount_paise"] > refunded:
            owe(conn, order, d["amount_paise"] - refunded, dispute_id=d["id"])
        if refunded == 0 and (order["purpose"] != "booking_amount" or conn.execute(
                "SELECT 1 FROM ledger_entries WHERE payment_order_id = %s", (order["id"],)).fetchone()):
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
        release_at_move_in(conn, order)
    elif booking.get("paid_reference"):  # marked received by the owner (paid to the PG directly)
        conn.execute(
            """INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, method, external_ref, reason, created_by)
               VALUES (%s, 'payment', %s, 'other', %s, 'Booking amount', %s)""",
            (stay_id, booking["booking_amount_paise"], booking["ref"], actor_id))  # BK-: readable on the receipt


# --- pay links -----------------------------------------------------------------------------------

def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def create_link(conn: psycopg.Connection, *, stay_id: UUID, purpose: Literal["rent", "deposit"],
                amount_paise: int, actor_id: UUID | None) -> tuple[dict, str]:
    """A new pay link for this stay; earlier active links for the same purpose are cancelled."""
    conn.execute("UPDATE payment_links SET status = 'cancelled' WHERE stay_id = %s AND purpose = %s "
                 "AND status = 'active'", (stay_id, purpose))
    token = secrets.token_urlsafe(16)
    link = conn.execute(
        """INSERT INTO payment_links (token_hash, stay_id, purpose, amount_paise, expires_at, created_by)
           VALUES (%s, %s, %s, %s, now() + make_interval(days => %s), %s) RETURNING *""",
        (token_hash(token), stay_id, purpose, amount_paise, settings.pay_link_days, actor_id)).fetchone()
    # The page (web, or the app when installed) opens in the language the resident chose at move-in.
    lang = conn.execute("""SELECT res.language FROM stays s JOIN residents res ON res.id = s.resident_id
                           WHERE s.id = %s""", (stay_id,)).fetchone()["language"] or "en"
    return link, f"{settings.web_base_url}/pay/{token}?lang={lang}"


def link_by_token(conn: psycopg.Connection, token: str, *, lock: bool = False) -> dict:
    if not (16 <= len(token) <= 64):
        raise ApiError(404, "pay_link_not_found")
    row = conn.execute(
        f"""SELECT l.*, p.id AS property_id, p.name AS property, p.operator_id,
                   coalesce(o.legal_name, o.name) AS payee_name,
                   s.move_out_date,
                   res.phone AS resident_phone, res.id AS resident_id
            FROM payment_links l JOIN stays s ON s.id = l.stay_id JOIN beds b ON b.id = s.bed_id
            JOIN rooms r ON r.id = b.room_id JOIN properties p ON p.id = r.property_id
            JOIN operators o ON o.id = p.operator_id JOIN residents res ON res.id = s.resident_id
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
    counts = {"checked": 0, "applied": 0, "expired": 0, "refunds_recorded": 0, "refunds_retried": 0,
              "refunds_settled": 0}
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
                 -- not while an earlier attempt's outcome is unknown (the gateway couldn't be asked above)
                 AND NOT EXISTS (SELECT 1 FROM refund_attempts a WHERE a.resolved_at IS NULL
                                   AND a.refund_ref = 'rf_' || left(replace(r.id::text, '-', ''), 24))
               ORDER BY r.created_at LIMIT 50""", (older_than,)).fetchall():
        order = conn.execute("SELECT * FROM payment_orders WHERE id = %s", (refund["payment_order_id"],)).fetchone()
        _call_refund(conn, order, refund)
        counts["refunds_retried"] += 1
    conn.commit()
    counts["refunds_settled"] = _settle_processing_refunds(conn, older_than)
    return counts


def _settle_processing_refunds(conn: psycopg.Connection, older_than: timedelta) -> int:
    """Refunds the gateway accepted but hasn't finished: ask it for the outcome instead of relying only on the
    refund.processed / refund.failed webhook. The same changes the webhook makes (_apply_refund_update); a webhook
    that arrives afterwards finds nothing waiting and is ignored. Locks the order, then the refund (the webhook's
    order), and re-reads the refund under the lock so one settled meanwhile is skipped."""
    settled = 0
    due = conn.execute(
        """SELECT id, payment_order_id FROM refunds WHERE status = 'processing' AND provider_refund_id IS NOT NULL
             AND updated_at < now() - %s AND created_at > now() - interval '30 days'
           ORDER BY updated_at LIMIT 50""", (older_than,)).fetchall()
    conn.commit()
    for cand in due:
        order = conn.execute("SELECT * FROM payment_orders WHERE id = %s FOR UPDATE",
                             (cand["payment_order_id"],)).fetchone()
        refund = conn.execute("SELECT * FROM refunds WHERE id = %s AND status = 'processing' FOR UPDATE",
                              (cand["id"],)).fetchone()
        if order is None or refund is None:
            conn.commit()
            continue
        adapter = gw.provider(order["provider"])
        try:
            found = gw.call(adapter, "fetch_refunds", lambda a=adapter, o=order: a.fetch_refunds(
                reference=o["reference"], provider_payment_id=o["provider_payment_id"]))
        except gw.PaymentProviderError:
            conn.commit()
            continue
        ours = f"rf_{str(refund['id']).replace('-', '')[:24]}"
        gr = next((g for g in found if g.provider_refund_id == refund["provider_refund_id"]
                   or (g.refund_ref and g.refund_ref == ours)), None)
        if gr is None or gr.status == "processing":
            # Not done yet: ask again after `older_than`, not on every run; a week stuck is worth a look.
            if refund["created_at"] < datetime.now(UTC) - timedelta(days=7):
                log.warning("refund %s still processing at the gateway after 7 days", refund["id"])
            conn.execute("UPDATE refunds SET updated_at = now() WHERE id = %s", (refund["id"],))
        elif gr.status == "processed":
            refund = conn.execute("""UPDATE refunds SET status = 'processed', updated_at = now()
                                     WHERE id = %s AND status = 'processing' RETURNING *""", (refund["id"],)).fetchone()
            _refund_processed(conn, order, refund)
            settled += 1
        else:
            conn.execute("""UPDATE refunds SET status = 'failed', failure_code = 'gateway_failed', updated_at = now()
                            WHERE id = %s AND status = 'processing'""", (refund["id"],))
            settled += 1
        conn.commit()
    return settled
