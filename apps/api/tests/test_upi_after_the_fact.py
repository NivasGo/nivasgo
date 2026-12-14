"""Pay by UPI after the fact (ADR 0034 §5, §6; UPI direct PR 3b, migration 069): a booking amount confirmed after its
hold ended (accept again, or record the refund), refunds the owner records, problems reported on a UPI payment, and
deposits by UPI."""
from datetime import UTC, datetime, timedelta

import psycopg
import pytest

from tests.conftest import make_user, resident
from tests.test_bookings import booking_body, pg, run_expiry  # noqa: F401  (pg is a fixture)
from tests.test_upi_ids import accepted, active_upi, outbox, resident_with_rent  # noqa: F401
from tests.test_upi_payments import KAVYA, allow_booking_upi, booking_upi_on

LATE = "/v1/upi-payments/late"


@pytest.fixture()
def late(client, db, world, pg, accepted):  # noqa: F811
    """Priya paid the booking amount by UPI; the hold ended before the owner tapped Received."""
    active_upi(client, world)
    booking_upi_on(client, world)
    allow_booking_upi(client, world)
    o = client.post(f"/v1/bookings/{accepted['id']}/pay-by-upi", headers=pg["tenant"]["h"]).json()
    client.post("/v1/upi-payments/i-have-paid", headers=pg["tenant"]["h"], json={"payment_id": o["id"]})
    run_expiry(datetime.now(UTC) + timedelta(days=3))
    r = client.post("/v1/upi-payments/received", headers=world["owner"]["h"], json={"payment_id": o["id"]})
    assert r.json()["late"] is True
    mine = client.get("/v1/me/upi-payments", headers=pg["tenant"]["h"]).json()["items"][0]
    assert mine["late_because"] == "hold_ended"  # not cancelled: the owner may accept again
    return o | {"booking": accepted}


def test_accept_again_confirms_the_late_booking_when_the_bed_is_free(client, db, world, pg, late):  # noqa: F811
    [item] = client.get(LATE, headers=world["warden"]["h"]).json()["items"]
    assert (item["ref"], item["booking_ref"], item["bed_available"]) == (late["ref"], late["booking"]["ref"], True)
    assert client.get(LATE, headers=world["staff"]["h"]).status_code == 403
    assert client.post(f"{LATE}/confirm-booking", headers=world["other_owner"]["h"],
                       json={"payment_id": late["id"]}).status_code == 404
    # The database allows expired -> confirmed only with a new active hold and the paid UPI booking amount.
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("UPDATE bookings SET status = 'confirmed', paid_reference = %s WHERE id = %s",
                   (late["ref"], late["booking"]["id"]))

    r = client.post(f"{LATE}/confirm-booking", headers=world["owner"]["h"], json={"payment_id": late["id"]})
    assert r.status_code == 200, r.text
    assert r.json() == {"payment_id": late["id"], "booking_ref": late["booking"]["ref"], "booking_status": "confirmed"}
    row = db.execute("SELECT status::text, paid_reference FROM bookings WHERE id = %s", (late["booking"]["id"],))
    assert row.fetchone() == ("confirmed", late["ref"])
    assert db.execute("SELECT count(*) FROM bed_holds WHERE booking_id = %s AND released_at IS NULL",
                      (late["booking"]["id"],)).fetchone()[0] == 1
    assert outbox(db, "booking.confirmed")
    assert client.get(LATE, headers=world["owner"]["h"]).json()["items"] == []
    assert client.post(f"{LATE}/confirm-booking", headers=world["owner"]["h"],
                       json={"payment_id": late["id"]}).json()["code"] == "payment_wrong_state"
    # At move-in the booking amount counts against rent, with the PY- as its proof.
    r = client.post("/v1/stays/move-in", headers=world["owner"]["h"], json={
        "bed_id": late["booking"]["bed_id"], "resident": resident(phone=pg["tenant"]["phone"]),
        "booking_id": late["booking"]["id"]})
    assert r.status_code == 201, r.text
    assert db.execute("SELECT external_ref, method FROM ledger_entries WHERE payment_order_id = %s",
                      (late["id"],)).fetchone() == (late["ref"], "upi")
    # Refunding it after move-out also takes it off the ledger (a reversal), so balances stay right.
    refund = {"payment_id": late["id"], "reason": "Returned the booking amount"}
    assert client.post("/v1/upi-payments/record-refund", headers=world["owner"]["h"],
                       json=refund).json()["code"] == "booking_still_confirmed"
    db.execute("UPDATE bookings SET status = 'moved_out' WHERE id = %s", (late["booking"]["id"],))
    assert client.post("/v1/upi-payments/record-refund", headers=world["owner"]["h"], json=refund).status_code == 201
    assert db.execute("""SELECT count(*) FROM ledger_entries r JOIN ledger_entries e ON e.id = r.reverses_entry_id
                         WHERE e.payment_order_id = %s""", (late["id"],)).fetchone()[0] == 1


def test_bed_taken_meanwhile_then_the_owner_records_the_refund(client, db, world, pg, late):  # noqa: F811
    other = make_user(db, "+919000300077", "Divya Rao", [("tenant", None)])
    b = client.post("/v1/bookings", headers=other["h"], json=booking_body(pg)).json()
    client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=world["owner"]["h"],
                json={"bed_id": late["booking"]["bed_id"]})
    assert client.get(LATE, headers=world["owner"]["h"]).json()["items"][0]["bed_available"] is False
    r = client.post(f"{LATE}/confirm-booking", headers=world["owner"]["h"], json={"payment_id": late["id"]})
    assert r.json()["code"] == "bed_not_available"

    body = {"payment_id": late["id"], "upi_ref": "512345678901", "reason": "The bed was taken; paid back by UPI"}
    [mine] = client.get("/v1/me/upi-payments", headers=pg["tenant"]["h"]).json()["items"]
    assert (mine["status"], mine["late"], mine["refund_ref"], mine["booking_ref"]) == \
        ("paid", True, None, late["booking"]["ref"])  # the tenant sees it's late, and for which booking
    assert client.post("/v1/upi-payments/record-refund", headers=world["warden"]["h"], json=body).status_code == 403
    r = client.post("/v1/upi-payments/record-refund", headers=world["owner"]["h"], json=body)
    assert r.status_code == 201, r.text
    [mine] = client.get("/v1/me/upi-payments", headers=pg["tenant"]["h"]).json()["items"]
    assert (mine["status"], mine["late"], mine["refund_ref"], mine["refund_reason"]) == \
        ("refunded", False, r.json()["ref"], body["reason"])
    assert r.json()["ref"].startswith("RF-") and r.json()["amount_paise"] == 200000
    assert db.execute("SELECT status FROM payment_orders WHERE id = %s", (late["id"],)).fetchone()[0] == "refunded"
    assert db.execute("SELECT payment_method::text, upi_ref, status FROM refunds").fetchone() == \
        ("upi_direct", "512345678901", "processed")
    told = outbox(db, "payment.refund")
    assert told and str(told[0][2]) == str(pg["tenant"]["id"])
    assert db.execute("SELECT 1 FROM audit_log WHERE action = 'upi_payment.refund_recorded'").fetchone()
    assert client.post("/v1/upi-payments/record-refund", headers=world["owner"]["h"],
                       json=body).json()["code"] == "payment_not_refundable"


def test_rent_refund_reverses_the_ledger_and_a_standing_booking_needs_cancelling_first(client, db, world, pg, accepted):  # noqa: F811,E501
    active_upi(client, world)
    kavya = make_user(db, KAVYA, "Kavya Iyer", [("tenant", None)])
    stay = resident_with_rent(client, db, world, pg, KAVYA)
    o = client.post("/v1/me/rent/pay-by-upi", headers=kavya["h"], json={}).json()
    client.post("/v1/upi-payments/received", headers=world["owner"]["h"], json={"payment_id": o["id"]})
    pending = "SELECT rent_outstanding_paise FROM stay_balances WHERE stay_id = %s"
    assert db.execute(pending, (stay,)).fetchone()[0] == 0
    r = client.post("/v1/upi-payments/record-refund", headers=world["owner"]["h"],
                    json={"payment_id": o["id"], "reason": "Paid twice by mistake"})
    assert r.status_code == 201, r.text
    assert db.execute(pending, (stay,)).fetchone()[0] == 900000
    assert db.execute("SELECT count(*) FROM ledger_entries WHERE stay_id = %s AND entry_type = 'reversal'",
                      (stay,)).fetchone()[0] == 1

    # A booking amount that confirmed a booking still standing: cancel first.
    booking_upi_on(client, world)
    allow_booking_upi(client, world)
    b = client.post(f"/v1/bookings/{accepted['id']}/pay-by-upi", headers=pg["tenant"]["h"]).json()
    client.post("/v1/upi-payments/received", headers=world["owner"]["h"], json={"payment_id": b["id"]})
    r = client.post("/v1/upi-payments/record-refund", headers=world["owner"]["h"],
                    json={"payment_id": b["id"], "reason": "Tenant changed plans"})
    assert r.json()["code"] == "booking_still_confirmed"
    assert client.get(LATE, headers=world["owner"]["h"]).json()["items"] == []
    # Once the booking is cancelled, the payment is listed to refund (Accept again can't work for it).
    r = client.post(f"/v1/bookings/{accepted['id']}/cancel", headers=pg["tenant"]["h"],
                    json={"reason": "Found a place nearer office"})
    assert r.status_code == 200, r.text
    [item] = client.get(LATE, headers=world["owner"]["h"]).json()["items"]
    assert (item["ref"], item["booking_status"], item["bed_available"]) == (b["ref"], "cancelled", False)
    [mine] = [o for o in client.get("/v1/me/upi-payments", headers=pg["tenant"]["h"]).json()["items"]
              if o["ref"] == b["ref"]]
    assert mine["late"] is True  # the tenant sees the same: received, holding no booking, a refund to come
    r = client.post("/v1/upi-payments/record-refund", headers=world["owner"]["h"],
                    json={"payment_id": b["id"], "reason": "Tenant changed plans"})
    assert r.status_code == 201, r.text


def test_report_a_problem_with_a_upi_payment_reaches_support(client, db, world, pg):  # noqa: F811
    active_upi(client, world)
    kavya = make_user(db, KAVYA, "Kavya Iyer", [("tenant", None)])
    resident_with_rent(client, db, world, pg, KAVYA)
    lapsed = client.post("/v1/me/rent/pay-by-upi", headers=kavya["h"], json={}).json()
    db.execute("UPDATE payment_orders SET status = 'expired' WHERE id = %s", (lapsed["id"],))
    assert client.post("/v1/upi-payments/report-problem", headers=kavya["h"], json={
        "payment_id": lapsed["id"], "description": "x" * 30}).json()["code"] == "payment_wrong_state"  # never paid
    o = client.post("/v1/me/rent/pay-by-upi", headers=kavya["h"], json={}).json()
    text = "I paid this rent from PhonePe at 6 PM but it was marked not received."
    problem = {"payment_id": o["id"], "description": text, "upi_ref": "612345678901"}
    client.post("/v1/upi-payments/i-have-paid", headers=kavya["h"], json={"payment_id": o["id"]})
    client.post("/v1/upi-payments/not-received", headers=world["owner"]["h"],
                json={"payment_id": o["id"], "reason": "Nothing in my bank"})
    stranger = make_user(db, "+919000300099", "Anil Stranger", [("tenant", None)])
    assert client.post("/v1/upi-payments/report-problem", headers=stranger["h"], json=problem).status_code == 404
    r = client.post("/v1/upi-payments/report-problem", headers=kavya["h"], json=problem)
    assert r.status_code == 201, r.text
    assert client.post("/v1/upi-payments/report-problem", headers=kavya["h"],
                       json=problem).json()["code"] == "dispute_exists"
    [mine] = client.get("/v1/me/disputes", headers=kavya["h"]).json()
    assert (mine["kind"], mine["booking_id"], mine["payment_ref"], mine["upi_ref"]) == \
        ("upi_payment", None, o["ref"], "612345678901")
    [d] = client.get("/v1/admin/disputes", headers=world["admin"]["h"]).json()["items"]
    assert (d["payment_ref"], d["tenant_name"], d["booking_status"]) == (o["ref"], None, None)
    r = client.post(f"/v1/admin/disputes/{d['id']}/resolve", headers=world["admin"]["h"],
                    json={"resolution": "The owner found it and marked it received."})
    assert r.status_code == 200 and r.json()["status"] == "resolved"
    # Until the app shows these answers (UPI PR 4), the tenant gets support's answer in full by message, with the PY-.
    [(_, variables, to_user)] = outbox(db, "upi.problem_resolved")
    assert str(to_user) == str(kavya["id"])
    assert o["ref"] in variables and "The owner found it and marked it received." in variables
    assert outbox(db, "dispute.resolved") == []


def test_deposit_by_upi_for_the_amount_the_owner_asked(client, db, world, pg):  # noqa: F811
    active_upi(client, world)
    kavya = make_user(db, KAVYA, "Kavya Iyer", [("tenant", None)])
    stay = resident_with_rent(client, db, world, pg, KAVYA)
    assert client.post("/v1/me/deposit/pay-by-upi", headers=kavya["h"],
                       json={}).json()["code"] == "deposit_not_requested"
    r = client.post(f"/v1/stays/{stay}/payment-link", headers=world["owner"]["h"],
                    json={"purpose": "deposit", "amount_paise": 1000000})
    assert r.status_code == 201, r.text
    held = "SELECT deposit_held_paise FROM stay_balances WHERE stay_id = %s"
    before = db.execute(held, (stay,)).fetchone()[0]  # (the move-in helper recorded a deposit already)
    o = client.post("/v1/me/deposit/pay-by-upi", headers=kavya["h"], json={}).json()
    assert (o["purpose"], o["amount_paise"]) == ("deposit", 1000000)
    client.post("/v1/upi-payments/received", headers=world["owner"]["h"], json={"payment_id": o["id"]})
    assert db.execute(held, (stay,)).fetchone()[0] - before == 1000000
    # The owner's deposit request is fulfilled: it can't be paid a second time, by UPI or by its link.
    assert db.execute("SELECT status::text FROM payment_links WHERE stay_id = %s AND purpose = 'deposit'",
                      (stay,)).fetchone()[0] == "paid"
    assert client.post("/v1/me/deposit/pay-by-upi", headers=kavya["h"],
                       json={}).json()["code"] == "deposit_not_requested"
    # A deposit already settled at move-out isn't refunded here as well.
    db.execute("""INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, reason)
                  VALUES (%s, 'deposit_deduction', 50000, 'Broken window latch')""", (stay,))
    r = client.post("/v1/upi-payments/record-refund", headers=world["owner"]["h"],
                    json={"payment_id": o["id"], "reason": "Returning the deposit"})
    assert r.json()["code"] == "payment_not_refundable"


def test_pay_options_say_which_ways_to_pay_and_why_not(client, db, world, pg, accepted):  # noqa: F811
    opts = "/v1/me/pay-options"
    q = {"purpose": "booking_amount", "booking_id": accepted["id"]}
    stranger = make_user(db, "+919000300098", "Anil Stranger", [("tenant", None)])
    assert client.get(opts, headers=stranger["h"], params=q).status_code == 404
    r = client.get(opts, headers=pg["tenant"]["h"], params=q)
    assert r.status_code == 200, r.text
    assert r.json()["upi"] == {"offered": False, "reason": "off_by_owner"}  # booking amounts: UPI off by default
    assert "upi_id" not in r.text
    active_upi(client, world)
    booking_upi_on(client, world)
    assert client.get(opts, headers=pg["tenant"]["h"], params=q).json()["upi"]["reason"] == "upi_new_owner"
    allow_booking_upi(client, world)
    assert client.get(opts, headers=pg["tenant"]["h"], params=q).json()["upi"] == {"offered": True, "reason": None}

    # Rent: the caller's current stay; someone with none gets 404.
    assert client.get(opts, headers=stranger["h"], params={"purpose": "rent"}).json()["code"] == "stay_not_found"
    kavya = make_user(db, KAVYA, "Kavya Iyer", [("tenant", None)])
    stay = resident_with_rent(client, db, world, pg, KAVYA)
    assert client.get(opts, headers=kavya["h"], params={"purpose": "rent"}).json()["upi"]["offered"] is True
    # The public pay link page says whether Pay by UPI is offered, never the UPI ID itself.
    link = client.post(f"/v1/stays/{stay}/payment-link", headers=world["owner"]["h"],
                       json={"purpose": "rent", "amount_paise": 900000}).json()
    token = link["url"].split("?")[0].rstrip("/").split("/")[-1]
    page = client.get(f"/v1/pay/{token}")
    assert page.status_code == 200 and page.json()["upi_offered"] is True and "@" not in page.text


def test_a_wrong_payee_name_can_be_reported_before_paying(client, db, world, pg):  # noqa: F811
    """Design 2: "A different name? Don't pay: use Report a problem" works on the open order."""
    active_upi(client, world)
    kavya = make_user(db, KAVYA, "Kavya Iyer", [("tenant", None)])
    resident_with_rent(client, db, world, pg, KAVYA)
    o = client.post("/v1/me/rent/pay-by-upi", headers=kavya["h"], json={}).json()
    assert (o["status"], o["tenant_upi_ref"], o["booking_ref"], o["receipt_number"]) == ("created", None, None, None)
    r = client.post("/v1/upi-payments/report-problem", headers=kavya["h"], json={
        "payment_id": o["id"], "description": "My UPI app shows a different name for this UPI ID."})
    assert r.status_code == 201, r.text
    # Once received, the tenant's view carries the UPI reference they gave and the receipt number.
    client.post("/v1/upi-payments/i-have-paid", headers=kavya["h"],
                json={"payment_id": o["id"], "upi_ref": "712345678901"})
    client.post("/v1/upi-payments/received", headers=world["owner"]["h"], json={"payment_id": o["id"]})
    [mine] = client.get("/v1/me/upi-payments", headers=kavya["h"]).json()["items"]
    assert mine["tenant_upi_ref"] == "712345678901" and mine["receipt_number"]


def test_pay_link_by_upi_needs_no_login_and_only_reaches_its_own_payment(client, db, world, pg):  # noqa: F811
    """Pay by UPI and I've paid straight from the link (the app or the web page): its token is the only credential,
    for that one payment; the link's amount, never another stay's or payment's (Srini, 2026-12-13)."""
    active_upi(client, world)
    kavya = make_user(db, KAVYA, "Kavya Iyer", [("tenant", None)])
    stay = resident_with_rent(client, db, world, pg, KAVYA)  # pending rent 9,000
    link = client.post(f"/v1/stays/{stay}/payment-link", headers=world["owner"]["h"],
                       json={"purpose": "rent", "amount_paise": 400000}).json()
    assert "?lang=" in link["url"] and "PY-" not in link["url"]
    token = link["url"].split("?")[0].rstrip("/").split("/")[-1]
    assert client.post(f"/v1/pay/{token}/i-have-paid", json={}).json()["code"] == "payment_not_found"  # not started
    assert client.post("/v1/pay/" + "x" * 22 + "/pay-by-upi").json()["code"] == "pay_link_not_found"
    r = client.post(f"/v1/pay/{token}/pay-by-upi")  # no login
    assert r.status_code == 200, r.text
    o = r.json()
    assert (o["purpose"], o["amount_paise"], o["stay_ref"]) == ("rent", 400000, db.execute(
        "SELECT ref FROM stays WHERE id = %s", (stay,)).fetchone()[0])  # the link's amount, not the pending rent
    assert client.post(f"/v1/pay/{token}/pay-by-upi").json()["id"] == o["id"]  # the same payment again
    assert db.execute("SELECT payer_user_id FROM payment_orders WHERE id = %s", (o["id"],)).fetchone()[0] == \
        kavya["id"]  # shows in the resident's own payments when they have an account
    paid = client.post(f"/v1/pay/{token}/i-have-paid", json={"upi_ref": "712345678902"}).json()
    assert (paid["status"], paid["tenant_upi_ref"]) == ("pending", "712345678902")
    for _ in range(30):  # the page re-reads it while the owner answers: never runs out, never opens a new one
        assert client.get(f"/v1/pay/{token}/upi").json()["id"] == o["id"]
    client.post("/v1/upi-payments/received", headers=world["owner"]["h"], json={"payment_id": o["id"]})
    assert client.get(f"/v1/pay/{token}").json()["status"] == "paid"
    done = client.get(f"/v1/pay/{token}/upi").json()  # after Received: the outcome and the receipt, not an error
    assert done["status"] == "paid" and done["receipt_number"]
    assert client.post(f"/v1/pay/{token}/pay-by-upi").json()["code"] == "pay_link_inactive"
    assert client.post(f"/v1/pay/{token}/i-have-paid", json={}).json()["code"] == "pay_link_inactive"


def test_a_replaced_or_expired_pay_link_reaches_nothing(client, db, world, pg):  # noqa: F811
    active_upi(client, world)
    stay = resident_with_rent(client, db, world, pg, KAVYA)
    first = client.post(f"/v1/stays/{stay}/payment-link", headers=world["owner"]["h"],
                        json={"purpose": "rent", "amount_paise": 400000}).json()["url"]
    second = client.post(f"/v1/stays/{stay}/payment-link", headers=world["owner"]["h"],
                         json={"purpose": "rent", "amount_paise": 500000}).json()["url"]
    old, new = (u.split("?")[0].rsplit("/", 1)[1] for u in (first, second))
    assert client.post(f"/v1/pay/{old}/pay-by-upi").json()["code"] == "pay_link_inactive"  # replaced
    db.execute("UPDATE payment_links SET expires_at = now() - interval '1 minute' WHERE status = 'active'")
    assert client.post(f"/v1/pay/{new}/pay-by-upi").json()["code"] == "pay_link_inactive"  # expired


def test_not_received_from_a_pay_link_reaches_a_resident_without_an_account(client, db, world, pg):  # noqa: F811
    active_upi(client, world)
    stay = resident_with_rent(client, db, world, pg, "+919000300055")  # nobody has an account on this mobile
    url = client.post(f"/v1/stays/{stay}/payment-link", headers=world["owner"]["h"],
                      json={"purpose": "rent", "amount_paise": 400000}).json()["url"]
    token = url.split("?")[0].rsplit("/", 1)[1]
    assert client.get(f"/v1/pay/{token}/upi").json()["code"] == "payment_not_found"  # nothing opened yet
    o = client.post(f"/v1/pay/{token}/pay-by-upi").json()
    client.post(f"/v1/pay/{token}/i-have-paid", json={})
    r = client.post("/v1/upi-payments/not-received", headers=world["owner"]["h"],
                    json={"payment_id": o["id"], "reason_code": "not_in_account"})
    assert r.status_code == 200, r.text
    assert [to for to, _, _ in outbox(db, "upi.not_received")] == ["+919000300055"]
    seen = client.get(f"/v1/pay/{token}/upi").json()  # the page shows the owner's answer, not a fresh payment
    assert (seen["id"], seen["status"]) == (o["id"], "failed")
