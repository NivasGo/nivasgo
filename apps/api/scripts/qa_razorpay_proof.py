"""QA only, Razorpay TEST mode: proves the real gateway path end to end (docs/runbooks/razorpay-test-mode.md).
Run by the infra.yml task `qa-razorpay-proof` on the QA box, in two steps around a headless test checkout on the runner
(scripts/qa/razorpay-test-checkout.mjs). Prints order ids, statuses and PASS/FAIL lines only: never keys, secrets,
names or phone numbers.

    python -m scripts.qa_razorpay_proof prepare            -> PROOF_ORDERS [{"name", "ref", "order"}, ...]
    python -m scripts.qa_razorpay_proof check <ref> <ref> [<ref>]  -> PASS/FAIL lines (paid, failed, booking amount)

prepare: a demo operator's Razorpay account (the linked account in QA_ROUTE_ACCOUNT_ID, or a placeholder while Route
is not switched on), then two ₹100 rent orders for one of its demo stays, made with the app's own create_order.
check: the paid one has exactly one ledger row and a receipt, the owner's transfer was tried (sent with Route; the
gateway's refusal recorded without it), the failed one changed nothing, a duplicate webhook (same event id) and a
replay under a new event id change nothing, two webhooks for the same payment sent at the same moment are both answered
while the API keeps serving /health, then a full refund is processed and reversed in the ledger. prepare also makes a
booking request for the demo tenant, accepts it (bed held) and opens its booking-amount order: check proves it is
confirmed by the payment and its owner transfer is marked to be held until move-in.
"""
import hashlib
import hmac
import json
import os
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from types import SimpleNamespace
from uuid import uuid4

import psycopg
from psycopg.rows import dict_row

from app import clock
from app import payments as pay
from app import requests as rq
from app.config import require_startup_settings, settings
from app.errors import ApiError
from app.integrations import payments as gw

AMOUNT = 10_000  # ₹100 in paise
PLACEHOLDER = "acc_QaRouteNotOn"
API = os.environ.get("PROOF_API_URL", "http://api:8000")
DEMO_TENANT_PHONE = "+919000019997"  # seed demo account (fictional number); never printed
PROOF_NOTE = "QA proof booking (test mode)"
results: list[tuple[bool, str]] = []


def guard() -> gw.RazorpayRoute:
    if settings.app_env != "staging":
        sys.exit("qa_razorpay_proof: QA (staging) only")
    if settings.payments_provider != "razorpay" or not settings.razorpay_key_id.startswith("rzp_test_"):
        sys.exit("qa_razorpay_proof: needs PAYMENTS_PROVIDER=razorpay with TEST keys (rzp_test_)")
    adapter = gw.provider("razorpay")
    if not isinstance(adapter, gw.RazorpayRoute):
        sys.exit("qa_razorpay_proof: Razorpay keys not set")
    return adapter


def check(ok: bool, what: str) -> None:
    results.append((ok, what))
    print(("PASS " if ok else "FAIL ") + what, flush=True)


def prepare(conn) -> None:
    guard()
    stay = conn.execute(
        """SELECT s.id AS stay_id, p.id AS property_id, p.operator_id FROM stays s
           JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id JOIN properties p ON p.id = r.property_id
           WHERE s.move_out_date IS NULL ORDER BY s.ref LIMIT 1""").fetchone()
    if stay is None:
        sys.exit("qa_razorpay_proof: no demo stay (run the qa-seed task first)")
    account = os.environ.get("QA_ROUTE_ACCOUNT_ID") or PLACEHOLDER
    row = conn.execute("""SELECT provider_account_id FROM payment_accounts
                          WHERE operator_id = %s AND provider = 'razorpay'""", (stay["operator_id"],)).fetchone()
    if row is None:
        conn.execute("""INSERT INTO payment_accounts (operator_id, provider, provider_account_id, status)
                        VALUES (%s, 'razorpay', %s, 'active')""", (stay["operator_id"], account))
    elif row["provider_account_id"] != account:
        sys.exit("qa_razorpay_proof: this operator already has another Razorpay account; "
                 "change it in the admin console")
    print("route account:", "linked" if account != PLACEHOLDER else "placeholder (Route not switched on)")
    orders = []
    for name in ("paid", "failed"):
        o, _ = pay.create_order(conn, purpose="rent", property_id=stay["property_id"], amount_paise=AMOUNT,
                                expires_at=clock.now(conn) + timedelta(hours=2), description="QA proof rent",
                                stay_id=stay["stay_id"])
        orders.append({"name": name, "ref": o["reference"], "order": o["provider_order_id"]})
    try:
        with conn.transaction():  # savepoint: a refused booking skips only this scenario, never the rent proof
            b = _booking_order(conn, stay)
    except ApiError as e:
        print(f"INFO booking amount: skipped ({e.code})")
        b = None
    if b:
        orders.append({"name": "booking", "ref": b["reference"], "order": b["provider_order_id"]})
    conn.commit()
    print("PROOF_ORDERS " + json.dumps(orders))  # order ids only; the runner has the key id as a masked secret


def _booking_order(conn, stay: dict) -> dict | None:
    """A booking request by the demo tenant, accepted by the operator's owner (bed held), and its booking-amount
    order, all through the app's own functions. Earlier proof bookings are cancelled first (5 open requests max)."""
    tenant = conn.execute("SELECT id FROM users WHERE phone = %s", (DEMO_TENANT_PHONE,)).fetchone()
    owner = conn.execute("""SELECT user_id FROM role_grants WHERE operator_id = %s AND role = 'owner'
                            AND revoked_at IS NULL ORDER BY granted_at LIMIT 1""", (stay["operator_id"],)).fetchone()
    if tenant:
        for old in conn.execute("""SELECT * FROM bookings WHERE tenant_user_id = %s AND note = %s
                                   AND status IN ('requested', 'accepted')""", (tenant["id"], PROOF_NOTE)).fetchall():
            rq.cancel_booking(conn, None, old, "QA proof rerun", by="system")
    # Any property of this operator with an available bed where the demo tenant has no open request of their own
    # (the seed gives the demo tenant open requests; one open request per tenant and property).
    room = tenant and conn.execute(
        """SELECT a.property_id, a.sharing, a.ac, a.attached_bath, a.monthly_rent_paise
           FROM bed_availability a JOIN properties p ON p.id = a.property_id
           WHERE p.operator_id = %s AND a.status = 'available'
             AND NOT EXISTS (SELECT 1 FROM bookings k WHERE k.tenant_user_id = %s AND k.property_id = a.property_id
                             AND k.status IN ('requested', 'accepted'))
           ORDER BY a.property_id = %s DESC, a.monthly_rent_paise LIMIT 1""",
        (stay["operator_id"], tenant["id"], stay["property_id"])).fetchone()
    if not (tenant and owner and room):
        print("INFO booking amount: skipped (no demo tenant, owner or available bed for the proof operator)")
        return None
    today = clock.now(conn).date()
    b = rq.request_booking(conn, SimpleNamespace(id=tenant["id"]), rq.BookingRequest(
        property_id=room["property_id"], sharing=room["sharing"], ac=room["ac"], attached_bath=room["attached_bath"],
        move_in_date=today + timedelta(days=7), stay_months=6, note=PROOF_NOTE, occupation=None,
        employer_or_institute=None, tenant_name="Demo Tenant", rent_paise=room["monthly_rent_paise"]))
    b = rq.accept_booking(conn, owner["user_id"], b, None)
    o, _ = pay.create_order(conn, purpose="booking_amount", property_id=room["property_id"],
                            amount_paise=b["booking_amount_paise"], expires_at=b["hold_expires_at"],
                            description="QA proof booking amount", booking_id=b["id"], payer_user_id=tenant["id"])
    return o


def _order(conn, ref: str) -> dict:
    return conn.execute("SELECT * FROM payment_orders WHERE reference = %s", (ref,)).fetchone()


_WAITS = {
    "paid": "SELECT * FROM payment_orders WHERE id = %s AND status = 'paid'",
    "transfer": """SELECT status, failure_code FROM gateway_transfers WHERE payment_order_id = %s
                   AND (status <> 'due' OR failure_code IS NOT NULL)""",
    "failed_event": "SELECT 1 FROM payment_events WHERE payment_order_id = %s AND event_type = 'payment.failed'",
    "refund_processed": "SELECT status FROM refunds WHERE payment_order_id = %s AND status = 'processed'",
}


def _wait(conn, name: str, args: tuple, seconds: int = 180):
    """Poll one of the fixed queries in _WAITS until it returns a row (webhooks arrive asynchronously)."""
    for _ in range(seconds // 5):
        conn.commit()
        row = conn.execute(_WAITS[name], args).fetchone()
        if row:
            return row
        time.sleep(5)
    return None


def _post_event(adapter: gw.RazorpayRoute, event: str, payment: dict, event_id: str) -> str:
    body = json.dumps({"entity": "event", "event": event, "contains": ["payment"],
                       "payload": {"payment": {"entity": payment}}, "created_at": int(time.time())},
                      separators=(",", ":")).encode()
    sig = hmac.new(adapter.webhook_secret.encode(), body, hashlib.sha256).hexdigest()
    headers = {"content-type": "application/json", "x-razorpay-signature": sig, "x-razorpay-event-id": event_id}
    if settings.origin_check_enabled:  # straight to the API container, as the proxy in front would send it
        headers["x-origin-auth"] = settings.origin_shared_secret
    req = urllib.request.Request(f"{API}/webhooks/razorpay", data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            status, d = r.status, json.load(r)
    except urllib.error.HTTPError as e:
        status, d = e.code, json.load(e)
    return f"{status} {d.get('outcome', d.get('code', ''))}"


def _health_ms() -> int | None:
    start = time.monotonic()
    try:
        with urllib.request.urlopen(f"{API}/health", timeout=10) as r:
            return int((time.monotonic() - start) * 1000) if r.status == 200 else None
    except OSError:
        return None


def _simultaneous(adapter: gw.RazorpayRoute, payment: dict) -> bool:
    """payment.captured and order.paid for one payment, sent together (as Razorpay does), plus /health meanwhile."""
    with ThreadPoolExecutor(max_workers=3) as ex:
        hooks = [ex.submit(_post_event, adapter, e, payment, f"qa-proof-{uuid4().hex}")
                 for e in ("payment.captured", "order.paid")]
        health = ex.submit(_health_ms)
        answers = [h.result(timeout=40) for h in hooks]
        ms = health.result(timeout=20)
    print(f"INFO simultaneous webhooks: {answers}; /health {ms} ms")
    return all(a.startswith("200") for a in answers) and ms is not None and ms < 5000


def check_booking(conn, ref: str) -> None:
    o = _order(conn, ref)
    paid = _wait(conn, "paid", (o["id"],))
    check(paid is not None, "booking amount paid and confirmed")
    if paid is None:
        return
    b = conn.execute("SELECT status FROM bookings WHERE id = %s", (o["booking_id"],)).fetchone()
    check(b is not None and b["status"] == "confirmed", f"booking confirmed by the payment ({b and b['status']})")
    t = conn.execute("SELECT status, hold_until FROM gateway_transfers WHERE payment_order_id = %s",
                     (o["id"],)).fetchone()
    check(t is not None and t["hold_until"] is not None, "owner transfer of the booking amount marked to be held "
          "until move-in (hold_until set)")
    if os.environ.get("QA_ROUTE_ACCOUNT_ID"):
        t = _wait(conn, "transfer", (o["id"],), 150)
        check(bool(t) and t["status"] == "sent", "booking amount sent to the linked account, on hold at Razorpay")
    else:
        print("INFO booking amount transfer: not sent (needs Route switched on)")


def run_checks(conn, paid_ref: str, failed_ref: str) -> None:
    adapter = guard()
    o = _order(conn, paid_ref)
    paid = _wait(conn, "paid", (o["id"],))
    check(paid is not None, "paid order confirmed (status paid)")
    if paid is None:
        return
    ev = conn.execute("""SELECT event_type, provider_event_id FROM payment_events WHERE payment_order_id = %s
                         AND outcome = 'applied' AND event_type IN ('payment.captured', 'order.paid')
                         ORDER BY id LIMIT 1""", (o["id"],)).fetchone()  # not the reconcile job's poll
    how = ev["event_type"] if ev else "none: check the dashboard webhook"
    check(ev is not None, f"confirmed by a signed Razorpay webhook ({how})")
    n = lambda: conn.execute("""SELECT count(*) AS n FROM ledger_entries WHERE payment_order_id = %s
                                AND entry_type <> 'reversal'""", (o["id"],)).fetchone()["n"]  # noqa: E731
    check(n() == 1, "exactly one ledger row for the payment")
    check(conn.execute("""SELECT 1 FROM ledger_entries le JOIN ledger_documents d ON d.ledger_entry_id = le.id
                          WHERE le.payment_order_id = %s""", (o["id"],)).fetchone() is not None, "numbered receipt")
    t = _wait(conn, "transfer", (o["id"],), 150)
    if os.environ.get("QA_ROUTE_ACCOUNT_ID"):
        check(bool(t) and t["status"] == "sent",
              f"Route transfer to the owner's linked account ({t['status'] if t else 'not tried'})")
    else:
        print(f"INFO Route transfer: {t['status'] if t else 'not tried yet'} "
              f"({(t or {}).get('failure_code') or 'no error recorded'}); needs Route switched on")

    payment = adapter._call("GET", f"/payments/{paid['provider_payment_id']}")
    if ev:
        check(_post_event(adapter, ev["event_type"], payment, ev["provider_event_id"]).endswith("duplicate"),
              "same webhook delivered again (same event id): answered duplicate")
    check(_post_event(adapter, "payment.captured", payment, f"qa-proof-{uuid4().hex}").endswith("ignored"),
          "replay under a new event id: ignored")
    check(n() == 1, "still one ledger row after the duplicates")
    check(_simultaneous(adapter, payment), "two webhooks for one payment at the same moment: both answered, "
          "/health kept answering")
    check(n() == 1, "still one ledger row after the simultaneous webhooks")

    f = _order(conn, failed_ref)
    fev = _wait(conn, "failed_event", (f["id"],), 60)
    check(fev is not None, "failed payment reached us (payment.failed webhook)")
    f = _order(conn, failed_ref)
    no_row = conn.execute("SELECT 1 FROM ledger_entries WHERE payment_order_id = %s", (f["id"],)).fetchone() is None
    check(f["status"] != "paid" and no_row, "failed payment: no ledger row, not paid")

    reason = "QA proof refund (test mode)"
    pay.start_refund(conn, paid, reason, None)
    pay.reverse_ledger_payment(conn, paid, reason, None)  # as the admin refund route does after start_refund
    conn.commit()
    ref = _wait(conn, "refund_processed", (o["id"],), 240)
    check(ref is not None, "full refund processed at Razorpay")
    check(conn.execute("""SELECT 1 FROM payment_orders WHERE id = %s AND status = 'refunded'""", (o["id"],)).fetchone()
          is not None, "order marked refunded")
    check(conn.execute("""SELECT 1 FROM ledger_entries r JOIN ledger_entries p ON p.id = r.reverses_entry_id
                          WHERE p.payment_order_id = %s AND r.entry_type = 'reversal'""",
                       (o["id"],)).fetchone() is not None, "refund reversed in the ledger (append-only reversal row)")


def main() -> None:
    require_startup_settings("qa_razorpay_proof")
    with psycopg.connect(settings.database_url, row_factory=dict_row) as conn:
        if sys.argv[1:2] == ["prepare"]:
            prepare(conn)
        elif sys.argv[1:2] == ["check"] and len(sys.argv) in (4, 5):
            run_checks(conn, sys.argv[2], sys.argv[3])
            if len(sys.argv) == 5:
                check_booking(conn, sys.argv[4])
            conn.commit()
            failed = [w for ok, w in results if not ok]
            print(f"qa_razorpay_proof: {len(results) - len(failed)} passed, {len(failed)} failed")
            sys.exit(1 if failed else 0)
        else:
            sys.exit(__doc__)


if __name__ == "__main__":
    main()
