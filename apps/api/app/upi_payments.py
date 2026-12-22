"""Pay by UPI (ADR 0034 §1): the tenant pays the owner's checked UPI ID from their own UPI app; the owner or a warden
confirms Received. NivasGo never touches the money and never calls a gateway here.

- open_order(): one open order per booking (booking amount) or per stay and payment type (rent, deposit), sent to the
  UPI ID that is active for that property now. The order points at that UPI ID row (a snapshot, migration 067), so a
  later change of UPI ID never changes where an existing payment was directed.
- say_paid(): the tenant's "I've paid" (optional 12-digit UPI reference). Nothing counts as paid yet; the owner and
  wardens are asked to check their UPI or bank app.
- mark_received(): the confirmation. The order becomes paid and goes through payments.confirm_payment(), the same
  function the gateway uses: one ledger row, receipt and notify() per payment.
- mark_not_received(): with a reason the payer is told.

The UPI ID and name appear only in the payer's own view of their order (to open their UPI app or show the QR code);
never in messages, logs, URLs, errors or audit details.
"""
from datetime import UTC, datetime, timedelta
from urllib.parse import quote
from uuid import UUID

import psycopg

from app import clock, payee
from app import pay_options as po
from app import payments as pay
from app import requests as rq
from app.auth import audit
from app.config import settings
from app.errors import ApiError
from app.money import rupees
from app.notifications.service import notify
from app.resident_accounts import email_resident

# The same thing to pay: the booking (booking amount), else the stay and payment type. Fixed text, values as parameters.
_SAME_THING = """((%(b)s::uuid IS NOT NULL AND booking_id = %(b)s)
                  OR (%(b)s::uuid IS NULL AND stay_id = %(s)s AND purpose = %(p)s::payment_purpose))"""
RENT_ORDER_DAYS = 7  # an unpaid rent/deposit order lapses after this (the tenant taps Pay again for a fresh one)
OWNER_PAYMENTS_LINK = "/owner/payments"


def upi_link(upi_id: str, upi_name: str, amount_paise: int, ref: str) -> str:
    """upi://pay link for the payer's UPI app. The amount is written from integer paise (never a float)."""
    amount = f"{amount_paise // 100}.{amount_paise % 100:02d}"
    return (f"upi://pay?pa={quote(upi_id, safe='@.-_')}&pn={quote(upi_name, safe='')}&am={amount}&cu=INR"
            f"&tn={quote(ref, safe='-')}")


def expire_unpaid_orders_to(conn: psycopg.Connection, upi_id_ids: list) -> None:
    """Orders nobody has said they paid lapse when their UPI ID is replaced: the tenant gets a fresh one for the
    current UPI ID, never an old upi:// link. Orders the tenant says are paid keep theirs (the owner checks it)."""
    if upi_id_ids:
        conn.execute("""UPDATE payment_orders SET status = 'expired' WHERE payment_method = 'upi_direct'
                        AND status = 'created' AND upi_id_id = ANY(%s::uuid[])""", ([str(i) for i in upi_id_ids],))


def view(conn: psycopg.Connection, order: dict) -> dict:
    """The payer's own view of their Pay by UPI order."""
    upi = conn.execute("SELECT upi_id, upi_name FROM operator_upi_ids WHERE id = %s", (order["upi_id_id"],)).fetchone()
    prop = conn.execute("SELECT name FROM properties WHERE id = %s", (order["property_id"],)).fetchone()
    payee_name = payee.payee_name(conn, order["property_id"])
    refund = conn.execute("SELECT ref, reason, reason_code FROM refunds WHERE payment_order_id = %s "
                          "ORDER BY created_at DESC "
                          "LIMIT 1",
                          (order["id"],)).fetchone() if str(order["status"]) == "refunded" else None
    late, late_because, booking_ref, stay_ref = False, None, None, None
    if order["booking_id"]:
        b = conn.execute("SELECT ref, status::text AS status, paid_reference FROM bookings WHERE id = %s",
                         (order["booking_id"],)).fetchone()
        booking_ref = b["ref"]
        # The owner's late list's rule: received, but holding no booking (the hold had ended, or the booking this
        # payment confirmed was cancelled since): the owner accepts again or refunds.
        late = str(order["status"]) == "paid" and not (
            b["paid_reference"] == order["ref"] and b["status"] in ("confirmed", "moved_in", "moved_out"))
        # Why: the booking was cancelled (the owner only sends it back) or the hold had ended (accept again or refund).
        late_because = ("cancelled" if b["status"] == "cancelled" else "hold_ended") if late else None
    if order["stay_id"]:
        stay_ref = conn.execute("SELECT ref FROM stays WHERE id = %s", (order["stay_id"],)).fetchone()["ref"]
    receipt = conn.execute(
        """SELECT d.number FROM ledger_entries le JOIN ledger_documents d ON d.ledger_entry_id = le.id
           WHERE le.payment_order_id = %s AND le.entry_type <> 'reversal'""", (order["id"],)).fetchone() \
        if str(order["status"]) == "paid" else None
    return {"id": order["id"], "ref": order["ref"], "purpose": str(order["purpose"]), "late": late,
            "late_because": late_because,
            "refund_escalated": late and conn.execute(
                "SELECT 1 FROM upi_refund_escalations WHERE payment_order_id = %s AND cleared_at IS NULL",
                (order["id"],)).fetchone() is not None,
            "refund_reason_code": refund["reason_code"] if refund else None,
            "refund_ref": refund["ref"] if refund else None, "refund_reason": refund["reason"] if refund else None,
            "status": str(order["status"]), "amount_paise": order["amount_paise"], "property": prop["name"],
            "payee_name": payee_name, "upi_id": upi["upi_id"], "upi_name": upi["upi_name"],
            "upi_link": upi_link(upi["upi_id"], upi["upi_name"], order["amount_paise"], order["ref"]),
            "expires_at": order["expires_at"], "tenant_says_paid_at": order["tenant_says_paid_at"],
            "not_received_reason": order["not_received_reason"],
            "not_received_reason_code": order["not_received_reason_code"], "tenant_upi_ref": order["tenant_upi_ref"],
            "booking_ref": booking_ref, "stay_ref": stay_ref, "receipt_number": receipt["number"] if receipt else None}


def open_order(conn: psycopg.Connection, *, purpose: po.Purpose, property_id: UUID, amount_paise: int,
               expires_at: datetime, payer_user_id: UUID, booking_id: UUID | None = None,
               stay_id: UUID | None = None) -> dict:
    """The payer's open Pay by UPI order for this booking (or stay and payment type), or a new one. 409
    upi_not_offered (with the reason in detail) when Pay by UPI isn't offered for it now."""
    prop = conn.execute("SELECT id, operator_id FROM properties WHERE id = %s", (property_id,)).fetchone()
    opts = po.options(conn, prop["operator_id"], property_id, purpose)
    if not opts.upi.offered:
        raise ApiError(409, "upi_not_offered", opts.upi.reason)
    if amount_paise < 100:
        raise ApiError(409, "nothing_to_pay")
    current = conn.execute(
        """SELECT * FROM payment_orders WHERE payment_method = 'upi_direct' AND status IN ('created', 'pending')
             AND """ + _SAME_THING + " FOR UPDATE",
        {"b": booking_id, "s": stay_id, "p": purpose, "id": None, "after": None}).fetchone()
    if current:
        same = (current["amount_paise"] == amount_paise and str(current["upi_id_id"]) == str(opts.upi_id["id"]))
        if same or current["status"] == "pending":
            return current  # the same PY-; once the tenant says paid, it waits for the owner whatever changed
        # The amount or the UPI ID changed before anything was paid: this order lapses and a fresh one is made.
        conn.execute("UPDATE payment_orders SET status = 'expired' WHERE id = %s", (current["id"],))
    return conn.execute(
        """INSERT INTO payment_orders (reference, operator_id, property_id, purpose, booking_id, stay_id, payer_user_id,
               amount_paise, payment_method, upi_id_id, expires_at)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, 'upi_direct', %s, %s) RETURNING *""",
        (pay.new_reference(), prop["operator_id"], property_id, purpose, booking_id, stay_id, payer_user_id,
         amount_paise, opts.upi_id["id"], expires_at)).fetchone()


def rent_expiry() -> datetime:
    return datetime.now(UTC) + timedelta(days=RENT_ORDER_DAYS)


def payer_order(conn: psycopg.Connection, payer_user_id: UUID, order_id: UUID) -> dict:
    """The caller's own Pay by UPI order, locked; anyone else's is 404."""
    row = conn.execute("""SELECT * FROM payment_orders WHERE id = %s AND payer_user_id = %s
                          AND payment_method = 'upi_direct' FOR UPDATE""", (order_id, payer_user_id)).fetchone()
    if row is None:
        raise ApiError(404, "payment_not_found")
    return row


def say_paid(conn: psycopg.Connection, order: dict, payer_name: str | None, upi_ref: str | None) -> dict:
    """The tenant's "I've paid". Asks the owner and wardens to check; nothing counts as paid yet."""
    if order["status"] not in ("created", "pending"):
        raise ApiError(409, "payment_wrong_state")
    live = conn.execute("SELECT status FROM operator_upi_ids WHERE id = %s", (order["upi_id_id"],)).fetchone()
    if order["status"] == "created" and live["status"] != "active":
        conn.execute("UPDATE payment_orders SET status = 'expired' WHERE id = %s", (order["id"],))
        raise ApiError(409, "upi_id_changed")  # tap Pay by UPI again for the owner's current UPI ID
    order = conn.execute(
        """UPDATE payment_orders SET status = 'pending', tenant_says_paid_at = coalesce(tenant_says_paid_at, now()),
               tenant_upi_ref = coalesce(%s, tenant_upi_ref) WHERE id = %s RETURNING *""",
        (upi_ref, order["id"])).fetchone()
    prop = conn.execute("SELECT name FROM properties WHERE id = %s", (order["property_id"],)).fetchone()
    rq.tell_owners(conn, order["property_id"], "upi.payment_claimed",
                   {"property": prop["name"], "name": rq.first_name(payer_name),
                    "amount": rupees(order["amount_paise"]), "ref": order["ref"],
                    "link": settings.web_base_url + OWNER_PAYMENTS_LINK},
                   dedupe=f"upi-claimed:{order['id']}")
    return order


def mark_received(conn: psycopg.Connection, order: dict, actor_id: UUID) -> tuple[dict, str]:
    """Received: the order is paid and confirmed through payments.confirm_payment(). Returns the order and the
    outcome: 'applied', or 'late' (a booking amount whose bed is no longer held: accept again or record a refund)."""
    if order["status"] not in ("created", "pending", "failed", "expired"):
        raise ApiError(409, "payment_wrong_state")
    if order["status"] in ("failed", "expired"):
        # Found later: only if no newer order for the same booking (or stay and payment type) is open or paid, so
        # one payment is never recorded twice.
        if conn.execute(
                """SELECT 1 FROM payment_orders WHERE id <> %(id)s AND created_at > %(after)s
                     AND status IN ('created', 'pending', 'paid', 'refunded') AND """ + _SAME_THING,
                {"b": order["booking_id"], "s": order["stay_id"], "p": order["purpose"], "id": order["id"],
                 "after": order["created_at"]}).fetchone():
            raise ApiError(409, "upi_payment_superseded")
    order = conn.execute(
        """UPDATE payment_orders SET status = 'paid', paid_at = now(), method = 'upi', confirmed_by = %s,
               not_received_by = NULL, not_received_reason = NULL, not_received_reason_code = NULL,
               failure_code = NULL WHERE id = %s RETURNING *""",
        (actor_id, order["id"])).fetchone()
    return order, pay.confirm_payment(conn, order)


def mark_not_received(conn: psycopg.Connection, order: dict, actor_id: UUID, *, reason: str | None = None,
                      reason_code: str | None = None) -> dict:
    """Not received, with a ready reason (stored as a code, so each reader sees it in their own language) or the
    owner's own words (stored as typed); the payer is told in their language and can report a problem with their UPI
    reference. Only once the tenant has said they paid (an order they merely opened just lapses)."""
    if order["status"] != "pending":
        raise ApiError(409, "payment_wrong_state")
    order = conn.execute(
        """UPDATE payment_orders SET status = 'failed', failure_code = 'not_received', not_received_by = %s,
               not_received_reason = %s, not_received_reason_code = %s WHERE id = %s RETURNING *""",
        (actor_id, reason, reason_code, order["id"])).fetchone()
    prop = conn.execute("SELECT name FROM properties WHERE id = %s", (order["property_id"],)).fetchone()
    link = settings.web_base_url
    if order["booking_id"]:
        booking = conn.execute("SELECT ref FROM bookings WHERE id = %s", (order["booking_id"],)).fetchone()
        link = rq.request_link(booking["ref"])
    payer = conn.execute("SELECT language FROM users WHERE id = %s", (order["payer_user_id"],)).fetchone()
    rq.send_to_user(conn, order["payer_user_id"], "upi.not_received",
                    {"property": prop["name"], "amount": rupees(order["amount_paise"]), "ref": order["ref"],
                     "reason": not_received_text(order, payer["language"] if payer else "en"), "link": link},
                    dedupe=f"upi-not-received:{order['id']}")
    if order["payer_user_id"] is None and order["stay_id"]:
        # Paid from a pay link by a resident with no NivasGo account: told on the mobile the owner recorded.
        res = conn.execute("""SELECT res.id, res.phone, res.language FROM stays s
                              JOIN residents res ON res.id = s.resident_id
                              WHERE s.id = %s""", (order["stay_id"],)).fetchone()
        lang = res["language"] or "en"

        def variables(language: str) -> dict:
            return {"property": prop["name"], "amount": rupees(order["amount_paise"]), "ref": order["ref"],
                    "reason": not_received_text(order, language), "link": link}

        notify(conn, event_key="upi.not_received", channels=["sms_dlt", "whatsapp"], language=lang,
               variables=variables(lang), to_phone=res["phone"], dedupe_key=f"upi-not-received:{order['id']}")
        email_resident(conn, res["id"], "upi.not_received", variables, dedupe=f"upi-not-received:{order['id']}:email")
    return order


# The ready Not received reasons, as the owner's sheet offers them (@nivasgo/i18n uo.nr.<code>; keep the two the same).
NOT_RECEIVED_REASONS = {
    "not_in_account": ("Amount is not in my account yet", "నా ఖాతాలో మొత్తం ఇంకా కనిపించలేదు"),
    "amount_less": ("Amount is less than {amount}", "మొత్తం {amount} కంటే తక్కువ ఉంది"),
    "note_missing": ("Note {ref} is missing", "{ref} నోట్ లేదు"),
}


def not_received_text(order: dict, language: str) -> str:
    """Why the owner said Not received, in this reader's language: the ready reason for its code, else as typed."""
    code = order["not_received_reason_code"]
    if not code:
        return order["not_received_reason"]
    en, te = NOT_RECEIVED_REASONS[code]
    return (te if language == "te" else en).format(amount=rupees(order["amount_paise"]), ref=order["ref"])


# --- after the fact (UPI direct PR 3b) --------------------------------------------------------------------------

def late_booking_order(conn: psycopg.Connection, order: dict) -> dict:
    """The booking a late, confirmed Pay by UPI booking amount belongs to (expired, never confirmed by a payment)."""
    if order["purpose"] != "booking_amount" or order["status"] != "paid":
        raise ApiError(409, "payment_wrong_state")
    booking = conn.execute("SELECT * FROM bookings WHERE id = %s FOR UPDATE", (order["booking_id"],)).fetchone()
    if booking["paid_reference"] == pay.payment_proof(order):
        raise ApiError(409, "payment_wrong_state")  # this payment already confirmed the booking: not late
    return booking


def confirm_late(conn: psycopg.Connection, order: dict, actor_id: UUID) -> dict:
    """Accept again: the late booking amount confirms the booking if its bed is still available."""
    return rq.confirm_late_booking(conn, actor_id, late_booking_order(conn, order), pay.payment_proof(order))


# Ready refund reasons for a booking amount sent back (a code; i18n uo.refund.why.<code> holds the same texts).
REFUND_REASONS = {
    "booking_cancelled": ("The booking was cancelled, so the booking amount is sent back to your UPI app",
                          "బుకింగ్ రద్దయింది, కాబట్టి బుకింగ్ మొత్తం మీ UPI యాప్‌కు తిరిగి పంపబడింది"),
    "support_recorded": ("NivasGo support confirmed the booking amount was sent back to your UPI app",
                         "బుకింగ్ మొత్తం మీ UPI యాప్‌కు తిరిగి పంపబడిందని NivasGo సపోర్ట్ నిర్ధారించింది"),
    "no_bed_held": ("No bed was held for this payment, so it is sent back to your UPI app",
                    "ఈ చెల్లింపుకు ఏ బెడ్ ఉంచబడలేదు, కాబట్టి అది మీ UPI యాప్‌కు తిరిగి పంపబడింది"),
}


def refund_reason_text(refund: dict, language: str) -> str:
    """Why it was refunded, in this reader's language: the ready reason for its code, else the owner's words."""
    code = refund.get("reason_code")
    if not code:
        return refund["reason"]
    en, te = REFUND_REASONS[code]
    return te if language == "te" else en


def record_refund(conn: psycopg.Connection, order: dict, actor_id: UUID, upi_ref: str | None, reason: str | None,
                  reason_code: str | None = None) -> dict:
    """The owner paid a Pay by UPI payment back from their own UPI app and records it (the full amount; a deposit
    returned at move-out goes through the move-out settlement instead). Rent and deposit payments get a ledger
    reversal; a booking amount may be refunded only when it didn't confirm a booking that still stands. The payer is
    told. NivasGo moves no money."""
    if order["status"] != "paid":
        raise ApiError(409, "payment_not_refundable")
    if order["purpose"] == "booking_amount":
        booking = conn.execute("SELECT * FROM bookings WHERE id = %s FOR UPDATE", (order["booking_id"],)).fetchone()
        if booking["paid_reference"] == pay.payment_proof(order) and booking["status"] in ("confirmed", "moved_in"):
            raise ApiError(409, "booking_still_confirmed")  # cancel the booking first; then record the refund
    if order["purpose"] == "deposit" and conn.execute(
            """SELECT 1 FROM stays s WHERE s.id = %(s)s AND (s.move_out_date IS NOT NULL OR EXISTS (
                   SELECT 1 FROM ledger_entries le WHERE le.stay_id = s.id
                     AND le.entry_type IN ('deposit_refund', 'deposit_deduction')))""",
            {"s": order["stay_id"]}).fetchone():
        raise ApiError(409, "payment_not_refundable", "the deposit is settled at move-out")
    if reason_code:
        reason = REFUND_REASONS[reason_code][0]  # the record (and the ledger) keep the English text
    refund = conn.execute(
        """INSERT INTO refunds (payment_order_id, amount_paise, reason, reason_code, status, created_by, payment_method,
                                upi_ref)
           VALUES (%s, %s, %s, %s, 'processed', %s, 'upi_direct', %s) RETURNING *""",
        (order["id"], order["amount_paise"], reason, reason_code, actor_id, upi_ref)).fetchone()
    conn.execute("UPDATE payment_orders SET status = 'refunded' WHERE id = %s", (order["id"],))
    # Rent and deposit always have a ledger row; a booking amount has one once the resident moved in.
    pay.reverse_ledger_payment(conn, order, reason, actor_id)
    prop = conn.execute("SELECT name FROM properties WHERE id = %s", (order["property_id"],)).fetchone()
    rq.send_to_user(conn, order["payer_user_id"], "payment.refund",
                    lambda language: {"amount": rupees(order["amount_paise"]), "property": prop["name"],
                                      "reason": refund_reason_text(refund, language)},
                    dedupe=f"upi-refund:{refund['id']}")
    return refund


def report_problem(conn: psycopg.Connection, order: dict, user_id: UUID, description: str,
                   upi_ref: str | None) -> dict:
    """The payer reports a problem with their Pay by UPI payment (e.g. paid but marked Not received). Support
    mediates and records an outcome; NivasGo can't see UPI transfers and never moves money. One open report per
    payment."""
    unpaid_open = str(order["status"]) == "created" and order["expires_at"] > datetime.now(UTC)
    if order["tenant_says_paid_at"] is None and not unpaid_open:
        raise ApiError(409, "payment_wrong_state")  # lapsed without ever being paid: nothing to look into
    row = conn.execute(
        """INSERT INTO disputes (booking_id, payment_order_id, raised_by, kind, description, upi_ref)
           VALUES (%s, %s, %s, 'upi_payment', %s, %s) ON CONFLICT DO NOTHING RETURNING id""",
        (order["booking_id"], order["id"], user_id, description, upi_ref or order["tenant_upi_ref"])).fetchone()
    if row is None:
        raise ApiError(409, "dispute_exists")
    return row


# --- refund due: reminders and escalation (Srini, 2026-12-12; migration 072) ------------------------------------------

REFUND_REMIND_DAYS = (2, 4)  # the owner is reminded on these days after the refund fell due
REFUND_ESCALATE_DAYS = 7     # then support takes it up, the tenant is told, and booking amounts go online only

# A Pay by UPI booking amount the owner confirmed that holds no booking (the owner's late list): due since it was
# received or since the booking ended, whichever is later. Fixed SQL; values as parameters.
REFUND_DUE = """
    SELECT o.id, o.ref, o.amount_paise, o.operator_id, o.property_id, o.payer_user_id, o.paid_at, p.name AS property,
           b.ref AS booking_ref, b.status::text AS booking_status,
           nullif(split_part(coalesce(u.name, ''), ' ', 1), '') AS first_name,
           greatest(o.paid_at, coalesce((SELECT max(e.at) FROM request_events e WHERE e.booking_id = b.id
                                         AND e.status IN ('cancelled', 'declined', 'expired')), o.paid_at))
               AS due_since,
           x.escalated_at, x.cleared_at
    FROM payment_orders o JOIN bookings b ON b.id = o.booking_id JOIN properties p ON p.id = o.property_id
    LEFT JOIN users u ON u.id = o.payer_user_id
    LEFT JOIN upi_refund_escalations x ON x.payment_order_id = o.id
    WHERE o.payment_method = 'upi_direct' AND o.purpose = 'booking_amount' AND o.status = 'paid'
      AND NOT (b.paid_reference IS NOT DISTINCT FROM o.ref AND b.status IN ('confirmed', 'moved_in', 'moved_out'))"""


def days_due(due_since: datetime, now: datetime) -> int:
    return max(0, int((now - due_since).total_seconds() // 86400))


def _owners(conn: psycopg.Connection, operator_id: UUID) -> list[UUID]:
    """The operator's owners: only an owner can record a refund."""
    return [r["user_id"] for r in conn.execute(
        """SELECT DISTINCT g.user_id FROM role_grants g JOIN users u ON u.id = g.user_id
           WHERE g.operator_id = %s AND g.role = 'owner' AND g.revoked_at IS NULL AND u.active""",
        (operator_id,)).fetchall()]


def refund_followups(conn: psycopg.Connection, now: datetime | None = None) -> dict[str, int]:
    """Worker, hourly; idempotent. Remind the owners of a refund due at 2 and 4 days (the latest step only, each once);
    at 7 days escalate it to support (one row per payment), tell the tenant and the owners, audit-log it."""
    now = now or clock.now(conn)  # real time, or the QA test clock
    counts = {"reminded": 0, "escalated": 0}
    link = f"{settings.web_base_url}/owner/payments/upi"
    for r in conn.execute(REFUND_DUE + " ORDER BY due_since, o.id").fetchall():
        days = days_due(r["due_since"], now)
        variables = {"property": r["property"], "name": r["first_name"] or "-", "amount": rupees(r["amount_paise"]),
                     "ref": r["ref"], "days": days, "link": link}
        if days >= REFUND_ESCALATE_DAYS:
            if r["escalated_at"] is not None:
                continue
            conn.execute("""INSERT INTO upi_refund_escalations (payment_order_id, operator_id, due_since)
                            VALUES (%s, %s, %s) ON CONFLICT (payment_order_id) DO NOTHING""",
                         (r["id"], r["operator_id"], r["due_since"]))
            rq.send_to_user(conn, r["payer_user_id"], "upi.refund_escalated",
                            {"property": r["property"], "amount": variables["amount"], "ref": r["ref"]},
                            dedupe=f"upi-refund-escalated:{r['id']}")
            for uid in _owners(conn, r["operator_id"]):
                rq.send_to_user(conn, uid, "upi.refund_escalated_owner", variables,
                                dedupe=f"upi-refund-escalated:{r['id']}:{uid}")
            audit(conn, None, "upi_refund.escalated", "payment_order", str(r["id"]),
                  {"ref": r["ref"], "amount_paise": r["amount_paise"], "days": days})
            counts["escalated"] += 1
            continue
        step = next((d for d in sorted(REFUND_REMIND_DAYS, reverse=True) if days >= d), None)
        if step is None:
            continue
        for uid in _owners(conn, r["operator_id"]):
            key = f"upi-refund-due:{r['id']}:{step}:{uid}"
            if conn.execute("SELECT 1 FROM notifications_outbox WHERE dedupe_key = %s", (key,)).fetchone():
                continue  # sent before (notify() would drop it anyway; this keeps the count honest)
            rq.send_to_user(conn, uid, "upi.refund_due", variables, dedupe=key)
            counts["reminded"] += 1
    return counts


def clear_escalation(conn: psycopg.Connection, escalation_id: UUID, actor_id: UUID, reason: str) -> dict:
    """Support clears an escalated refund (they checked it with the owner and the tenant): booking amounts by UPI may be
    offered again once no other escalation of the operator is open. If the owner never recorded the refund, clearing
    records it (RF-, recorded by NivasGo support; a ledger reversal where the payment has a ledger row; the tenant is
    told). Audit-logged by the caller."""
    row = conn.execute("SELECT * FROM upi_refund_escalations WHERE id = %s AND cleared_at IS NULL FOR UPDATE",
                       (escalation_id,)).fetchone()
    if row is None:
        raise ApiError(404, "escalation_not_found")
    order = conn.execute("SELECT * FROM payment_orders WHERE id = %s FOR UPDATE", (row["payment_order_id"],)).fetchone()
    refund = None
    if order["status"] == "paid":
        try:
            with conn.transaction():
                refund = record_refund(conn, order, actor_id, None, None, reason_code="support_recorded")
        except ApiError as e:
            if e.code != "booking_still_confirmed":
                raise
            # The late payment confirmed the booking after all: nothing to send back, so clearing only clears.
    row = conn.execute(
        """UPDATE upi_refund_escalations SET cleared_at = now(), cleared_by = %s, clear_reason = %s
           WHERE id = %s RETURNING *""", (actor_id, reason, escalation_id)).fetchone()
    return {**row, "recorded_refund_id": refund["id"] if refund else None}
