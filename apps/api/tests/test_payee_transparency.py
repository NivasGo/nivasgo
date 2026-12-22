"""Payee transparency: everywhere a tenant sees a place or pays, the response names who receives the money
(the operator's legal name, else its name), and the gateway's order description says so too."""
from datetime import date

from app import payee
from app.integrations import payments as gw
from tests.test_payments import accepted_booking, complete, moved_in, pg  # noqa: F401  (pg is a fixture)
from tests.test_upi_payments import active_upi, allow_booking_upi, booking_upi_on  # noqa: F401


def set_legal_name(db, world, name="Sri Sai Hostels Pvt Ltd"):
    db.execute("UPDATE operators SET legal_name = %s WHERE id = %s", (name, world["operator_id"]))
    return name


def capture_descriptions(monkeypatch) -> list[str]:
    seen: list[str] = []
    original = gw.SimulatedPayments.create_order

    def create_order(self, req):
        seen.append(req.description)
        return original(self, req)

    monkeypatch.setattr(gw.SimulatedPayments, "create_order", create_order)
    return seen


def test_order_description_keeps_the_payee_and_fits_the_limit():
    d = payee.order_description("Booking amount", "Sri Sai PG", "Sri Sai Hostels")
    assert d == "Booking amount · Sri Sai PG · paid to Sri Sai Hostels"
    long = payee.order_description("Rent", "P" * 400, "Sri Sai Hostels")
    assert len(long) <= payee.DESCRIPTION_MAX and long.endswith(" · paid to Sri Sai Hostels")


def test_booking_payment_names_the_payee_in_order_description_and_status(client, db, world, pg, monkeypatch):  # noqa: F811
    legal = set_legal_name(db, world)
    seen = capture_descriptions(monkeypatch)
    b = accepted_booking(client, world, pg)
    t = pg["tenant"]
    mine = client.get("/v1/me/bookings", headers=t["h"]).json()["items"][0]
    assert mine["listing"]["payee_name"] == legal
    co = client.post(f"/v1/bookings/{b['id']}/pay", headers=t["h"]).json()
    assert seen[-1].startswith("Booking amount · ") and seen[-1].endswith(f" · paid to {legal}")
    status = client.get(f"/v1/payments/{co['reference']}").json()
    assert status["payee_name"] == legal
    assert complete(client, co["reference"]) == "applied"


def test_payee_falls_back_to_the_operator_name(client, db, world, pg):  # noqa: F811
    b = accepted_booking(client, world, pg)
    mine = client.get("/v1/me/bookings", headers=pg["tenant"]["h"]).json()["items"][0]
    assert mine["listing"]["payee_name"] == "Sri Sai Hostels" and b["id"]


def test_pay_link_and_its_order_name_the_payee(client, db, world, pg, monkeypatch):  # noqa: F811
    legal = set_legal_name(db, world)
    seen = capture_descriptions(monkeypatch)
    stay = moved_in(client, world, pg)
    period = date.today().strftime("%Y-%m")
    client.post("/v1/billing/run", headers=world["owner"]["h"], json={"period": period})
    link = client.post(f"/v1/stays/{stay}/payment-link", headers=world["warden"]["h"], json={"purpose": "rent"}).json()
    token = link["url"].rsplit("/", 1)[1].split("?")[0]
    assert client.get(f"/v1/pay/{token}").json()["payee_name"] == legal
    client.post(f"/v1/pay/{token}/start")
    assert seen[-1].startswith("Rent · ") and seen[-1].endswith(f" · paid to {legal}")
    upi = client.post(f"/v1/pay/{token}/pay-by-upi")
    # Pay by UPI may be off for this owner; when it answers, it names the payee too.
    if upi.status_code == 200:
        assert upi.json()["payee_name"] == legal


def test_pay_by_upi_names_the_payee(client, db, world, pg):  # noqa: F811
    from tests.test_upi_ids import accepted  # noqa: F401
    legal = set_legal_name(db, world)
    active_upi(client, world)
    booking_upi_on(client, world)
    allow_booking_upi(client, world)
    b = accepted_booking(client, world, pg)
    r = client.post(f"/v1/bookings/{b['id']}/pay-by-upi", headers=pg["tenant"]["h"])
    assert r.status_code == 200, r.text
    assert r.json()["payee_name"] == legal
