"""The gateway (ADR 0034 §2, §3, §6 and the addendum; migration 073): the transfer to the owner after capture (amount
minus the fee the gateway charged), sent by the worker; that fee in the owner's money book; what an owner owes for a
processed refund or a lost chargeback, taken back from the transfer or deducted from the next ones, never twice;
partial deposit refunds at move-out; chargebacks; admin gateway rules and the test clock."""
import dataclasses
import json
from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

import psycopg
import pytest
from psycopg.rows import dict_row

from app import clock
from app import pay_options as po
from app import payments as pay
from app.config import Settings, check_startup_settings, settings
from app.integrations import payments as gw
from tests.conftest import TEST_DSN, make_user, resident
from tests.test_payments import accepted_booking, complete, moved_in, outbox, pg  # noqa: F401  (pg is a fixture)

FEE = gw.expected_fee(200_000)  # the simulated gateway charges the configured rates: ₹53.10 on ₹2,000


def paid_link(client, world, stay, purpose="rent", amount=200_000) -> dict:
    """A rent or deposit pay link, paid online; returns the order."""
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        _, url = pay.create_link(c, stay_id=stay, purpose=purpose, amount_paise=amount, actor_id=world["owner"]["id"])
        c.commit()
    r = client.post(f"/v1/pay/{url.rsplit('/', 1)[1].split('?')[0]}/start")
    assert r.status_code == 200, r.text
    assert complete(client, r.json()["reference"]) == "applied"
    return one(f"SELECT * FROM payment_orders WHERE reference = '{r.json()['reference']}'")


def one(sql: str, *params) -> dict | None:
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        return c.execute(sql, params).fetchone()


def settle() -> dict:
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        return pay.settle(c)


def transfer(order) -> dict:
    return one("SELECT * FROM gateway_transfers WHERE payment_order_id = %s", order["id"])


def owed(order) -> list[dict]:
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        return c.execute(
            """SELECT o.amount_paise, o.refund_id IS NOT NULL AS refund, o.dispute_id IS NOT NULL AS dispute,
                      coalesce((SELECT sum(s.amount_paise) FROM gateway_owed_settlements s WHERE s.owed_id = o.id
                                AND s.kind = 'taken_back'), 0) AS taken_back,
                      coalesce((SELECT sum(s.amount_paise) FROM gateway_owed_settlements s WHERE s.owed_id = o.id
                                AND s.kind = 'deducted'), 0) AS deducted
               FROM gateway_owed o WHERE o.payment_order_id = %s ORDER BY o.created_at""", (order["id"],)).fetchall()


def admin_refund(client, world, order):
    r = client.post(f"/v1/admin/payments/{order['reference']}/refund", headers=world["admin"]["h"],
                    json={"reason": "Paid twice by mistake"})
    assert r.status_code == 201, r.text
    return r.json()


def dispute(client, order, stage, dispute_id="sim_disp_1"):
    body = gw.SimulatedPayments.dispute_event(stage, reference=order["reference"],
                                              payment_id=order["provider_payment_id"], dispute_id=dispute_id,
                                              amount_paise=order["amount_paise"])
    r = client.post("/webhooks/simulated", content=body,
                    headers={gw.SIMULATED_SIGNATURE_HEADER: gw.SimulatedPayments.sign(body)})
    assert r.status_code == 200, r.text
    return r.json()["outcome"]


# --- the transfer --------------------------------------------------------------------------------------------------

def test_the_owner_gets_the_payment_minus_the_gateway_fee_and_the_fee_is_in_the_book(client, db, world, pg):  # noqa: F811
    assert FEE == 5310
    order = paid_link(client, world, moved_in(client, world, pg))
    assert transfer(order)["status"] == "due"  # the webhook never calls the gateway for it; the worker does
    assert settle() == {"transfers_sent": 1, "released": 0, "taken_back": 0}
    t = transfer(order)
    assert (t["status"], t["fee_paise"], t["amount_paise"], t["deducted_paise"]) == ("sent", FEE, 200_000 - FEE, 0)
    assert t["provider_transfer_id"].startswith("sim_trf_") and t["attempts"] == 1
    assert settle() == {"transfers_sent": 0, "released": 0, "taken_back": 0}
    # The fee is an expense in the owner's book, dated when the transfer went; the rent is income in full.
    rows = client.get("/v1/book/rows", headers=world["owner"]["h"])
    assert rows.status_code == 200, rows.text
    fee_rows = [r for r in rows.json()["items"] if r["source"] == "gateway_fee"]
    assert [(r["category_key"], r["direction"], r["amount_paise"], r["ref"]) for r in fee_rows] == \
        [("online_payment_fees", "out", FEE, order["ref"])]
    # A booking amount is transferred the same way.
    b = accepted_booking(client, world, pg)
    co = client.post(f"/v1/bookings/{b['id']}/pay", headers=pg["tenant"]["h"]).json()
    complete(client, co["reference"])
    assert settle()["transfers_sent"] == 1


def test_a_failed_transfer_keeps_its_amount_and_is_looked_up_before_a_retry(client, db, world, pg, monkeypatch):  # noqa: F811
    def down(self, **kw):
        raise gw.PaymentProviderError("timeout")
    monkeypatch.setattr(gw.SimulatedPayments, "transfer", down)
    order = paid_link(client, world, moved_in(client, world, pg))
    assert settle()["transfers_sent"] == 0
    t = transfer(order)
    assert (t["status"], t["failure_code"], t["attempts"], t["amount_paise"]) == ("due", "timeout", 1, 200_000 - FEE)
    assert db.execute("SELECT count(*) FROM money_book WHERE source = 'gateway_fee'").fetchone()[0] == 0
    with pytest.raises(psycopg.errors.CheckViolation):  # the amount is fixed once planned
        db.execute("UPDATE gateway_transfers SET amount_paise = 1 WHERE payment_order_id = %s", (order["id"],))
    monkeypatch.undo()

    asked = []
    monkeypatch.setattr(gw.SimulatedPayments, "find_transfer", lambda self, **kw: asked.append(kw) or None)
    due_now()
    assert settle()["transfers_sent"] == 1
    assert len(asked) == 1  # the earlier attempt may have reached the gateway: looked up by its reference first
    assert transfer(order)["status"] == "sent"
    with pytest.raises(psycopg.errors.CheckViolation):  # a sent transfer never changes
        db.execute("UPDATE gateway_transfers SET failure_code = 'x' WHERE payment_order_id = %s", (order["id"],))


REAL_TRANSFER = gw.SimulatedPayments.transfer


def due_now() -> None:
    """Tests: every backoff after a failed send is over (migration 091)."""
    with psycopg.connect(TEST_DSN) as c:
        c.execute("UPDATE gateway_transfers SET next_try_at = NULL WHERE next_try_at IS NOT NULL")


def test_the_wait_after_a_failed_transfer_doubles_up_to_six_hours():
    assert [pay.transfer_backoff(n) for n in (1, 2, 3, 8)] == \
        [timedelta(minutes=2), timedelta(minutes=4), timedelta(minutes=8), timedelta(minutes=256)]
    assert pay.transfer_backoff(9) == pay.transfer_backoff(500) == timedelta(hours=6)


def test_a_refused_transfer_backs_off_then_stops_with_an_alert_until_support_resumes_it(
        client, db, world, pg, monkeypatch, caplog):  # noqa: F811
    """QA, Dec 2026: a transfer the gateway refused (http_400) was retried every minute for 8 days."""
    from app import ops
    ops.reset()
    calls = []

    def refused(self, **kw):
        calls.append(kw)
        raise gw.PaymentProviderError("http_400")
    monkeypatch.setattr(gw.SimulatedPayments, "transfer", refused)
    monkeypatch.setattr(gw.SimulatedPayments, "find_transfer", lambda self, **kw: None)
    order = paid_link(client, world, moved_in(client, world, pg))
    settle()
    t = transfer(order)
    assert (t["failures"], t["failure_code"], t["stopped_at"]) == (1, "http_400", None)
    assert timedelta(minutes=1) < t["next_try_at"] - datetime.now(UTC) <= timedelta(minutes=2)
    settle()  # still waiting: the gateway is not asked again
    assert len(calls) == 1
    for _ in range(pay.TRANSFER_MAX_FAILURES - 1):
        due_now()
        settle()
    t = transfer(order)
    assert len(calls) == pay.TRANSFER_MAX_FAILURES
    assert (t["status"], t["failures"], t["next_try_at"]) == ("due", pay.TRANSFER_MAX_FAILURES, None)
    assert t["stopped_at"] is not None
    assert any("gateway_transfer_stopped" in r.getMessage() and "http_400" in r.getMessage() for r in caplog.records)
    due_now()
    settle()  # stopped: never asked again by the worker
    assert len(calls) == pay.TRANSFER_MAX_FAILURES
    summary = client.get("/v1/admin/finance/summary", headers=world["admin"]["h"]).json()
    assert (summary["transfers_stopped"], summary["transfers_retrying"]) == (1, 0)
    # Only finance staff resume them, and the action is audited.
    assert client.post("/v1/admin/finance/transfers/retry-stopped", headers=world["owner"]["h"]).status_code == 403
    r = client.post("/v1/admin/finance/transfers/retry-stopped", headers=world["admin"]["h"])
    assert r.status_code == 200, r.text
    assert r.json() == {"resumed": 1}
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'payments.transfers_resumed'").fetchone()[0] == 1
    monkeypatch.setattr(gw.SimulatedPayments, "transfer", REAL_TRANSFER)
    assert settle()["transfers_sent"] == 1
    assert transfer(order)["status"] == "sent"


def test_an_earlier_transfer_found_at_the_gateway_is_not_sent_again(client, db, world, pg, monkeypatch):  # noqa: F811
    sent = []
    monkeypatch.setattr(gw.SimulatedPayments, "transfer", lambda self, **kw: sent.append(kw) or (_ for _ in ()).throw(
        gw.PaymentProviderError("timeout")))
    order = paid_link(client, world, moved_in(client, world, pg))
    settle()  # the call reached the gateway, but its answer was lost
    monkeypatch.setattr(gw.SimulatedPayments, "find_transfer", lambda self, **kw: "sim_trf_found")
    due_now()
    settle()
    assert len(sent) == 1 and transfer(order)["provider_transfer_id"] == "sim_trf_found"


def test_a_fee_not_reported_yet_waits(client, db, world, pg, monkeypatch):  # noqa: F811
    real = gw.SimulatedPayments.parse_webhook

    def no_fee(self, headers, body):
        return dataclasses.replace(real(self, headers, body), fee_paise=None)
    monkeypatch.setattr(gw.SimulatedPayments, "parse_webhook", no_fee)
    order = paid_link(client, world, moved_in(client, world, pg))
    assert settle()["transfers_sent"] == 0
    t = transfer(order)
    assert (t["status"], t["fee_paise"], t["amount_paise"], t["attempts"]) == ("due", None, None, 0)
    monkeypatch.setattr(gw.SimulatedPayments, "payment_fee", lambda self, **kw: 4000)
    assert settle()["transfers_sent"] == 1
    t = transfer(order)
    assert (t["status"], t["fee_paise"], t["amount_paise"]) == ("sent", 4000, 196_000)


def test_a_payment_after_the_hold_ended_is_refunded_and_never_transferred(client, db, world, pg):  # noqa: F811
    b = accepted_booking(client, world, pg)
    co = client.post(f"/v1/bookings/{b['id']}/pay", headers=pg["tenant"]["h"]).json()
    client.post(f"/v1/bookings/{b['id']}/cancel", headers=pg["tenant"]["h"], json={"reason": "Found a place nearer"})
    assert complete(client, co["reference"]) == "refund_started"
    settle()
    assert db.execute("SELECT count(*) FROM gateway_transfers").fetchone()[0] == 0
    assert db.execute("SELECT count(*) FROM gateway_owed").fetchone()[0] == 0


# --- what the owner owes -------------------------------------------------------------------------------------------

def test_a_refund_after_the_transfer_is_taken_back_and_the_fee_comes_from_the_next(client, db, world, pg):  # noqa: F811
    stay = moved_in(client, world, pg)
    first = paid_link(client, world, stay)
    settle()
    assert admin_refund(client, world, first)["status"] == "processed"
    assert owed(first) == [{"amount_paise": 200_000, "refund": True, "dispute": False, "taken_back": 0,
                            "deducted": 0}]
    assert settle() == {"transfers_sent": 0, "released": 0, "taken_back": 1}
    # Taken back: all that was transferred. The gateway kept its fee: the rest is deducted from the next transfer.
    assert owed(first)[0]["taken_back"] == 200_000 - FEE
    assert one("SELECT provider_reversal_id FROM gateway_owed_settlements")["provider_reversal_id"].startswith(
        "sim_rvrsl_")
    assert settle() == {"transfers_sent": 0, "released": 0, "taken_back": 0}  # never twice

    second = paid_link(client, world, stay)
    settle()
    t = transfer(second)
    assert (t["amount_paise"], t["deducted_paise"]) == (200_000 - FEE - FEE, FEE)
    assert owed(first)[0]["deducted"] == FEE
    with pytest.raises(psycopg.errors.CheckViolation):  # an owed amount is never settled twice
        db.execute("""INSERT INTO gateway_owed_settlements (owed_id, transfer_id, kind, amount_paise)
                      SELECT o.id, %s, 'deducted', 1 FROM gateway_owed o""", (t["id"],))
    with pytest.raises(psycopg.errors.RestrictViolation):  # append-only
        db.execute("UPDATE gateway_owed SET amount_paise = 1")
    # The book shows each payment's fee once; what the owner owes is not a second expense.
    assert db.execute("SELECT count(*), sum(amount_paise) FROM money_book WHERE source = 'gateway_fee'").fetchone() \
        == (2, 2 * FEE)


def test_a_refund_before_the_transfer_is_deducted_from_it_once(client, db, world, pg):  # noqa: F811
    order = paid_link(client, world, moved_in(client, world, pg))  # the transfer is still due
    admin_refund(client, world, order)
    assert settle() == {"transfers_sent": 1, "released": 0, "taken_back": 0}
    t = transfer(order)
    assert (t["amount_paise"], t["deducted_paise"], t["provider_transfer_id"]) == (0, 200_000 - FEE,
                                                                                  f"none_tr_{t['id'].hex[:24]}")
    assert owed(order)[0]["deducted"] == 200_000 - FEE  # the fee stays owed, from the next transfer
    settle()
    settle()
    assert db.execute("SELECT count(*) FROM gateway_owed_settlements").fetchone()[0] == 1
    # Nothing is left to take back from that transfer: marked so, and the next transfers carry the fee.
    assert one("SELECT outcome FROM gateway_takeback_attempts")["outcome"] == "not_possible"


def test_a_take_back_is_given_up_only_after_looking_for_the_last_try(client, db, world, pg, monkeypatch):  # noqa: F811
    first = paid_link(client, world, moved_in(client, world, pg))
    settle()
    admin_refund(client, world, first)
    tries = []

    def lost(self, **kw):
        tries.append(kw)
        raise gw.PaymentProviderError("timeout")
    looked = []
    monkeypatch.setattr(gw.SimulatedPayments, "reverse_transfer", lost)
    monkeypatch.setattr(gw.SimulatedPayments, "find_reversal", lambda self, **kw: looked.append(kw) or None)
    for _ in range(pay.TAKEBACK_TRIES):
        settle()
    assert len(tries) == pay.TAKEBACK_TRIES and one("SELECT outcome FROM gateway_takeback_attempts")["outcome"] is None
    settle()  # no new try: only a look-up, then it is given up
    assert len(tries) == pay.TAKEBACK_TRIES and len(looked) == pay.TAKEBACK_TRIES
    assert one("SELECT outcome FROM gateway_takeback_attempts")["outcome"] == "not_possible"
    assert owed(first)[0]["taken_back"] == 0


def test_one_settle_run_at_a_time(client, db, world, pg):  # noqa: F811
    paid_link(client, world, moved_in(client, world, pg))
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as other:
        other.execute("SELECT pg_advisory_lock(hashtextextended('gateway_settle', 0))")
        assert settle() == {"transfers_sent": 0, "released": 0, "taken_back": 0}
        other.execute("SELECT pg_advisory_unlock(hashtextextended('gateway_settle', 0))")
    assert settle()["transfers_sent"] == 1


def test_a_refund_that_fails_is_never_charged_to_the_owner(client, db, world, pg, monkeypatch):  # noqa: F811
    order = paid_link(client, world, moved_in(client, world, pg))
    settle()

    def down(self, **kw):
        raise gw.PaymentProviderError("timeout")
    monkeypatch.setattr(gw.SimulatedPayments, "refund", down)
    assert admin_refund(client, world, order)["status"] == "requested"
    settle()
    assert owed(order) == [] and db.execute("SELECT count(*) FROM gateway_owed_settlements").fetchone()[0] == 0


def test_a_take_back_the_gateway_cant_make_comes_from_the_next_transfers(client, db, world, pg, monkeypatch):  # noqa: F811
    stay = moved_in(client, world, pg)
    first = paid_link(client, world, stay)
    settle()
    admin_refund(client, world, first)

    def unsupported(self, **kw):
        raise gw.PaymentProviderError("not_supported")  # as on Cashfree
    monkeypatch.setattr(gw.SimulatedPayments, "reverse_transfer", unsupported)
    assert settle()["taken_back"] == 0
    assert one("SELECT outcome FROM gateway_takeback_attempts")["outcome"] == "not_possible"
    second = paid_link(client, world, stay)
    settle()
    assert transfer(second)["amount_paise"] == 0 and owed(first)[0]["deducted"] == 200_000 - FEE


def test_a_lost_take_back_outcome_is_looked_up_not_repeated(client, db, world, pg, monkeypatch):  # noqa: F811
    first = paid_link(client, world, moved_in(client, world, pg))
    settle()
    admin_refund(client, world, first)
    calls = []

    def lost(self, **kw):
        calls.append(kw)
        raise gw.PaymentProviderError("timeout")
    monkeypatch.setattr(gw.SimulatedPayments, "reverse_transfer", lost)
    assert settle()["taken_back"] == 0
    a = one("SELECT * FROM gateway_takeback_attempts")
    assert (a["outcome"], a["attempts"], a["amount_paise"]) == (None, 1, 200_000 - FEE)
    monkeypatch.setattr(gw.SimulatedPayments, "find_reversal", lambda self, **kw: "sim_rvrsl_found")
    assert settle()["taken_back"] == 1
    assert len(calls) == 1
    assert one("SELECT provider_reversal_id FROM gateway_owed_settlements")["provider_reversal_id"] == "sim_rvrsl_found"


def test_only_a_deposit_can_be_refunded_in_part(client, db, world, pg):  # noqa: F811
    order = paid_link(client, world, moved_in(client, world, pg))  # rent
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        with pytest.raises(Exception) as e:
            pay.start_refund(c, order, "Part of the rent back", world["admin"]["id"], amount_paise=50_000)
        assert getattr(e.value, "code", None) == "refund_amount_invalid"
    with pytest.raises(psycopg.errors.CheckViolation):  # the database refuses it too
        db.execute("INSERT INTO refunds (payment_order_id, amount_paise, reason) VALUES (%s, 50000, 'part rent')",
                   (order["id"],))
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("INSERT INTO refunds (payment_order_id, amount_paise, reason) VALUES (%s, 200001, 'too much')",
                   (order["id"],))


def test_move_out_returns_part_of_an_online_deposit_through_the_gateway(client, db, world, pg):  # noqa: F811
    r = client.post("/v1/stays/move-in", headers=world["owner"]["h"],
                    json={"bed_id": pg["r102"]["beds"][0]["id"], "resident": resident(phone="+919000400011"),
                          "move_in_date": str(date.today().replace(day=1)), "deposit_paise": 500_000})
    assert r.status_code == 201, r.text
    stay = r.json()["id"]
    order = paid_link(client, world, stay, purpose="deposit", amount=500_000)
    settle()

    def online_max(who):
        r = client.get(f"/v1/stays/{stay}/resident", headers=world[who]["h"])
        assert r.status_code == 200, r.text
        return r.json()["online_refund_max_paise"]

    # The move-out form offers "Online" up to the deposit paid through the gateway, to those who may refund.
    assert (online_max("owner"), online_max("warden")) == (500_000, 0)
    body = {"deductions": [{"amount_paise": 100_000, "reason": "Broken cupboard door"}], "refund_paise": 400_000,
            "refund_method": "online"}
    # A warden may move residents out but not send money back through the gateway.
    w = client.post(f"/v1/stays/{stay}/move-out", headers=world["warden"]["h"], json=body)
    assert w.status_code == 403, w.text
    r = client.post(f"/v1/stays/{stay}/move-out", headers=world["owner"]["h"], json=body)
    assert r.status_code == 200, r.text
    refund = db.execute("SELECT amount_paise, status, ref FROM refunds WHERE payment_order_id = %s",
                        (order["id"],)).fetchone()
    assert refund[:2] == (400_000, "processed") and refund[2].startswith("RF-")
    assert online_max("owner") == 0  # moved out (and refunded)
    assert db.execute("SELECT status FROM payment_orders WHERE id = %s", (order["id"],)).fetchone()[0] == "paid"
    le = db.execute("SELECT method, external_ref FROM ledger_entries WHERE stay_id = %s AND entry_type = "
                    "'deposit_refund'", (stay,)).fetchone()
    assert le == ("upi", refund[2])
    assert [v["amount"] for _, v in outbox(db, "payment.refund")] == ["₹4,000"]  # to the resident's phone
    settle()
    assert owed(order)[0]["taken_back"] == 400_000  # the fee was on the whole deposit; nothing more is owed


def test_move_out_online_needs_a_deposit_paid_online(client, db, world, pg):  # noqa: F811
    r = client.post("/v1/stays/move-in", headers=world["owner"]["h"],
                    json={"bed_id": pg["r102"]["beds"][0]["id"], "resident": resident(phone="+919000400012"),
                          "move_in_date": str(date.today().replace(day=1)), "deposit_paise": 300_000,
                          "deposit_paid": True, "deposit_method": "cash"})
    assert r.status_code == 201, r.text
    assert client.get(f"/v1/stays/{r.json()['id']}/resident",
                      headers=world["owner"]["h"]).json()["online_refund_max_paise"] == 0
    out = client.post(f"/v1/stays/{r.json()['id']}/move-out", headers=world["owner"]["h"],
                      json={"refund_paise": 300_000, "refund_method": "online"})
    assert out.status_code == 409 and out.json()["code"] == "deposit_not_paid_online"
    assert db.execute("SELECT move_out_date FROM stays WHERE id = %s", (r.json()["id"],)).fetchone()[0] is None


def test_the_online_refund_offered_is_what_move_out_accepts(client, db, world, pg):  # noqa: F811
    """online_refund_max_paise follows move_out's own rules: a failed refund doesn't count, a refund the gateway made
    for a lost move-out is offered for that amount only (and move_out reuses it), a lost chargeback offers nothing."""
    def stay_paid_online(bed, phone):
        r = client.post("/v1/stays/move-in", headers=world["owner"]["h"],
                        json={"bed_id": pg["r102"]["beds"][bed]["id"], "resident": resident(phone=phone),
                              "move_in_date": str(date.today().replace(day=1)), "deposit_paise": 500_000})
        assert r.status_code == 201, r.text
        return r.json()["id"], paid_link(client, world, r.json()["id"], purpose="deposit", amount=500_000)

    def online_max(stay):
        return client.get(f"/v1/stays/{stay}/resident", headers=world["owner"]["h"]).json()["online_refund_max_paise"]

    stay, order = stay_paid_online(0, "+919000400013")
    db.execute("INSERT INTO refunds (payment_order_id, amount_paise, reason, status) "
               "VALUES (%s, 500000, 'Gateway refused it', 'failed')", (order["id"],))
    assert online_max(stay) == 500_000
    # The gateway refunded ₹4,000 for a move-out whose transaction was lost (reconciliation recorded it).
    db.execute("INSERT INTO refunds (payment_order_id, amount_paise, reason, status) "
               "VALUES (%s, 400000, 'Deposit returned at move-out', 'processed')", (order["id"],))
    assert online_max(stay) == 400_000
    out = client.post(f"/v1/stays/{stay}/move-out", headers=world["owner"]["h"],
                      json={"deductions": [{"amount_paise": 100_000, "reason": "Broken cupboard door"}],
                            "refund_paise": 400_000, "refund_method": "online"})
    assert out.status_code == 200, out.text
    assert db.execute("SELECT count(*) FROM refunds WHERE payment_order_id = %s AND status <> 'failed'",
                      (order["id"],)).fetchone()[0] == 1  # reused, not a second refund

    stay, order = stay_paid_online(1, "+919000400014")
    assert dispute(client, order, "created") == "applied" and dispute(client, order, "lost") == "applied"
    assert online_max(stay) == 0


# --- chargebacks ---------------------------------------------------------------------------------------------------

def test_a_lost_chargeback_is_owed_and_reverses_the_rent(client, db, world, pg):  # noqa: F811
    stay = moved_in(client, world, pg)
    order = paid_link(client, world, stay)
    settle()
    assert dispute(client, order, "created") == "applied"
    d = db.execute("SELECT status, amount_paise, reason_code FROM payment_disputes").fetchone()
    assert d == ("open", 200_000, "goods_not_received")
    told = outbox(db, "payment.chargeback")
    assert told and all(v["ref"] == order["ref"] and v["amount"] == "₹2,000" for _, v in told)
    assert dispute(client, order, "created", "sim_disp_1") == "applied"  # a new delivery of the same dispute
    assert db.execute("SELECT count(*) FROM payment_disputes").fetchone()[0] == 1
    assert len(outbox(db, "payment.chargeback")) == len(told)

    assert dispute(client, order, "lost") == "applied"
    assert db.execute("SELECT status FROM payment_disputes").fetchone()[0] == "lost"
    assert owed(order) == [{"amount_paise": 200_000, "refund": False, "dispute": True, "taken_back": 0,
                            "deducted": 0}]
    settle()
    assert owed(order)[0]["taken_back"] == 200_000 - FEE
    assert db.execute("SELECT count(*) FROM ledger_effective WHERE stay_id = %s AND entry_type = 'payment'",
                      (stay,)).fetchone()[0] == 0
    assert outbox(db, "payment.chargeback_lost")
    actions = {a for (a,) in db.execute("SELECT action FROM audit_log WHERE action LIKE 'payment.chargeback%'")}
    assert actions == {"payment.chargeback_opened", "payment.chargeback_lost"}
    # Nothing moves it back, and the money can't be refunded again (the bank already returned it).
    assert dispute(client, order, "won") == "ignored"
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("UPDATE payment_disputes SET status = 'open'")
    again = client.post(f"/v1/admin/payments/{order['reference']}/refund", headers=world["admin"]["h"],
                        json={"reason": "Paid twice by mistake"})
    assert again.status_code == 409 and again.json()["code"] == "payment_not_refundable"


def test_a_chargeback_lost_before_the_transfer_is_deducted_from_it(client, db, world, pg):  # noqa: F811
    order = paid_link(client, world, moved_in(client, world, pg))  # not sent yet
    dispute(client, order, "created", "sim_disp_3")
    dispute(client, order, "lost", "sim_disp_3")
    settle()
    assert transfer(order)["amount_paise"] == 0
    assert owed(order)[0]["deducted"] == 200_000 - FEE


def test_a_chargeback_lost_after_a_refund_is_not_charged_twice(client, db, world, pg):  # noqa: F811
    order = paid_link(client, world, moved_in(client, world, pg))
    settle()
    admin_refund(client, world, order)
    dispute(client, order, "created", "sim_disp_4")
    dispute(client, order, "lost", "sim_disp_4")
    assert [o["dispute"] for o in owed(order)] == [False]  # only the refund is owed; NivasGo contests the rest
    assert db.execute("SELECT count(*) FROM ledger_entries WHERE entry_type = 'reversal'").fetchone()[0] == 1


def test_a_won_chargeback_changes_nothing_for_the_owner(client, db, world, pg):  # noqa: F811
    order = paid_link(client, world, moved_in(client, world, pg))
    settle()
    dispute(client, order, "created", "sim_disp_2")
    assert dispute(client, order, "won", "sim_disp_2") == "applied"
    assert db.execute("SELECT status FROM payment_disputes").fetchone()[0] == "won"
    settle()
    assert owed(order) == []


# --- admin gateway rules -------------------------------------------------------------------------------------------

RULES = "/v1/admin/payment-gateway-rules"


def test_admin_rules_stop_or_allow_online_payment_most_specific_first(client, db, world, pg):  # noqa: F811
    finance = make_user(db, "+919000200005", "Finance", [("finance", None)], mfa=True)
    stop_city = {"city_slug": "hyderabad", "online_allowed": False, "reason": "Gateway not live in Hyderabad yet"}
    for who in ("owner", "warden"):
        assert client.post(RULES, headers=world[who]["h"], json=stop_city).status_code == 403
    assert client.get(RULES, headers=world["owner"]["h"]).status_code == 403

    class Online:  # why online payment isn't available here (None: it is), before the owner's own choice
        def __init__(self, reason):
            self.reason = reason

    def online(purpose="rent"):
        with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
            return Online(po.online_reason(c, world["operator_id"], pg["id"], purpose))

    assert online().reason is None
    r = client.post(RULES, headers=finance["h"], json=stop_city)
    assert r.status_code == 201, r.text
    city_rule = r.json()
    assert online().reason == "online_stopped" and online("deposit").reason == "online_stopped"
    stay = moved_in(client, world, pg)
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        _, url = pay.create_link(c, stay_id=stay, purpose="rent", amount_paise=200_000, actor_id=world["owner"]["id"])
        c.commit()
    start = client.post(f"/v1/pay/{url.rsplit('/', 1)[1].split('?')[0]}/start")
    assert start.status_code == 409 and start.json()["code"] == "online_payments_unavailable"  # enforced, not hidden

    # This owner is allowed for rent: owner + type beats city.
    r = client.post(RULES, headers=world["admin"]["h"], json={
        "operator_id": str(world["operator_id"]), "purpose": "rent", "online_allowed": True,
        "reason": "Pilot owner, rent only"})
    assert r.status_code == 201, r.text
    assert online("rent").reason is None and online("deposit").reason == "online_stopped"
    dup = client.post(RULES, headers=finance["h"], json=stop_city)
    assert dup.status_code == 409 and dup.json()["code"] == "gateway_rule_exists"
    bad = client.post(RULES, headers=finance["h"], json={**stop_city, "city_slug": "atlantis"})
    assert bad.status_code in (404, 422)
    both = client.post(RULES, headers=finance["h"], json={**stop_city, "operator_id": str(world["operator_id"])})
    assert both.status_code == 422

    listed = client.get(RULES, headers=finance["h"]).json()["items"]
    assert {x["id"] for x in listed} == {city_rule["id"], r.json()["id"]}
    end = client.post(f"{RULES}/{city_rule['id']}/end", headers=finance["h"], json={"reason": "Gateway live now"})
    assert end.status_code == 200 and end.json()["ended_at"] is not None, end.text
    assert online("deposit").reason is None
    again = client.post(f"{RULES}/{city_rule['id']}/end", headers=finance["h"], json={"reason": "Gateway live now"})
    assert again.status_code == 404 and again.json()["code"] == "gateway_rule_not_found"
    assert [x["id"] for x in client.get(f"{RULES}?state=ended", headers=finance["h"]).json()["items"]] == \
        [city_rule["id"]]
    audit = [a for (a,) in db.execute("SELECT action FROM audit_log WHERE action LIKE 'payment_gateway_rule.%' "
                                      "ORDER BY id")]
    assert audit == ["payment_gateway_rule.create", "payment_gateway_rule.create", "payment_gateway_rule.end"]
    with pytest.raises(psycopg.errors.CheckViolation):  # a rule is ended, never deleted
        db.execute("DELETE FROM payment_gateway_rules")


def test_what_applies_and_the_owner_sees_the_reason(client, db, world, pg):  # noqa: F811
    finance = make_user(db, "+919000200005", "Finance", [("finance", None)], mfa=True)
    applies = f"{RULES}/applies?operator_id={world['operator_id']}"
    assert client.get(applies, headers=world["owner"]["h"]).status_code == 403
    assert client.get(f"{RULES}/applies?operator_id={uuid4()}", headers=finance["h"]).status_code == 404

    first = client.get(applies + "&purpose=rent", headers=finance["h"]).json()
    assert [(i["purpose"], i["city_slug"], i["online_allowed"], i["rule"]) for i in first["items"]] == \
        [("rent", "hyderabad", True, None)]  # no rule: allowed by default
    city = client.post(RULES, headers=finance["h"], json={
        "city_slug": "hyderabad", "online_allowed": False, "reason": "Gateway KYC pending for local banks"}).json()
    neither = client.post(RULES, headers=finance["h"], json={
        "operator_id": str(world["operator_id"]), "purpose": "rent", "online_allowed": False})
    assert neither.status_code == 422  # a preset or a note: never no reason
    bad = client.post(RULES, headers=finance["h"], json={
        "operator_id": str(world["operator_id"]), "purpose": "rent", "online_allowed": False, "reason_code": "nope"})
    assert bad.status_code == 422
    client.post(RULES, headers=finance["h"], json={
        "operator_id": str(world["operator_id"]), "purpose": "rent", "online_allowed": False,
        "reason_code": "owner_asked"})

    got = {i["purpose"]: i for i in client.get(applies, headers=finance["h"]).json()["items"]}
    assert got["rent"]["rule"]["reason_code"] == "owner_asked" and got["rent"]["rule"]["reason"] is None
    assert got["rent"]["rule"]["operator_name"]  # owner beats city
    assert got["deposit"]["rule"]["id"] == city["id"] and got["deposit"]["rule"]["city_name"] == "Hyderabad"
    assert got["deposit"]["online_allowed"] is False and got["rent"]["rule"]["created_by_name"] == "Finance"

    types = {t["purpose"]: t for t in client.get("/v1/payment-settings", headers=world["owner"]["h"]).json()["types"]}
    assert types["rent"]["online_stops"] == [{"city_name": None, "city_name_te": None, "reason_code": "owner_asked",
                                              "reason": None}]
    assert types["rent"]["online_paused"] is True and types["booking_amount"]["online_paused"] is True  # city: all
    assert [s["reason"] for s in types["deposit"]["online_stops"]] == ["Gateway KYC pending for local banks"]
    assert types["deposit"]["online_stops"][0]["city_name"] == "Hyderabad"

    client.post(f"{RULES}/{city['id']}/end", headers=finance["h"], json={"reason": "Gateway live now"})
    ended = client.get(f"{RULES}?state=ended", headers=finance["h"]).json()["items"][0]
    assert ended["ended_by_name"] == "Finance"
    types = {t["purpose"]: t for t in client.get("/v1/payment-settings", headers=world["owner"]["h"]).json()["types"]}
    assert types["deposit"]["online_stops"] == [] and types["deposit"]["online_paused"] is False
    assert types["rent"]["online_paused"] is True  # the owner rule still applies


def test_payment_settings_show_the_expected_fee(client, db, world, pg):  # noqa: F811
    r = client.get("/v1/payment-settings", headers=world["owner"]["h"])
    assert r.status_code == 200, r.text
    assert r.json()["online_fee"] == {"amount_paise": 200_000, "fee_paise": 5310}


def test_the_adapters_read_the_fee_and_disputes():
    rp = gw.RazorpayRoute("rzp_test_x", "secret", "whsec")
    body = json.dumps({"event": "payment.captured", "payload": {"payment": {"entity": {
        "id": "pay_1", "order_id": "order_1", "amount": 200000, "status": "captured", "fee": 5310, "tax": 810,
        "method": "upi",
        "notes": {"reference": "ng_" + "1" * 24}}}}}).encode()
    u = rp.parse_webhook({"x-razorpay-event-id": "evt_1"}, body)
    assert (u.status, u.fee_paise) == ("paid", 5310)
    body = json.dumps({"event": "payment.dispute.lost", "payload": {
        "payment": {"entity": {"id": "pay_1", "order_id": "order_1", "amount": 200000,
                               "notes": {"reference": "ng_" + "1" * 24}}},
        "dispute": {"entity": {"id": "disp_1", "amount": 200000, "reason_code": "fraud", "respond_by": 1}}}}).encode()
    u = rp.parse_webhook({"x-razorpay-event-id": "evt_2"}, body)
    assert (u.status, u.provider_dispute_id, u.dispute_status) == ("dispute", "disp_1", "lost")


# --- the test clock ------------------------------------------------------------------------------------------------

def test_the_test_clock_is_refused_in_production_and_off_by_default(db):
    assert any("TEST_CLOCK" in p for p in check_startup_settings(Settings(app_env="production", test_clock=True)))
    assert settings.test_clock is False
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        with pytest.raises(RuntimeError):
            clock.advance(c, 86_400)
        assert abs(clock.now(c) - datetime.now(UTC)) < timedelta(minutes=1)


def test_a_transfer_goes_to_the_account_the_order_was_made_for(client, db, world, pg, monkeypatch):  # noqa: F811
    """An account change after the payment (migration 076) never redirects that order's transfer."""
    def down(self, **kw):
        raise gw.PaymentProviderError("timeout")
    monkeypatch.setattr(gw.SimulatedPayments, "transfer", down)
    order = paid_link(client, world, moved_in(client, world, pg))
    assert settle()["transfers_sent"] == 0
    first = order["settle_account_id"]
    assert first
    db.execute("UPDATE payment_accounts SET provider_account_id = 'acc_Changed01' WHERE id = %s",
               (order["payment_account_id"],))
    with pytest.raises(psycopg.errors.CheckViolation):  # an order keeps its account
        db.execute("UPDATE payment_orders SET settle_account_id = 'acc_Changed01' WHERE id = %s", (order["id"],))
    db.commit()
    monkeypatch.undo()
    sent = []
    real = gw.SimulatedPayments.transfer
    monkeypatch.setattr(gw.SimulatedPayments, "transfer", lambda self, **kw: sent.append(kw) or real(self, **kw))
    monkeypatch.setattr(gw.SimulatedPayments, "find_transfer", lambda self, **kw: None)
    due_now()
    assert settle()["transfers_sent"] == 1
    assert [kw["account_id"] for kw in sent] == [first]
