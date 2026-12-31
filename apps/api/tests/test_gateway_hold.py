"""Booking-amount transfers held until move-in (ADR 0034 addendum D6; migration 074): sent on hold, released by the
worker at move-in or when the window ends, and a refund before release takes the held transfer back in the same
gateway call, so it never comes out of NivasGo's balance. Rent transfers stay immediate. The platform fee is returned
on a refund (the owner never bears it)."""
import json
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

import psycopg
import pytest
from psycopg.rows import dict_row

from app import clock
from app import payments as pay
from app.config import Settings, check_startup_settings, settings
from app.integrations import payments as gw
from tests.conftest import TEST_DSN, resident
from tests.test_gateway import admin_refund, dispute, due_now, one, owed, paid_link, settle, transfer
from tests.test_payments import accepted_booking, complete, moved_in, pg  # noqa: F401  (pg is a fixture)

IST = ZoneInfo("Asia/Kolkata")


def paid_booking(client, world, pg) -> tuple[dict, dict]:  # noqa: F811
    b = accepted_booking(client, world, pg)
    co = client.post(f"/v1/bookings/{b['id']}/pay", headers=pg["tenant"]["h"]).json()
    assert complete(client, co["reference"]) == "applied"
    return b, one("SELECT * FROM payment_orders WHERE reference = %s", co["reference"])


def at_gateway(t: dict) -> dict:
    return one("SELECT * FROM simulated_gateway_transfers WHERE provider_transfer_id = %s", t["provider_transfer_id"])


def move_in_booking(client, world, pg, b):  # noqa: F811
    r = client.post("/v1/stays/move-in", headers=world["owner"]["h"],
                    json={"bed_id": b["bed_id"], "booking_id": b["id"],
                          "resident": resident(phone=pg["tenant"]["phone"])})
    assert r.status_code == 201, r.text


@pytest.fixture
def test_clock(monkeypatch):
    monkeypatch.setattr(settings, "test_clock", True)
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        yield c
        clock.reset(c)
        c.commit()


def test_a_booking_amount_is_held_until_move_in_and_rent_goes_at_once(client, db, world, pg):  # noqa: F811
    b, order = paid_booking(client, world, pg)
    assert settle()["transfers_sent"] == 1
    t = transfer(order)
    # Held until the end of the move-in date plus BOOKING_TRANSFER_HOLD_DAYS (IST); at the gateway with no end date,
    # so only NivasGo's worker releases it.
    move_in = datetime.fromisoformat(b["move_in_date"]).date()
    end = datetime.combine(move_in + timedelta(days=settings.booking_transfer_hold_days + 1), time(), IST)
    assert t["hold_until"] == end and t["released_at"] is None
    g = at_gateway(t)
    assert (g["on_hold"], g["released_at"], g["amount_paise"]) == (True, None, t["amount_paise"])
    assert settle()["released"] == 0  # not before move-in

    move_in_booking(client, world, pg, b)
    assert settle()["released"] == 1  # the worker releases it within a minute of the move-in
    t = transfer(order)
    assert t["released_at"] is not None and at_gateway(t)["released_at"] is not None
    assert settle()["released"] == 0  # once

    rent = paid_link(client, world, moved_in(client, world, pg, phone="+919000400077", bed_index=1))
    settle()
    t = transfer(rent)
    assert (t["status"], t["hold_until"], at_gateway(t)["on_hold"]) == ("sent", None, False)


def test_a_held_transfer_is_released_when_the_window_ends(client, db, world, pg, test_clock):  # noqa: F811
    _, order = paid_booking(client, world, pg)
    settle()
    left = int((transfer(order)["hold_until"] - datetime.now(UTC)).total_seconds())
    clock.advance(test_clock, left - 3600)
    test_clock.commit()
    assert settle()["released"] == 0
    clock.advance(test_clock, 2 * 3600)
    test_clock.commit()
    assert settle()["released"] == 1
    assert at_gateway(transfer(order))["released_at"] is not None


def test_a_refund_before_release_comes_from_the_held_transfer(client, db, world, pg, test_clock):  # noqa: F811
    b, order = paid_booking(client, world, pg)
    settle()
    t = transfer(order)
    r = client.post(f"/v1/owner/bookings/{b['id']}/cancel", headers=world["owner"]["h"],
                    json={"reason": "Water tank repair, rooms closed"})
    assert r.status_code == 200, r.text
    refund = one("SELECT * FROM refunds WHERE payment_order_id = %s", order["id"])
    # One gateway call: the held transfer came back first (reverse_all), then the tenant was refunded in full.
    assert (refund["status"], refund["transfer_reversed_paise"]) == ("processed", t["amount_paise"])
    assert at_gateway(t)["reversed_paise"] == t["amount_paise"]
    # The owner owed the booking amount; the transfer covered all but the gateway's fee, which the next one carries.
    assert owed(order) == [{"amount_paise": order["amount_paise"], "refund": True, "dispute": False,
                            "taken_back": 0, "deducted": 0}]
    s = one("SELECT kind, amount_paise FROM gateway_owed_settlements WHERE transfer_id = %s", t["id"])
    assert (s["kind"], s["amount_paise"]) == ("with_refund", t["amount_paise"])
    assert settle()["taken_back"] == 0  # nothing more to reverse: never asked twice
    assert at_gateway(t)["reversed_paise"] == t["amount_paise"]
    rent = paid_link(client, world, moved_in(client, world, pg, phone="+919000400078", bed_index=1))
    settle()
    fee = t["fee_paise"]
    assert (transfer(rent)["deducted_paise"], transfer(rent)["amount_paise"]) == (fee, 200_000 - gw.expected_fee(
        200_000) - fee)
    # Never released, even after the window.
    clock.advance(test_clock, 60 * 86_400)
    test_clock.commit()
    assert settle()["released"] == 0 and at_gateway(t)["released_at"] is None


def test_a_refund_waits_while_its_held_transfer_is_being_sent(client, db, world, pg, monkeypatch):  # noqa: F811
    def down(self, **kw):
        raise gw.PaymentProviderError("timeout")
    monkeypatch.setattr(gw.SimulatedPayments, "transfer", down)
    b, order = paid_booking(client, world, pg)
    settle()
    assert (transfer(order)["status"], transfer(order)["attempts"]) == ("due", 1)
    client.post(f"/v1/owner/bookings/{b['id']}/cancel", headers=world["owner"]["h"],
                json={"reason": "Water tank repair, rooms closed"})
    refund = one("SELECT * FROM refunds WHERE payment_order_id = %s", order["id"])
    assert (refund["status"], refund["failure_code"]) == ("requested", "transfer_in_progress")
    assert one("SELECT count(*) AS n FROM simulated_gateway_refunds WHERE provider_payment_id = %s",
               order["provider_payment_id"])["n"] == 0  # nothing refunded from NivasGo's balance meanwhile
    monkeypatch.undo()
    due_now()
    assert settle()["transfers_sent"] == 1  # the transfer is resolved first (looked up, then sent on hold)
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        assert pay.reconcile(c, older_than=timedelta(0))["refunds_retried"] == 1
    refund = one("SELECT * FROM refunds WHERE payment_order_id = %s", order["id"])
    assert (refund["status"], refund["transfer_reversed_paise"]) == ("processed", transfer(order)["amount_paise"])


def test_a_transfer_waits_while_a_refund_is_on_its_way(client, db, world, pg, monkeypatch):  # noqa: F811
    def down(self, **kw):
        raise gw.PaymentProviderError("timeout")
    b, order = paid_booking(client, world, pg)
    monkeypatch.setattr(gw.SimulatedPayments, "refund", down)
    client.post(f"/v1/owner/bookings/{b['id']}/cancel", headers=world["owner"]["h"],
                json={"reason": "Water tank repair, rooms closed"})
    assert settle()["transfers_sent"] == 0 and transfer(order)["attempts"] == 0
    monkeypatch.undo()
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        pay.reconcile(c, older_than=timedelta(0))
    assert settle()["transfers_sent"] == 1
    t = transfer(order)
    assert (t["amount_paise"], t["deducted_paise"]) == (0, order["amount_paise"] - t["fee_paise"])  # nothing sent


def test_a_lost_refund_outcome_is_recorded_with_the_held_transfer_it_took_back(client, db, world, pg):  # noqa: F811
    _, order = paid_booking(client, world, pg)
    settle()
    t = transfer(order)
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        o = c.execute("SELECT * FROM payment_orders WHERE id = %s", (order["id"],)).fetchone()
        pay.start_refund(c, o, "The owner cancelled your booking.", None)
        c.rollback()  # the gateway refunded (and took the transfer back); our transaction was lost
    assert at_gateway(t)["reversed_paise"] == t["amount_paise"]
    assert one("SELECT count(*) AS n FROM refunds WHERE payment_order_id = %s", order["id"])["n"] == 0
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        assert pay.reconcile(c, older_than=timedelta(0))["refunds_recorded"] == 1
    s = one("SELECT kind, amount_paise FROM gateway_owed_settlements WHERE transfer_id = %s", t["id"])
    assert (s["kind"], s["amount_paise"]) == ("with_refund", t["amount_paise"])
    settle()
    assert at_gateway(t)["reversed_paise"] == t["amount_paise"]  # not reversed again


def test_the_platform_fee_is_returned_on_a_refund_and_a_lost_chargeback(client, db, world, pg):  # noqa: F811
    db.execute("UPDATE platform_fee_settings SET enabled = true, fee_bps = 100, applies_to = '{rent}'")
    order = paid_link(client, world, moved_in(client, world, pg))
    assert order["platform_fee_paise"] == 2_000
    settle()
    assert transfer(order)["amount_paise"] == 200_000 - gw.expected_fee(200_000) - 2_000
    admin_refund(client, world, order)
    assert owed(order)[0]["amount_paise"] == 200_000 - 2_000  # NivasGo returns its ₹20; the owner never bears it
    rent = paid_link(client, world, moved_in(client, world, pg, phone="+919000400079", bed_index=1))
    settle()
    assert dispute(client, rent, "created") == "applied" and dispute(client, rent, "lost", "sim_disp_1") == "applied"
    assert owed(rent)[0]["amount_paise"] == 200_000 - 2_000


def test_a_hold_is_only_shortened_and_released_once(client, db, world, pg):  # noqa: F811
    _, order = paid_booking(client, world, pg)
    settle()
    later = "UPDATE gateway_transfers SET hold_until = hold_until + interval '1 day' WHERE payment_order_id = %s"
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute(later, (order["id"],))
    db.rollback()
    db.execute("UPDATE gateway_transfers SET hold_until = now() WHERE payment_order_id = %s", (order["id"],))
    db.commit()
    assert settle()["released"] == 1
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("UPDATE gateway_transfers SET released_at = now() WHERE payment_order_id = %s", (order["id"],))


def test_the_adapters_hold_release_and_take_back_with_the_refund(monkeypatch):
    sent = []

    class Response:
        def __init__(self, body):
            self.body = body

        def raise_for_status(self):
            return None

        def json(self):
            return self.body

    def fake(method, url, **kw):
        sent.append((method, url, kw.get("json") if kw.get("json") is not None else
                     json.loads(kw["content"]) if kw.get("content") else None))
        return Response({"id": "trf_1", "items": [{"id": "trf_1"}], "status": "processed",
                         "refund_status": "SUCCESS", "cf_refund_id": "cf_1"})
    monkeypatch.setattr(gw.httpx2, "request", fake)
    rp = gw.RazorpayRoute("rzp_test_x", "secret", "whsec")
    rp.transfer(reference="ng_1", provider_payment_id="pay_1", account_id="acc_1", amount_paise=100, transfer_ref="tr",
                hold=True)
    assert sent[-1][2]["transfers"][0] | {"notes": None} == {
        "account": "acc_1", "amount": 100, "currency": "INR", "on_hold": True, "notes": None}  # no end date
    rp.release_transfer(reference="ng_1", provider_transfer_id="trf_1", account_id="acc_1")
    assert sent[-1] == ("PATCH", "https://api.razorpay.com/v1/transfers/trf_1", {"on_hold": False})
    rp.refund(reference="ng_1", provider_order_id="o", provider_payment_id="pay_1", amount_paise=100,
              transfer_paise=95, account_id="acc_1", refund_ref="rf", reason="Owner cancelled")
    assert sent[-1][2]["reverse_all"] == 1
    rp.refund(reference="ng_1", provider_order_id="o", provider_payment_id="pay_1", amount_paise=100,
              transfer_paise=0, account_id="acc_1", refund_ref="rf", reason="Owner cancelled")
    assert "reverse_all" not in sent[-1][2]

    cf = gw.CashfreeSplit("app", "secret", "sandbox")
    cf.transfer(reference="ng_1", provider_payment_id="p", account_id="v_1", amount_paise=100, transfer_ref="tr",
                hold=True)
    assert sent[-1][:2] == ("POST", "https://sandbox.cashfree.com/pg/easy-split/orders/ng_1/split")  # deferred
    assert cf.release_always
    cf.release_transfer(reference="ng_1", provider_transfer_id="tr", account_id="v_1")
    assert sent[-1][:2] == ("PUT", "https://test.cashfree.com/api/v2/easy-split/orders/ng_1/settlement-eligibility/"
                            "vendors/v_1")
    assert set(sent[-1][2]) == {"settlementEligibilityDateUpdate"}
    cf.refund(reference="ng_1", provider_order_id="o", provider_payment_id="p", amount_paise=100, transfer_paise=95,
              account_id="v_1", refund_ref="rf", reason="Owner cancelled")
    assert sent[-1][2]["refund_splits"] == [{"vendor_id": "v_1", "amount": 0.95}]


def test_live_gateway_keys_are_refused_outside_production():
    live = "live gateway keys are allowed only in production (use test-mode keys)"
    assert live in check_startup_settings(Settings(app_env="development", razorpay_key_id="rzp_live_x"))
    assert live not in check_startup_settings(Settings(app_env="development", razorpay_key_id="rzp_test_x"))
    assert live in check_startup_settings(Settings(app_env="staging", cashfree_app_id="a", cashfree_env="production"))


def test_a_failed_refund_retried_after_the_window_still_takes_the_held_transfer_back(
        client, db, world, pg, monkeypatch, test_clock):  # noqa: F811
    def down(self, **kw):
        raise gw.PaymentProviderError("timeout")
    b, order = paid_booking(client, world, pg)
    settle()
    t = transfer(order)
    working = gw.SimulatedPayments.refund
    monkeypatch.setattr(gw.SimulatedPayments, "refund", down)
    client.post(f"/v1/owner/bookings/{b['id']}/cancel", headers=world["owner"]["h"],
                json={"reason": "Water tank repair, rooms closed"})
    assert one("SELECT transfer_reversed_paise AS n FROM refunds WHERE payment_order_id = %s",
               order["id"])["n"] == t["amount_paise"]
    clock.advance(test_clock, 60 * 86_400)  # the hold's window is long over
    test_clock.commit()
    assert settle()["released"] == 0  # a refund tried to take it back: it stays held
    monkeypatch.setattr(gw.SimulatedPayments, "refund", working)
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        assert pay.reconcile(c, older_than=timedelta(0))["refunds_retried"] == 1
    refund = one("SELECT * FROM refunds WHERE payment_order_id = %s", order["id"])
    # The retry repeats the first attempt: the refund still comes from the held transfer, not NivasGo's balance.
    assert (refund["status"], refund["transfer_reversed_paise"]) == ("processed", t["amount_paise"])
    assert at_gateway(t)["reversed_paise"] == t["amount_paise"] and at_gateway(t)["released_at"] is None


def test_a_refund_stops_waiting_for_a_transfer_that_keeps_failing(client, db, world, pg, monkeypatch):  # noqa: F811
    def down(self, **kw):
        raise gw.PaymentProviderError("account_suspended")
    monkeypatch.setattr(gw.SimulatedPayments, "transfer", down)
    b, order = paid_booking(client, world, pg)
    for _ in range(pay.TRANSFER_WAIT_TRIES):
        due_now()
        settle()
    assert transfer(order)["attempts"] == pay.TRANSFER_WAIT_TRIES
    client.post(f"/v1/owner/bookings/{b['id']}/cancel", headers=world["owner"]["h"],
                json={"reason": "Water tank repair, rooms closed"})
    refund = one("SELECT * FROM refunds WHERE payment_order_id = %s", order["id"])
    assert (refund["status"], refund["transfer_reversed_paise"]) == ("processed", 0)  # the tenant isn't kept waiting
    assert owed(order)[0]["amount_paise"] == order["amount_paise"]  # if the transfer went after all, it comes back


def test_a_refund_does_not_wait_for_a_stopped_transfer(client, db, world, pg, monkeypatch):  # noqa: F811
    """A transfer stopped after repeated refusals (migration 091) is not being sent: the refund goes ahead at once."""
    def down(self, **kw):
        raise gw.PaymentProviderError("http_400")
    monkeypatch.setattr(gw.SimulatedPayments, "transfer", down)
    b, order = paid_booking(client, world, pg)
    settle()
    assert transfer(order)["attempts"] == 1  # would make a refund wait (0 < attempts < TRANSFER_WAIT_TRIES)
    db.execute("UPDATE gateway_transfers SET stopped_at = now() WHERE payment_order_id = %s", (order["id"],))
    db.commit()
    client.post(f"/v1/owner/bookings/{b['id']}/cancel", headers=world["owner"]["h"],
                json={"reason": "Water tank repair, rooms closed"})
    refund = one("SELECT * FROM refunds WHERE payment_order_id = %s", order["id"])
    assert (refund["status"], refund["transfer_reversed_paise"]) == ("processed", 0)


def test_a_held_transfer_stays_held_while_a_chargeback_is_open(client, db, world, pg, test_clock):  # noqa: F811
    _, order = paid_booking(client, world, pg)
    settle()
    assert dispute(client, order, "created") == "applied"
    clock.advance(test_clock, 60 * 86_400)
    test_clock.commit()
    assert settle()["released"] == 0
    assert dispute(client, order, "won") == "applied"
    assert settle()["released"] == 1


def test_a_gateway_that_defers_every_transfer_gets_rent_released_with_retries(
        client, db, world, pg, monkeypatch):  # noqa: F811
    monkeypatch.setattr(gw.SimulatedPayments, "release_always", True, raising=False)
    calls = []

    def down(self, **kw):
        calls.append(kw)
        raise gw.PaymentProviderError("timeout")
    monkeypatch.setattr(gw.SimulatedPayments, "release_transfer", down)
    rent = paid_link(client, world, moved_in(client, world, pg))
    assert settle()["released"] == 0 and len(calls) == 1  # sent, then released at once: the release failed
    t = transfer(rent)
    assert (t["status"], t["released_at"], t["release_failure_code"]) == ("sent", None, "timeout")
    settle()
    assert len(calls) == 1  # retried after 15 minutes, not every minute
    db.execute("UPDATE gateway_transfers SET release_tried_at = now() - interval '16 minutes' WHERE id = %s",
               (t["id"],))
    db.commit()
    monkeypatch.setattr(gw.SimulatedPayments, "release_transfer", lambda self, **kw: calls.append(kw))
    assert settle()["released"] == 1 and len(calls) == 2


def test_the_owner_never_pays_a_paisa_of_platform_fee():
    order = {"platform_fee_paise": 2_000, "amount_paise": 200_000}
    assert pay.owner_share(order, 200_000) == 198_000
    assert pay.owner_share(order, 333) == 329  # 3.33 paise of platform fee: NivasGo returns 4
    assert pay.owner_share({"platform_fee_paise": 0, "amount_paise": 200_000}, 333) == 333


def test_a_take_back_refused_for_a_day_falls_back_so_the_tenant_is_refunded(
        client, db, world, pg, monkeypatch):  # noqa: F811
    working = gw.SimulatedPayments.refund

    def no_take_back(self, **kw):
        if kw["transfer_paise"] > 0:
            raise gw.PaymentProviderError("http_400")
        return working(self, **kw)
    monkeypatch.setattr(gw.SimulatedPayments, "refund", no_take_back)
    b, order = paid_booking(client, world, pg)
    settle()
    t = transfer(order)
    client.post(f"/v1/owner/bookings/{b['id']}/cancel", headers=world["owner"]["h"],
                json={"reason": "Water tank repair, rooms closed"})
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        pay.reconcile(c, older_than=timedelta(0))  # refused again: the same take-back is repeated within the day
    assert one("SELECT status FROM refunds WHERE payment_order_id = %s", order["id"])["status"] == "requested"
    db.execute("UPDATE refunds SET created_at = now() - interval '25 hours' WHERE payment_order_id = %s",
               (order["id"],))
    db.commit()
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        pay.reconcile(c, older_than=timedelta(0))
    refund = one("SELECT * FROM refunds WHERE payment_order_id = %s", order["id"])
    assert (refund["status"], refund["transfer_reversed_paise"]) == ("processed", 0)
    assert settle()["taken_back"] == 1  # the still-held transfer covers it
    assert at_gateway(t)["reversed_paise"] == t["amount_paise"]
    assert owed(order)[0]["taken_back"] == t["amount_paise"]


def test_a_refund_processed_after_a_lost_chargeback_is_never_owed_twice(client, db, world, pg, monkeypatch):  # noqa: F811
    working = gw.SimulatedPayments.refund
    monkeypatch.setattr(gw.SimulatedPayments, "refund", lambda self, **kw: gw.RefundResult(
        working(self, **kw).provider_refund_id, "processing"))
    b, order = paid_booking(client, world, pg)
    settle()
    t = transfer(order)
    client.post(f"/v1/owner/bookings/{b['id']}/cancel", headers=world["owner"]["h"],
                json={"reason": "Water tank repair, rooms closed"})
    refund = one("SELECT * FROM refunds WHERE payment_order_id = %s", order["id"])
    assert (refund["status"], refund["transfer_reversed_paise"]) == ("processing", t["amount_paise"])
    assert dispute(client, order, "created") == "applied" and dispute(client, order, "lost") == "applied"
    assert settle()["taken_back"] == 0  # the refund on its way already takes the held transfer back: not twice
    body = json.dumps({"event_id": "sim_evt_refund_9", "type": "refund.processed", "reference": order["reference"],
                       "payment_id": order["provider_payment_id"], "refund_id": refund["provider_refund_id"],
                       "amount_paise": order["amount_paise"]}).encode()
    r = client.post("/webhooks/simulated", content=body,
                    headers={gw.SIMULATED_SIGNATURE_HEADER: gw.SimulatedPayments.sign(body)})
    assert r.status_code == 200 and r.json()["outcome"] == "applied"  # recorded, no settlement error
    rows = owed(order)
    assert sum(o["amount_paise"] for o in rows) == order["amount_paise"]  # the owner owes the payment once
    s = one("SELECT kind, sum(amount_paise) AS n FROM gateway_owed_settlements WHERE transfer_id = %s GROUP BY kind",
            t["id"])
    assert (s["kind"], s["n"]) == ("with_refund", t["amount_paise"])  # settled by the refund's take-back
    assert at_gateway(t)["reversed_paise"] == t["amount_paise"]  # reversed once
