"""The QA Razorpay proof only ever runs on QA (staging) with Razorpay TEST keys."""
import psycopg
import pytest
from psycopg.rows import dict_row

from app.config import settings
from scripts import qa_razorpay_proof as proof
from tests.conftest import TEST_DSN, make_user
from tests.test_payments import complete


@pytest.mark.parametrize("env, provider, key", [
    ("production", "razorpay", "rzp_test_x"),   # never PROD
    ("development", "razorpay", "rzp_test_x"),  # never a laptop or CI
    ("staging", "simulated", "rzp_test_x"),     # only the real gateway
    ("staging", "razorpay", "rzp_live_x"),      # never live keys
])
def test_refuses_outside_qa_test_mode(monkeypatch, env, provider, key):
    monkeypatch.setattr(settings, "app_env", env)
    monkeypatch.setattr(settings, "payments_provider", provider)
    monkeypatch.setattr(settings, "razorpay_key_id", key)
    with pytest.raises(SystemExit):
        proof.guard()


def test_runs_on_qa_with_test_keys(monkeypatch):
    monkeypatch.setattr(settings, "app_env", "staging")
    monkeypatch.setattr(settings, "payments_provider", "razorpay")
    monkeypatch.setattr(settings, "razorpay_key_id", "rzp_test_x")
    monkeypatch.setattr(settings, "razorpay_key_secret", "s")
    assert proof.guard().name == "razorpay"


@pytest.fixture()
def listed_pg(client, db, world, girls_pg):
    pid = girls_pg["property"]["id"]
    client.post(f"/v1/properties/{pid}/vacancy/confirm", headers=world["owner"]["h"])
    return {"id": pid, "tenant": make_user(db, "+919000300001", "Priya Reddy", [("tenant", None)])}


def test_booking_order_is_accepted_payable_and_rerunnable(client, db, world, listed_pg, monkeypatch):
    """prepare's booking-amount order: request + accept (bed held) + order through the app's own functions; a rerun
    cancels the previous proof booking instead of piling up open requests; paying it confirms the booking."""
    monkeypatch.setattr(proof, "DEMO_TENANT_PHONE", listed_pg["tenant"]["phone"])
    stay = {"property_id": listed_pg["id"], "operator_id": world["operator_id"]}
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        first = proof._booking_order(c, stay)
        c.commit()
        assert first["purpose"] == "booking_amount" and first["status"] == "created"
        assert c.execute("SELECT status FROM bookings WHERE id = %s", (first["booking_id"],)).fetchone()["status"] \
            == "accepted"
        again = proof._booking_order(c, stay)
        c.commit()
        assert c.execute("SELECT status FROM bookings WHERE id = %s", (first["booking_id"],)).fetchone()["status"] \
            == "cancelled"
    assert complete(client, again["reference"]) == "applied"
    assert db.execute("SELECT status FROM bookings WHERE id = %s", (again["booking_id"],)).fetchone()[0] == "confirmed"
