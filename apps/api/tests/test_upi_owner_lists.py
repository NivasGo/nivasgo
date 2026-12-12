"""The owner's side of Pay by UPI for the screens (UPI PR 5): Today's "Needs you now" lists payments the tenant says
are paid (Received / Not received from Today), and the received list is where a refund is recorded from."""
from tests.conftest import make_user
from tests.test_bookings import pg  # noqa: F401  (a fixture)
from tests.test_upi_ids import accepted, active_upi, resident_with_rent  # noqa: F401
from tests.test_upi_payments import KAVYA, allow_booking_upi, booking_upi_on

TODAY = "/v1/owner/today"
RECEIVED = "/v1/upi-payments/received-list"


def _upi_items(client, h):
    return [i for i in client.get(TODAY, headers=h).json()["needs_you_now"]["items"] if i["kind"] == "upi_payment"]


def test_today_lists_upi_payments_the_tenant_says_are_paid(client, db, world, pg):  # noqa: F811
    active_upi(client, world)
    kavya = make_user(db, KAVYA, "Kavya Iyer", [("tenant", None)])
    resident_with_rent(client, db, world, pg, KAVYA)
    o = client.post("/v1/me/rent/pay-by-upi", headers=kavya["h"], json={}).json()
    assert _upi_items(client, world["owner"]["h"]) == []  # not until the tenant says it's paid
    client.post("/v1/upi-payments/i-have-paid", headers=kavya["h"],
                json={"payment_id": o["id"], "upi_ref": "412345678901"})

    [item] = _upi_items(client, world["owner"]["h"])
    assert (item["id"], item["ref"], item["purpose"], item["amount_paise"], item["first_name"], item["upi_ref"]) == \
        (o["id"], o["ref"], "rent", 900000, "Kavya", "412345678901")
    assert item["actions"] == ["received", "not_received"] and item["says_paid_at"] and item["deadline"] is None
    assert "@" not in str(item)  # never the UPI ID on Today
    assert len(_upi_items(client, world["warden"]["h"])) == 1
    assert client.get(TODAY, headers=world["staff"]["h"]).status_code == 403  # staff never see payments
    assert _upi_items(client, world["other_owner"]["h"]) == []

    client.post("/v1/upi-payments/received", headers=world["warden"]["h"], json={"payment_id": o["id"]})
    assert _upi_items(client, world["owner"]["h"]) == []


def test_received_list_is_where_refunds_are_recorded(client, db, world, pg, accepted):  # noqa: F811
    active_upi(client, world)
    kavya = make_user(db, KAVYA, "Kavya Iyer", [("tenant", None)])
    resident_with_rent(client, db, world, pg, KAVYA)
    rent = client.post("/v1/me/rent/pay-by-upi", headers=kavya["h"], json={}).json()
    client.post("/v1/upi-payments/received", headers=world["owner"]["h"], json={"payment_id": rent["id"]})
    booking_upi_on(client, world)
    allow_booking_upi(client, world)
    bk = client.post(f"/v1/bookings/{accepted['id']}/pay-by-upi", headers=pg["tenant"]["h"]).json()
    client.post("/v1/upi-payments/received", headers=world["owner"]["h"], json={"payment_id": bk["id"]})

    page = client.get(RECEIVED, headers=world["warden"]["h"]).json()
    by_ref = {i["ref"]: i for i in page["items"]}
    assert set(by_ref) == {rent["ref"], bk["ref"]}
    assert by_ref[rent["ref"]]["refund_blocked"] is None and by_ref[rent["ref"]]["payer_first_name"] == "Kavya"
    assert by_ref[bk["ref"]]["refund_blocked"] == "booking_still_confirmed"
    assert client.get(RECEIVED, headers=world["staff"]["h"]).status_code == 403
    assert client.get(RECEIVED, headers=world["other_owner"]["h"]).json()["items"] == []
    one = client.get(RECEIVED, headers=world["owner"]["h"], params={"limit": 1}).json()
    assert len(one["items"]) == 1 and one["next_cursor"]
    rest = client.get(RECEIVED, headers=world["owner"]["h"], params={"limit": 1, "cursor": one["next_cursor"]})
    assert {one["items"][0]["ref"], rest.json()["items"][0]["ref"]} == {rent["ref"], bk["ref"]}

    r = client.post("/v1/upi-payments/record-refund", headers=world["owner"]["h"],
                    json={"payment_id": rent["id"], "reason": "Paid twice by mistake"})
    assert r.status_code == 201, r.text
    item = next(i for i in client.get(RECEIVED, headers=world["owner"]["h"]).json()["items"] if i["ref"] == rent["ref"])
    assert (item["status"], item["refund_ref"], item["refund_blocked"]) == ("refunded", r.json()["ref"], None)


def test_today_shows_the_hold_end_only_while_it_lasts(client, db, world, pg, accepted):  # noqa: F811
    active_upi(client, world)
    booking_upi_on(client, world)
    allow_booking_upi(client, world)
    o = client.post(f"/v1/bookings/{accepted['id']}/pay-by-upi", headers=pg["tenant"]["h"]).json()
    client.post("/v1/upi-payments/i-have-paid", headers=pg["tenant"]["h"], json={"payment_id": o["id"]})
    [item] = _upi_items(client, world["owner"]["h"])
    assert item["purpose"] == "booking_amount" and item["deadline"]
    db.execute("UPDATE payment_orders SET expires_at = now() - interval '1 hour' WHERE id = %s", (o["id"],))
    [item] = _upi_items(client, world["owner"]["h"])
    assert item["deadline"] is None  # never "held until" a time already past
    db.execute("UPDATE payment_orders SET expires_at = now() + interval '1 hour' WHERE id = %s", (o["id"],))
    r = client.post(f"/v1/bookings/{accepted['id']}/cancel", headers=pg["tenant"]["h"], json={"reason": "Plans moved"})
    assert r.status_code == 200, r.text
    [item] = _upi_items(client, world["owner"]["h"])
    assert item["deadline"] is None  # nor once the booking is cancelled: no bed is held for it
