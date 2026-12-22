"""Phase 6: online payments (simulated gateway end to end; Razorpay/Cashfree adapters without network)."""
import base64
import hashlib
import hmac
import json
from datetime import date, timedelta
from decimal import Decimal

import psycopg
import pytest
from psycopg.rows import dict_row

from app import payments as pay
from app.config import Settings, check_production_settings, settings
from app.integrations import payments as gw
from tests.conftest import TEST_DSN, make_user, resident
from tests.test_bookings import booking_body


@pytest.fixture()
def pg(client, db, world, girls_pg):
    pid = girls_pg["property"]["id"]
    client.post(f"/v1/properties/{pid}/vacancy/confirm", headers=world["owner"]["h"])
    tenant = make_user(db, "+919000300001", "Priya Reddy", [("tenant", None)])
    return {"id": pid, "tenant": tenant, **girls_pg}


def accepted_booking(client, world, pg) -> dict:
    t = pg["tenant"]
    b = client.post("/v1/bookings", headers=t["h"], json=booking_body(pg)).json()
    bed = client.get(f"/v1/owner/bookings/{b['id']}/beds", headers=world["owner"]["h"]).json()[0]["bed_id"]
    r = client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=world["owner"]["h"], json={"bed_id": bed})
    assert r.status_code == 200, r.text
    return {**b, "bed_id": bed}


def complete(client, reference, outcome="success"):
    r = client.post(f"/v1/payments/simulated/{reference}/complete", json={"outcome": outcome})
    assert r.status_code == 200, r.text
    return r.json()["outcome"]


def outbox(db, event_key):
    return db.execute("SELECT to_address, variables FROM notifications_outbox WHERE event_key = %s ORDER BY id",
                      (event_key,)).fetchall()


def moved_in(client, world, pg, phone="+919000400001", bed_index=0) -> str:
    r = client.post("/v1/stays/move-in", headers=world["owner"]["h"],
                    json={"bed_id": pg["r102"]["beds"][bed_index]["id"], "resident": resident(phone=phone),
                          "move_in_date": str(date.today().replace(day=1))})
    assert r.status_code == 201, r.text
    return r.json()["id"]


# --- booking amount ------------------------------------------------------------------------------

def test_booking_amount_paid_online_confirms_the_booking_once(client, db, world, pg):
    t = pg["tenant"]
    b = client.post("/v1/bookings", headers=t["h"], json=booking_body(pg)).json()
    assert client.post(f"/v1/bookings/{b['id']}/pay", headers=t["h"]).json()["code"] == "booking_not_payable"

    t2 = make_user(db, "+919000300002", "Kavya Rao", [("tenant", None)])
    b = accepted_booking(client, world, {**pg, "tenant": t2})
    h2 = t2["h"]
    mine = client.get("/v1/me/bookings", headers=h2).json()["items"][0]
    assert mine["status"] == "accepted" and mine["pay_online"] is True and mine["payment_status"] is None

    r = client.post(f"/v1/bookings/{b['id']}/pay", headers=h2)
    assert r.status_code == 200, r.text
    co = r.json()
    assert co["provider"] == "simulated" and co["amount_paise"] == mine["booking_amount_paise"]
    assert co["gateway"]["url"].endswith(f"/pay/simulated/{co['reference']}")
    # The return page reads the status by reference alone: no personal data in it.
    public = client.get(f"/v1/payments/{co['reference']}")
    assert public.json()["status"] == "created" and "Kavya" not in public.text and "+91" not in public.text
    assert client.get("/v1/payments/ng_" + "0" * 24).status_code == 404

    assert complete(client, co["reference"]) == "applied"
    status = client.get(f"/v1/payments/{co['reference']}", headers=h2).json()
    assert status["status"] == "paid" and status["purpose"] == "booking_amount"
    mine = client.get("/v1/me/bookings", headers=h2).json()["items"][0]
    assert mine["status"] == "confirmed" and mine["payment_status"] == "paid" and mine["pay_online"] is False
    paid_ref = db.execute("SELECT paid_reference FROM bookings WHERE id = %s", (b["id"],)).fetchone()[0]
    assert paid_ref.startswith("sim_pay_")
    # Paying again is refused; a second success on the old order changes nothing.
    assert client.post(f"/v1/bookings/{b['id']}/pay", headers=h2).json()["code"] == "booking_not_payable"
    assert complete(client, co["reference"]) == "ignored"
    assert db.execute("SELECT count(*) FROM payment_events WHERE outcome = 'applied'").fetchone()[0] == 1


def test_webhook_signature_replay_and_amount_checks(client, db, world, pg):
    b = accepted_booking(client, world, pg)
    co = client.post(f"/v1/bookings/{b['id']}/pay", headers=pg["tenant"]["h"]).json()
    order = db.execute("SELECT provider_order_id, amount_paise FROM payment_orders WHERE reference = %s",
                       (co["reference"],)).fetchone()
    body = gw.SimulatedPayments.event("payment.captured", reference=co["reference"], order_id=order[0],
                                      amount_paise=order[1])
    bad = client.post("/webhooks/simulated", content=body, headers={gw.SIMULATED_SIGNATURE_HEADER: "0" * 64})
    assert bad.status_code == 401 and bad.json()["code"] == "signature_invalid"
    assert db.execute("SELECT status FROM payment_orders WHERE reference = %s", (co["reference"],)).fetchone()[0] \
        == "created"

    wrong = gw.SimulatedPayments.event("payment.captured", reference=co["reference"], order_id=order[0],
                                       amount_paise=order[1] - 100)
    r = client.post("/webhooks/simulated", content=wrong,
                    headers={gw.SIMULATED_SIGNATURE_HEADER: gw.SimulatedPayments.sign(wrong)})
    assert r.json()["outcome"] == "ignored"  # amount mismatch is never applied

    sig = {gw.SIMULATED_SIGNATURE_HEADER: gw.SimulatedPayments.sign(body)}
    assert client.post("/webhooks/simulated", content=body, headers=sig).json()["outcome"] == "applied"
    assert client.post("/webhooks/simulated", content=body, headers=sig).json()["outcome"] == "duplicate"
    unknown = gw.SimulatedPayments.event("payment.captured", reference="ng_" + "0" * 24, order_id="x",
                                         amount_paise=100)
    r = client.post("/webhooks/simulated", content=unknown,
                    headers={gw.SIMULATED_SIGNATURE_HEADER: gw.SimulatedPayments.sign(unknown)})
    assert r.json()["outcome"] == "unmatched"
    with pytest.raises(psycopg.errors.CheckViolation):  # a paid order cannot go back
        db.execute("UPDATE payment_orders SET status = 'created' WHERE reference = %s", (co["reference"],))


def test_failed_payment_then_retry_succeeds(client, db, world, pg):
    b = accepted_booking(client, world, pg)
    h = pg["tenant"]["h"]
    first = client.post(f"/v1/bookings/{b['id']}/pay", headers=h).json()
    assert complete(client, first["reference"], "failure") == "applied"
    assert client.get(f"/v1/payments/{first['reference']}", headers=h).json()["status"] == "failed"
    second = client.post(f"/v1/bookings/{b['id']}/pay", headers=h).json()
    assert second["reference"] != first["reference"]
    assert complete(client, second["reference"]) == "applied"
    assert client.get("/v1/me/bookings", headers=h).json()["items"][0]["status"] == "confirmed"


def test_payment_after_the_hold_ended_is_refunded_automatically(client, db, world, pg):
    b = accepted_booking(client, world, pg)
    h = pg["tenant"]["h"]
    co = client.post(f"/v1/bookings/{b['id']}/pay", headers=h).json()
    client.post(f"/v1/bookings/{b['id']}/cancel", headers=h, json={"reason": "Found a place nearer"})
    assert complete(client, co["reference"]) == "refund_started"
    order = db.execute("SELECT status FROM payment_orders WHERE reference = %s", (co["reference"],)).fetchone()
    assert order[0] == "refunded"  # the simulated gateway refunds at once
    refund = db.execute("SELECT status, reason, created_by FROM refunds").fetchone()
    assert refund[0] == "processed" and "no longer held" in refund[1] and refund[2] is None
    assert [r[0] for r in outbox(db, "payment.refund")][:1] == [pg["tenant"]["phone"]]
    assert db.execute("SELECT status FROM bookings WHERE id = %s", (b["id"],)).fetchone()[0] == "cancelled"


def test_cancelling_a_paid_booking_refunds_by_policy(client, db, world, pg, monkeypatch):
    # Owner cancels: always refunded.
    b = accepted_booking(client, world, pg)
    co = client.post(f"/v1/bookings/{b['id']}/pay", headers=pg["tenant"]["h"]).json()
    complete(client, co["reference"])
    r = client.post(f"/v1/owner/bookings/{b['id']}/cancel", headers=world["owner"]["h"],
                    json={"reason": "Water tank repair, rooms closed"})
    assert r.status_code == 200, r.text
    assert db.execute("SELECT status FROM payment_orders WHERE reference = %s", (co["reference"],)).fetchone()[0] \
        == "refunded"
    mine = client.get("/v1/me/bookings", headers=pg["tenant"]["h"]).json()["items"][0]
    assert mine["payment_status"] == "refunded"
    refund_msg = outbox(db, "payment.refund")[-1][1]
    assert refund_msg["reason"] == "The owner cancelled your booking."  # the wording table: owner, not "PG"

    # Tenant cancels with BOOKING_REFUND_ON_TENANT_CANCEL=none: kept.
    monkeypatch.setattr(settings, "booking_refund_on_tenant_cancel", "none")
    t2 = make_user(db, "+919000300003", "Divya", [("tenant", None)])
    b2 = accepted_booking(client, world, {**pg, "tenant": t2})
    co2 = client.post(f"/v1/bookings/{b2['id']}/pay", headers=t2["h"]).json()
    complete(client, co2["reference"])
    client.post(f"/v1/bookings/{b2['id']}/cancel", headers=t2["h"], json={"reason": "Changed my plans"})
    assert db.execute("SELECT status FROM payment_orders WHERE reference = %s", (co2["reference"],)).fetchone()[0] \
        == "paid"


def test_move_in_credits_the_booking_amount_against_rent(client, db, world, pg):
    b = accepted_booking(client, world, pg)
    t = pg["tenant"]
    co = client.post(f"/v1/bookings/{b['id']}/pay", headers=t["h"]).json()
    complete(client, co["reference"])
    r = client.post("/v1/stays/move-in", headers=world["owner"]["h"],
                    json={"bed_id": b["bed_id"], "booking_id": b["id"], "resident": resident(phone=t["phone"])})
    assert r.status_code == 201, r.text
    entry = db.execute(
        """SELECT le.entry_type::text, le.amount_paise, le.method, d.number FROM ledger_entries le
           JOIN ledger_documents d ON d.ledger_entry_id = le.id WHERE le.stay_id = %s""",
        (r.json()["id"],)).fetchone()
    assert entry[0] == "payment" and entry[1] == co["amount_paise"] and entry[2] == "upi"
    assert entry[3].startswith("RCT/") and entry[3].endswith("/000001")


def test_owner_marked_booking_amount_is_credited_too(client, db, world, pg):
    b = accepted_booking(client, world, pg)
    client.post(f"/v1/owner/bookings/{b['id']}/mark-paid", headers=world["owner"]["h"], json={"reference": "UPI 77"})
    r = client.post("/v1/stays/move-in", headers=world["owner"]["h"],
                    json={"bed_id": b["bed_id"], "booking_id": b["id"],
                          "resident": resident(phone=pg["tenant"]["phone"])})
    row = db.execute("SELECT method, external_ref FROM ledger_entries WHERE stay_id = %s AND entry_type = 'payment'",
                     (r.json()["id"],)).fetchone()
    assert row == ("other", b["ref"])  # the readable BK- reference, printed on the receipt


# --- rent pay links ------------------------------------------------------------------------------

def test_rent_pay_link_end_to_end(client, db, world, pg):
    h = world["owner"]["h"]
    stay = moved_in(client, world, pg)
    period = date.today().strftime("%Y-%m")
    assert client.post("/v1/billing/run", headers=h, json={"period": period}).json()["charges_created"] == 1
    invoice = db.execute("SELECT number FROM ledger_documents WHERE kind = 'invoice'").fetchone()[0]
    fy = db.execute("SELECT financial_year((now() AT TIME ZONE 'Asia/Kolkata')::date)").fetchone()[0]
    assert invoice == f"INV/{fy[2:]}/000001"  # GST: 16 characters at most (INV/26-27/000001)

    r = client.post(f"/v1/stays/{stay}/payment-link", headers=world["warden"]["h"], json={"purpose": "rent"})
    assert r.status_code == 201, r.text
    link = r.json()
    assert link["amount_paise"] == 750000 and link["sent"] is True
    token = link["url"].rsplit("/", 1)[1].split("?")[0]
    sent = outbox(db, "rent.payment_link")
    assert sent[-1][0] == "+919000400001" and sent[-1][1]["link"] == link["url"]
    assert token not in json.dumps(db.execute("SELECT * FROM payment_links").fetchone(), default=str)  # hash only

    public = client.get(f"/v1/pay/{token}")
    assert public.status_code == 200
    assert public.json()["status"] == "active" and public.json()["online_available"] is True
    for secret in ("Priya", "9000400001", "Guntur", "XXXX"):
        assert secret not in public.text  # no personal data on a link page
    assert client.get("/v1/pay/" + "x" * 22).json()["code"] == "pay_link_not_found"

    co = client.post(f"/v1/pay/{token}/start").json()
    assert complete(client, co["reference"]) == "applied"
    after = client.get(f"/v1/pay/{token}").json()
    assert after["status"] == "paid" and after["receipt_number"].startswith("RCT/")
    assert client.post(f"/v1/pay/{token}/start").json()["code"] == "pay_link_inactive"
    balance = db.execute("SELECT rent_outstanding_paise FROM stay_balances WHERE stay_id = %s", (stay,)).fetchone()[0]
    assert balance == 0
    pdf = client.get(f"/v1/pay/{token}/receipt.pdf?language=te")
    assert pdf.status_code == 200 and pdf.headers["content-type"] == "application/pdf" and pdf.content[:4] == b"%PDF"
    assert outbox(db, "payment.receipt")[-1][1]["number"] == after["receipt_number"]



def test_a_pay_link_offers_online_only_where_nivasgo_allows_it(client, db, world, pg):
    """Phone walk 2026-12-14: NivasGo stopped online rent for this owner, yet the pay link page offered "Pay online"
    and the payment then failed at /start. The link page now checks NivasGo's rules and kill switch too."""
    h = world["owner"]["h"]
    stay = moved_in(client, world, pg)
    client.post("/v1/billing/run", headers=h, json={"period": date.today().strftime("%Y-%m")})
    link = client.post(f"/v1/stays/{stay}/payment-link", headers=h, json={"purpose": "rent"}).json()
    token = link["url"].rsplit("/", 1)[1].split("?")[0]
    assert client.get(f"/v1/pay/{token}").json()["online_available"] is True

    finance = make_user(db, "+919000200015", "Finance", [("finance", None)], mfa=True)
    r = client.post("/v1/admin/payment-gateway-rules", headers=finance["h"],
                    json={"operator_id": str(world["operator_id"]), "purpose": "rent", "online_allowed": False,
                          "reason_code": "owner_asked"})
    assert r.status_code == 201, r.text
    assert client.get(f"/v1/pay/{token}").json()["online_available"] is False
    assert client.post(f"/v1/pay/{token}/start").json()["code"] == "online_payments_unavailable"


def test_pay_links_are_scoped_and_need_online_payments(client, db, world, pg, monkeypatch):
    stay = moved_in(client, world, pg)
    assert client.post(f"/v1/stays/{stay}/payment-link", headers=world["other_owner"]["h"],
                       json={"purpose": "rent", "amount_paise": 10000}).status_code == 404
    assert client.post(f"/v1/stays/{stay}/payment-link", headers=world["staff"]["h"],
                       json={"purpose": "rent", "amount_paise": 10000}).status_code == 403
    assert client.post(f"/v1/stays/{stay}/payment-link", headers=world["owner"]["h"],
                       json={"purpose": "rent"}).json()["code"] == \
        "nothing_to_pay"
    monkeypatch.setattr(settings, "payments_provider", "none")
    r = client.post(f"/v1/stays/{stay}/payment-link", headers=world["owner"]["h"],
                    json={"purpose": "rent", "amount_paise": 10000})
    assert r.json()["code"] == "online_payments_unavailable"
    status = client.get(f"/v1/properties/{pg['id']}/online-payments", headers=world["owner"]["h"]).json()
    assert status == {"available": False, "provider": None, "reason": "not_configured"}


def test_one_rent_reminder_for_the_owners_own_whatsapp(client, db, world, pg, monkeypatch):
    """Remind (Srini, owner walk fixes 2026-12-07): the mobile, first name, language, amount and month for a wa.me
    message the owner sends; a pay link only while online payment is on. Nothing is sent; audit row, no text."""
    stay = moved_in(client, world, pg)
    first = client.post(f"/v1/stays/{stay}/rent-reminder", headers=world["owner"]["h"])
    assert first.json()["code"] == "nothing_to_pay"
    client.post("/v1/billing/run", headers=world["owner"]["h"], json={"period": date.today().strftime("%Y-%m")})
    before = db.execute("SELECT count(*) FROM notifications_outbox").fetchone()[0]
    r = client.post(f"/v1/stays/{stay}/rent-reminder", headers=world["warden"]["h"])
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["phone"] == "+919000400001" and body["amount_paise"] == 750000
    assert body["language"] in ("en", "te") and body["first_name"] and " " not in body["first_name"]
    assert body["property_name"] == pg["property"]["name"] and len(body["month"]) == 7
    assert body["pay_url"].startswith(f"{settings.web_base_url}/pay/") and stay not in body["pay_url"]
    token = body["pay_url"].rsplit("/", 1)[1].split("?")[0]
    assert client.get(f"/v1/pay/{token}").json()["amount_paise"] == 750000
    assert db.execute("SELECT count(*) FROM notifications_outbox").fetchone()[0] == before  # nothing sent
    audit = db.execute("SELECT detail FROM audit_log WHERE action = 'rent_reminder.prepare'").fetchall()
    assert [a[0] for a in audit] == [{"amount_paise": 750000, "pay_link": True}]
    # Scoping: another operator 404, staff 403; online payment off: no link.
    assert client.post(f"/v1/stays/{stay}/rent-reminder", headers=world["other_owner"]["h"]).status_code == 404
    assert client.post(f"/v1/stays/{stay}/rent-reminder", headers=world["staff"]["h"]).status_code == 403
    db.execute("UPDATE feature_flags SET enabled = false WHERE key = 'payments.online'")
    assert client.post(f"/v1/stays/{stay}/rent-reminder", headers=world["owner"]["h"]).json()["pay_url"] is None
    db.execute("UPDATE feature_flags SET enabled = true WHERE key = 'payments.online'")
    monkeypatch.setattr(settings, "payments_provider", "none")
    assert client.post(f"/v1/stays/{stay}/rent-reminder", headers=world["owner"]["h"]).json()["pay_url"] is None


def test_remind_all_sends_pay_links_when_online(client, db, world, pg):
    stay = moved_in(client, world, pg)
    client.post("/v1/billing/run", headers=world["owner"]["h"], json={"period": date.today().strftime("%Y-%m")})
    r = client.post("/v1/pending-rent/remind", headers=world["owner"]["h"], json={"property_id": pg["id"]})
    assert r.json() == {"sent": 1, "with_pay_link": True}
    msg = outbox(db, "rent.payment_link")[-1][1]
    assert msg["link"].startswith(f"{settings.web_base_url}/pay/") and msg["amount"] == "₹7,500"
    assert db.execute("SELECT count(*) FROM payment_links WHERE stay_id = %s AND status = 'active'",
                      (stay,)).fetchone()[0] == 1


def test_owner_payments_list_and_documents(client, db, world, pg):
    h = world["owner"]["h"]
    stay = moved_in(client, world, pg)
    client.post("/v1/ledger/payments", headers=h, json={"stay_id": stay, "amount_paise": 500000, "method": "cash"})
    rows = client.get(f"/v1/properties/{pg['id']}/payments", headers=world["warden"]["h"]).json()["items"]
    assert rows[0]["amount_paise"] == 500000 and rows[0]["online"] is False and rows[0]["resident"] == "Priya Reddy"
    assert rows[0]["document_number"].startswith("RCT/")
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'payments.list'").fetchone()[0] == 1
    assert client.get(f"/v1/properties/{pg['id']}/payments", headers=world["other_owner"]["h"]).status_code == 404
    assert client.get(f"/v1/properties/{pg['id']}/payments", headers=world["staff"]["h"]).status_code == 403
    pdf = client.get(f"/v1/ledger/{rows[0]['ledger_entry_id']}/document.pdf", headers=h)
    assert pdf.status_code == 200 and pdf.content[:4] == b"%PDF"
    assert client.get(f"/v1/ledger/{rows[0]['ledger_entry_id']}/document.pdf",
                      headers=world["other_owner"]["h"]).status_code == 404
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'document.download'").fetchone()[0] == 1
    with pytest.raises(psycopg.errors.RestrictViolation):
        db.execute("UPDATE ledger_documents SET number = 'X'")


# --- platform ------------------------------------------------------------------------------------

def test_platform_fee_is_off_by_default_and_admin_only(client, db, world, pg):
    assert client.get("/v1/admin/platform-fee", headers=world["admin"]["h"]).json()["enabled"] is False
    body = {"enabled": True, "fee_bps": 200, "applies_to": ["booking_amount"]}
    assert client.put("/v1/admin/platform-fee", headers=world["owner"]["h"], json=body).status_code == 403
    assert client.put("/v1/admin/platform-fee", headers=world["admin"]["h"],
                      json=body | {"fee_bps": 5000}).status_code == 422
    assert client.put("/v1/admin/platform-fee", headers=world["admin"]["h"], json=body).status_code == 200
    b = accepted_booking(client, world, pg)
    co = client.post(f"/v1/bookings/{b['id']}/pay", headers=pg["tenant"]["h"]).json()
    fee = db.execute("SELECT platform_fee_paise, amount_paise FROM payment_orders WHERE reference = %s",
                     (co["reference"],)).fetchone()
    assert fee[0] == fee[1] * 200 // 10_000
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'platform_fee.set'").fetchone()[0] == 1


def test_admin_refund_reverses_the_ledger_payment(client, db, world, pg):
    stay = moved_in(client, world, pg)
    _, url = _link(db, stay, world)
    co = client.post(f"/v1/pay/{url.rsplit('/', 1)[1].split('?')[0]}/start").json()
    complete(client, co["reference"])
    assert client.post(f"/v1/admin/payments/{co['reference']}/refund", headers=world["owner"]["h"],
                       json={"reason": "Paid twice by mistake"}).status_code == 403
    r = client.post(f"/v1/admin/payments/{co['reference']}/refund", headers=world["admin"]["h"],
                    json={"reason": "Paid twice by mistake"})
    assert r.status_code == 201 and r.json()["status"] == "processed"
    assert db.execute("SELECT count(*) FROM ledger_effective WHERE stay_id = %s AND entry_type = 'payment'",
                      (stay,)).fetchone()[0] == 0
    again = client.post(f"/v1/admin/payments/{co['reference']}/refund", headers=world["admin"]["h"],
                        json={"reason": "Paid twice by mistake"})
    assert again.json()["code"] == "payment_not_refundable"


def _link(db, stay, world, amount=250000):
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        out = pay.create_link(c, stay_id=stay, purpose="rent", amount_paise=amount, actor_id=world["owner"]["id"])
        c.commit()
    return out


def test_reconcile_expires_stale_orders_and_retries_refunds(client, db, world, pg, monkeypatch):
    b = accepted_booking(client, world, pg)
    co = client.post(f"/v1/bookings/{b['id']}/pay", headers=pg["tenant"]["h"]).json()
    db.execute("UPDATE payment_orders SET expires_at = now() - interval '2 hours' WHERE reference = %s",
               (co["reference"],))
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        assert pay.reconcile(c, older_than=timedelta(0))["expired"] == 1
    # A late success still counts (expired -> paid), then the booking (hold ended) is refunded.
    db.execute("UPDATE bookings SET status = 'expired' WHERE id = %s", (b["id"],))

    calls = []

    def failing_refund(self, **kw):
        calls.append(kw)
        raise gw.PaymentProviderError("timeout")
    monkeypatch.setattr(gw.SimulatedPayments, "refund", failing_refund)
    assert complete(client, co["reference"]) == "refund_started"
    assert db.execute("SELECT status, failure_code FROM refunds").fetchone() == ("requested", "timeout")
    monkeypatch.undo()
    db.execute("UPDATE refunds SET created_at = now() - interval '10 minutes'")
    # The attempt is as old: reconciliation first asks the gateway about it (not there), and only then retries.
    db.execute("UPDATE refund_attempts SET attempted_at = now() - interval '10 minutes'")
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        assert pay.reconcile(c)["refunds_retried"] == 1
    assert db.execute("SELECT status FROM refunds").fetchone()[0] == "processed"
    assert len(calls) == 1
    assert db.execute("SELECT outcome FROM refund_attempts").fetchone()[0] == "sent"


def _processing_refund(client, db, world, pg, monkeypatch):
    """A paid pay-link order refunded at a gateway that answers 'processing' (Razorpay does, for UPI)."""
    stay = moved_in(client, world, pg)
    _, url = _link(db, stay, world)
    co = client.post(f"/v1/pay/{url.rsplit('/', 1)[1].split('?')[0]}/start").json()
    complete(client, co["reference"])
    real = gw.SimulatedPayments.refund

    def processing(self, **kw):
        return gw.RefundResult(real(self, **kw).provider_refund_id, "processing")
    monkeypatch.setattr(gw.SimulatedPayments, "refund", processing)
    r = client.post(f"/v1/admin/payments/{co['reference']}/refund", headers=world["admin"]["h"],
                    json={"reason": "Paid twice by mistake"})
    assert r.status_code == 201 and r.json()["status"] == "processing"
    monkeypatch.undo()
    db.execute("UPDATE refunds SET updated_at = now() - interval '10 minutes'")
    return co["reference"]


def test_reconcile_settles_a_processing_refund_without_the_webhook(client, db, world, pg, monkeypatch):
    ref = _processing_refund(client, db, world, pg, monkeypatch)
    assert db.execute("SELECT status FROM payment_orders WHERE reference = %s", (ref,)).fetchone()[0] == "paid"
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        assert pay.reconcile(c)["refunds_settled"] == 1
    assert db.execute("SELECT status FROM refunds").fetchone()[0] == "processed"
    assert db.execute("SELECT status FROM payment_orders WHERE reference = %s", (ref,)).fetchone()[0] == "refunded"
    owed = "SELECT (SELECT count(*) FROM gateway_owed), (SELECT count(*) FROM gateway_owed_settlements)"
    before = db.execute(owed).fetchone()
    # Settled once: a second run and a late refund.processed webhook change nothing.
    rid = db.execute("SELECT provider_refund_id FROM refunds").fetchone()[0]
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        assert pay.reconcile(c, older_than=timedelta(0))["refunds_settled"] == 0
        assert pay.apply_update(c, "simulated", gw.PaymentUpdate(
            event_id="late_rfnd_evt", event_type="refund.processed", status="refund_processed", reference=ref,
            provider_refund_id=rid)) in ("ignored", "duplicate")
        c.commit()
    assert db.execute("SELECT count(*) FROM refunds").fetchone()[0] == 1
    assert db.execute(owed).fetchone() == before


def test_reconcile_skips_a_refund_the_webhook_settled_first(client, db, world, pg, monkeypatch):
    ref = _processing_refund(client, db, world, pg, monkeypatch)
    rid = db.execute("SELECT provider_refund_id FROM refunds").fetchone()[0]
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        assert pay.apply_update(c, "simulated", gw.PaymentUpdate(
            event_id="rfnd_evt", event_type="refund.processed", status="refund_processed", reference=ref,
            provider_refund_id=rid)) == "applied"
        c.commit()
    owed = "SELECT (SELECT count(*) FROM gateway_owed), (SELECT count(*) FROM gateway_owed_settlements)"
    before = db.execute(owed).fetchone()
    db.execute("UPDATE refunds SET updated_at = now() - interval '10 minutes'")
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        assert pay.reconcile(c)["refunds_settled"] == 0
    assert db.execute("SELECT status FROM refunds").fetchone()[0] == "processed"
    assert db.execute(owed).fetchone() == before


def test_reconcile_marks_a_refund_the_gateway_failed(client, db, world, pg, monkeypatch):
    ref = _processing_refund(client, db, world, pg, monkeypatch)
    rid = db.execute("SELECT provider_refund_id FROM refunds").fetchone()[0]
    monkeypatch.setattr(gw.SimulatedPayments, "fetch_refunds",
                        lambda self, **kw: [gw.GatewayRefund(rid, 250000, "failed")])
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        assert pay.reconcile(c)["refunds_settled"] == 1
    assert db.execute("SELECT status, failure_code FROM refunds").fetchone() == ("failed", "gateway_failed")
    assert db.execute("SELECT status FROM payment_orders WHERE reference = %s", (ref,)).fetchone()[0] == "paid"


def test_reconcile_waits_while_the_gateway_is_still_processing(client, db, world, pg, monkeypatch):
    _processing_refund(client, db, world, pg, monkeypatch)
    rid = db.execute("SELECT provider_refund_id FROM refunds").fetchone()[0]
    monkeypatch.setattr(gw.SimulatedPayments, "fetch_refunds",
                        lambda self, **kw: [gw.GatewayRefund(rid, 250000, "processing")])
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        assert pay.reconcile(c)["refunds_settled"] == 0
    row = db.execute("SELECT status, updated_at > now() - interval '1 minute' FROM refunds").fetchone()
    assert row == ("processing", True)  # asked again only after older_than


def test_gateway_refund_lost_by_a_rollback_is_recorded_by_reconciliation(client, db, world, pg, monkeypatch):
    """The gateway refunds, then our transaction fails: reconciliation finds the refund and records it."""
    stay = moved_in(client, world, pg)
    _, url = _link(db, stay, world)
    co = client.post(f"/v1/pay/{url.rsplit('/', 1)[1].split('?')[0]}/start").json()
    complete(client, co["reference"])

    from app.routers import payments as payments_router

    def broken_audit(*a, **kw):
        raise RuntimeError("database went away")
    monkeypatch.setattr(payments_router, "audit", broken_audit)  # fails AFTER the gateway call
    with pytest.raises(RuntimeError):
        client.post(f"/v1/admin/payments/{co['reference']}/refund", headers=world["admin"]["h"],
                    json={"reason": "Paid twice by mistake"})
    monkeypatch.undo()

    # Our side rolled back; the (simulated) gateway kept its refund; the attempt is still open.
    assert db.execute("SELECT count(*) FROM refunds").fetchone()[0] == 0
    assert db.execute("SELECT status FROM payment_orders WHERE reference = %s",
                      (co["reference"],)).fetchone()[0] == "paid"
    gateway = db.execute("SELECT provider_refund_id, amount_paise FROM simulated_gateway_refunds").fetchall()
    assert len(gateway) == 1
    assert db.execute("SELECT count(*) FROM refund_attempts WHERE resolved_at IS NULL").fetchone()[0] == 1

    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        assert pay.reconcile(c, older_than=timedelta(0))["refunds_recorded"] == 1
    refund = db.execute("SELECT status, provider_refund_id, amount_paise, created_by FROM refunds").fetchone()
    assert refund == ("processed", gateway[0][0], gateway[0][1], None)
    assert db.execute("SELECT status FROM payment_orders WHERE reference = %s",
                      (co["reference"],)).fetchone()[0] == "refunded"
    # The ledger payment is reversed, once; the attempt is closed; the action is audited.
    assert db.execute("SELECT count(*) FROM ledger_effective WHERE stay_id = %s AND entry_type = 'payment'",
                      (stay,)).fetchone()[0] == 0
    assert db.execute("SELECT outcome FROM refund_attempts").fetchone()[0] == "recorded"
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'payment.refund_recorded'").fetchone()[0] == 1

    # Running again changes nothing, and a late refund webhook for it is a no-op.
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        assert pay.reconcile(c, older_than=timedelta(0))["refunds_recorded"] == 0
    assert db.execute("SELECT count(*) FROM refunds").fetchone()[0] == 1
    assert db.execute("SELECT count(*) FROM ledger_entries WHERE entry_type = 'reversal'").fetchone()[0] == 1


def test_refund_webhook_without_our_refund_is_recorded(client, db, world, pg):
    """A refund.processed webhook for a refund we have no row for (lost transaction or gateway dashboard)."""
    stay = moved_in(client, world, pg)
    _, url = _link(db, stay, world)
    co = client.post(f"/v1/pay/{url.rsplit('/', 1)[1].split('?')[0]}/start").json()
    complete(client, co["reference"])
    body = json.dumps({"event_id": "sim_evt_refund_1", "type": "refund.processed", "reference": co["reference"],
                       "refund_id": "sim_rfnd_dashboard1", "amount_paise": 250000}).encode()
    headers = {gw.SIMULATED_SIGNATURE_HEADER: gw.SimulatedPayments.sign(body), "content-type": "application/json"}
    r = client.post("/webhooks/simulated", content=body, headers=headers)
    assert r.status_code == 200 and r.json()["outcome"] == "applied", r.text
    assert db.execute("SELECT status, provider_refund_id FROM refunds").fetchone() == ("processed",
                                                                                     "sim_rfnd_dashboard1")
    assert db.execute("SELECT count(*) FROM ledger_effective WHERE stay_id = %s AND entry_type = 'payment'",
                      (stay,)).fetchone()[0] == 0
    # Replaying it is a duplicate.
    assert client.post("/webhooks/simulated", content=body, headers=headers).json()["outcome"] == "duplicate"


# --- adapters (no network) -----------------------------------------------------------------------

def test_razorpay_webhook_signature_and_parsing():
    rp = gw.RazorpayRoute("rzp_test_key", "key_secret", "whsec")
    body = json.dumps({"event": "payment.captured", "payload": {"payment": {"entity": {
        "id": "pay_ABC", "order_id": "order_XYZ", "amount": 200000, "status": "captured", "method": "upi",
        "notes": {"reference": "ng_" + "a" * 24}}}}}).encode()
    sig = hmac.new(b"whsec", body, hashlib.sha256).hexdigest()
    assert rp.verify_webhook({"x-razorpay-signature": sig}, body)
    assert not rp.verify_webhook({"x-razorpay-signature": sig}, body + b" ")
    u = rp.parse_webhook({"x-razorpay-event-id": "evt_1"}, body)
    assert (u.status, u.amount_paise, u.provider_payment_id, u.reference, u.method, u.event_id) == (
        "paid", 200000, "pay_ABC", "ng_" + "a" * 24, "upi", "evt_1")
    refund = json.dumps({"event": "refund.processed", "payload": {"refund": {"entity": {
        "id": "rfnd_1", "payment_id": "pay_ABC", "amount": 200000}}}}).encode()
    assert rp.parse_webhook({}, refund).status == "refund_processed"
    assert rp.verify_checkout("order_XYZ", "pay_ABC",
                              hmac.new(b"key_secret", b"order_XYZ|pay_ABC", hashlib.sha256).hexdigest())


def test_cashfree_webhook_signature_amounts_and_parsing():
    cf = gw.CashfreeSplit("app", "cf_secret", "sandbox")
    body = json.dumps({"type": "PAYMENT_SUCCESS_WEBHOOK", "data": {
        "order": {"order_id": "ng_" + "b" * 24, "order_amount": 7500.5},
        "payment": {"cf_payment_id": 12345, "payment_status": "SUCCESS", "payment_amount": 7500.50,
                    "payment_group": "net_banking"}}}).encode()
    ts = "1764000000"
    sig = base64.b64encode(hmac.new(b"cf_secret", ts.encode() + body, hashlib.sha256).digest()).decode()
    assert cf.verify_webhook({"x-webhook-timestamp": ts, "x-webhook-signature": sig}, body)
    assert not cf.verify_webhook({"x-webhook-timestamp": "1", "x-webhook-signature": sig}, body)
    u = cf.parse_webhook({}, body)
    assert (u.status, u.amount_paise, u.method, u.provider_payment_id) == ("paid", 750050, "netbanking", "12345")
    assert gw.paise_to_rupees(750050) == Decimal("7500.50") and gw.rupees_to_paise("0.1") == 10
    assert gw._json_with_amounts({"a": gw.paise_to_rupees(100001), "b": "x"}) == b'{"a":1000.01,"b":"x"}'


def test_production_refuses_the_simulated_gateway_and_missing_keys():
    problems = check_production_settings(Settings(app_env="production", payments_provider="simulated"))
    assert any("PAYMENTS_PROVIDER" in p for p in problems)
    problems = check_production_settings(Settings(app_env="production", payments_provider="razorpay"))
    assert any("RAZORPAY_KEY_ID" in p for p in problems)
    assert any("WEB_BASE_URL" in p for p in problems)


def test_app_env_must_be_set_explicitly():
    from app.config import check_startup_settings
    for value in ("", "prod", "Production", "dev"):
        problems = check_startup_settings(Settings(app_env=value))
        assert len(problems) == 1 and "APP_ENV must be set" in problems[0]
    for value in ("development", "test"):
        assert check_startup_settings(Settings(app_env=value)) == []


def test_staging_refuses_the_simulated_gateway_unless_allowed():
    from app.config import check_startup_settings
    problems = check_startup_settings(Settings(app_env="staging", payments_provider="simulated"))
    assert any("ALLOW_SIMULATED_PAYMENTS" in p for p in problems)
    assert check_startup_settings(Settings(app_env="staging", payments_provider="simulated",
                                           allow_simulated_payments=True)) == []
    problems = check_startup_settings(Settings(app_env="production", payments_provider="simulated",
                                               allow_simulated_payments=True))
    assert any("ALLOW_SIMULATED_PAYMENTS must not be set" in p for p in problems)
    assert any("PAYMENTS_PROVIDER" in p for p in problems)


def test_api_worker_and_jobs_refuse_to_start_without_app_env(monkeypatch):
    import os
    import subprocess
    import sys

    from fastapi.testclient import TestClient

    from app.main import app
    monkeypatch.setattr(settings, "app_env", "")
    with pytest.raises(RuntimeError, match="api refusing to start: APP_ENV must be set"):
        with TestClient(app):
            pass

    env = {k: v for k, v in os.environ.items() if k != "APP_ENV"}
    for module in ("jobs.send_outbox", "jobs.cleanup", "jobs.vacancy_ping", "app.migrate", "scripts.seed"):
        r = subprocess.run([sys.executable, "-m", module], env=env, capture_output=True, text=True, timeout=60)
        assert r.returncode != 0 and "refusing to start: APP_ENV must be set" in r.stderr, (module, r.stderr[-300:])


def test_every_payment_template_has_both_languages():
    from app.notifications.catalog import CATALOG
    for event in ("rent.payment_link", "deposit.payment_link", "payment.receipt", "payment.refund"):
        have = {(t.channel, t.language) for t in CATALOG if t.event_key == event}
        assert {("sms_dlt", "en"), ("sms_dlt", "te"), ("whatsapp", "en"), ("whatsapp", "te")} <= have


def test_payment_texts_name_what_is_paid(client, db, world, pg):
    """A deposit link says deposit (not pending rent); a refund says what was paid (not always the booking
    amount); nothing uses "PG" as the umbrella word."""
    from app.notifications.catalog import CATALOG
    from app.pdf_text import DOC_NOTE_EN, DOC_NOTE_TE
    stay = moved_in(client, world, pg)
    r = client.post(f"/v1/stays/{stay}/payment-link", headers=world["owner"]["h"],
                    json={"purpose": "deposit", "amount_paise": 10000})
    assert r.status_code == 201, r.text
    assert outbox(db, "deposit.payment_link") and not outbox(db, "rent.payment_link")
    texts = {(t.event_key, t.language): t.body for t in CATALOG if t.channel == "sms_dlt"}
    assert "deposit" in texts[("deposit.payment_link", "en")] and "rent" not in texts[("deposit.payment_link", "en")]
    assert "booking amount" not in texts[("payment.refund", "en")]
    assert "PG" not in DOC_NOTE_EN and "PG" not in DOC_NOTE_TE


def test_finance_summary_counts_refunds_processing_for_30_days(client, db, world, pg, monkeypatch):
    """Reconcile stops asking the gateway after 30 days, so the summary flags those refunds for a person."""
    _processing_refund(client, db, world, pg, monkeypatch)

    def stuck():
        r = client.get("/v1/admin/finance/summary", headers=world["admin"]["h"])
        assert r.status_code == 200
        return r.json()["refunds_stuck"]

    assert stuck() == 0
    db.execute("UPDATE refunds SET created_at = now() - interval '31 days'")
    assert stuck() == 1
    db.execute("UPDATE refunds SET status = 'processed'")
    assert stuck() == 0
