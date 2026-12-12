"""Changing a UPI ID, NivasGo's check of its name, and who may see it (ADR 0034, UPI direct PR 2, migration 067).

Srini's rules (2026-12-11): the UPI ID and UPI name are personal data, seen only by a tenant with an accepted
booking or a current stay at that property, never in public endpoints, logs, URLs or errors; each payment keeps
the UPI ID it was sent to (rows are snapshots); a change tells tenants with a booking amount or rent to pay.
"""
import json
import logging
from datetime import date, timedelta

import psycopg
import pytest
from psycopg.rows import dict_row

from app.notifications.adapters import build_adapters
from app.notifications.service import drain
from tests.conftest import TEST_DSN, make_user
from tests.test_bookings import booking_body, pg  # noqa: F401  (pg is a fixture)
from tests.test_stays_and_vacancy import move_in

URL = "/v1/payment-settings"
CHECKS = "/v1/admin/upi-id-checks"
OLD, NEW = "ramesh.kumar@okhdfc", "srisai.hostels@ybl"


def stale_reauth(db, user_id):
    db.execute("UPDATE auth_sessions SET reauth_at = now() - interval '1 hour' WHERE user_id = %s", (user_id,))


def add(client, world, upi, name="RAMESH KUMAR", property_id=None):
    return client.post(f"{URL}/upi-ids", headers=world["owner"]["h"],
                       json={"upi_id": upi, "upi_name": name, "property_id": property_id})


def waiting_id(client, world, upi):
    return next(u["id"] for u in add(client, world, upi).json()["upi_ids"]
                if u["upi_id"] == upi and u["status"] == "waiting_check")


def active_upi(client, world, upi=OLD):
    """Add the operator's UPI ID and have NivasGo accept it."""
    r = client.post(f"{CHECKS}/{waiting_id(client, world, upi)}/matches", headers=world["admin"]["h"])
    assert r.status_code == 200, r.text


def outbox(db, event_key):
    return db.execute("SELECT to_address, variables::text, recipient_user_id FROM notifications_outbox "
                      "WHERE event_key = %s ORDER BY id", (event_key,)).fetchall()


@pytest.fixture()
def accepted(client, db, world, pg):  # noqa: F811
    """Priya's request to book, accepted (bed held, booking amount to pay)."""
    b = client.post("/v1/bookings", headers=pg["tenant"]["h"], json=booking_body(pg)).json()
    bed = client.get(f"/v1/owner/bookings/{b['id']}/beds", headers=world["owner"]["h"]).json()[0]["bed_id"]
    r = client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=world["owner"]["h"], json={"bed_id": bed})
    assert r.status_code == 200, r.text
    return b | {"bed_id": bed}


def resident_with_rent(client, db, world, pg, phone="+919000400011"):  # noqa: F811
    bed = pg["r102"]["beds"][0]["id"]
    r = move_in(client, world["owner"]["h"], bed, phone=phone, full_name="Kavya Iyer")
    assert r.status_code == 201, r.text
    db.execute("""INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, period, created_by)
                  VALUES (%s, 'rent_due', 900000, %s, %s)""",
               (r.json()["id"], date.today().replace(day=1), world["owner"]["id"]))
    return r.json()["id"]


def test_adding_needs_confirm_its_you_and_tells_the_owners(client, db, world, girls_pg):
    h = world["owner"]["h"]
    stale_reauth(db, world["owner"]["id"])
    r = add(client, world, OLD)
    assert r.status_code == 403 and r.json()["code"] == "reauth_required"
    assert not db.execute("SELECT 1 FROM operator_upi_ids").fetchone()

    db.execute("UPDATE auth_sessions SET reauth_at = now() WHERE user_id = %s", (world["owner"]["id"],))
    r = add(client, world, "  Ramesh.Kumar@OKHDFC ", "  RAMESH   KUMAR ")
    assert r.status_code == 201, r.text
    [u] = r.json()["upi_ids"]
    assert (u["upi_id"], u["upi_name"], u["status"]) == (OLD, "RAMESH KUMAR", "waiting_check")
    assert [t["upi"]["reason"] for t in r.json()["types"] if t["purpose"] == "rent"] == ["upi_waiting_check"]
    # The owner hears of it (a security notice), without the UPI ID in the message.
    told = outbox(db, "upi.added")
    assert told and {str(t[2]) for t in told} == {str(world["owner"]["id"])}
    assert all(OLD not in t[1] for t in told) and json.loads(told[0][1]) == {"scope": "Sri Sai Hostels"}
    # Audited, without the UPI ID or name.
    detail = db.execute("SELECT detail::text FROM audit_log WHERE action = 'upi_id.add'").fetchone()[0]
    assert OLD not in detail and "RAMESH" not in detail

    # The same again: nothing to change. A wrong one: 422 that never repeats what was typed.
    assert add(client, world, OLD).json()["code"] == "upi_id_unchanged"
    for bad in ("ramesh kumar@okhdfc", "9000200001", "x@1bank", "ramesh@"):
        r = add(client, world, bad)
        assert (r.status_code, r.json()["code"]) == (422, "upi_id_invalid") and bad not in r.text
    r = add(client, world, NEW, name="R")
    assert r.json()["code"] == "upi_name_invalid" and NEW not in r.text
    # A second change while the first waits replaces the waiting one.
    r = add(client, world, NEW)
    assert [(u["upi_id"], u["status"]) for u in r.json()["upi_ids"]] == [(NEW, "waiting_check")]
    # Wardens and staff can't; nor can another operator's owner touch this operator's property.
    for who in ("warden", "staff"):
        assert client.post(f"{URL}/upi-ids", headers=world[who]["h"],
                           json={"upi_id": OLD, "upi_name": "RAMESH KUMAR"}).status_code == 403
    r = client.post(f"{URL}/upi-ids", headers=world["other_owner"]["h"],
                    json={"upi_id": OLD, "upi_name": "SOMEONE", "property_id": girls_pg["property"]["id"]})
    assert r.status_code == 404
    assert client.post(f"{URL}/upi-ids", headers=h, json={"upi_id": OLD, "upi_name": "RAMESH KUMAR",
                                                          "property_id": girls_pg["property"]["id"]}).status_code == 201


def test_a_change_waits_for_the_check_then_tenants_with_something_to_pay_are_told(client, db, world, pg, accepted):  # noqa: F811
    h, t = world["owner"]["h"], pg["tenant"]
    client.put(f"{URL}/types", headers=h, json={"purpose": "booking_amount", "upi_enabled": True,
                                                "online_enabled": True})
    active_upi(client, world)
    kavya = "+919000400011"
    resident_with_rent(client, db, world, pg, kavya)
    assert not outbox(db, "upi.changed")  # the first UPI ID is not a change

    new_id = waiting_id(client, world, NEW)
    # Until NivasGo checks the new one, tenants keep paying the old, checked UPI ID.
    [p] = client.get("/v1/me/upi-payees", headers=t["h"]).json()["items"]
    assert (p["upi_id"], p["upi_name"], p["booking_ref"]) == (OLD, "RAMESH KUMAR", accepted["ref"])
    assert [u["status"] for u in client.get(URL, headers=h).json()["upi_ids"]] == ["active", "waiting_check"]

    # The admin sees it next to the owner's details; the read is audit-logged.
    q = client.get(CHECKS, headers=world["admin"]["h"])
    assert q.status_code == 200, q.text
    [c] = q.json()["items"]
    assert (c["upi_id"], c["current_upi_name"], c["operator_name"], c["owner_names"]) == \
        (NEW, "RAMESH KUMAR", "Sri Sai Hostels", ["Ramesh Kumar"])
    read = db.execute("SELECT detail::text FROM audit_log WHERE action = 'upi_id.check_queue_read'").fetchall()
    assert read and new_id in read[-1][0] and NEW not in read[-1][0]

    r = client.post(f"{CHECKS}/{new_id}/matches", headers=world["admin"]["h"])
    assert r.status_code == 200 and r.json()["status"] == "active"
    [p] = client.get("/v1/me/upi-payees", headers=t["h"]).json()["items"]
    assert p["upi_id"] == NEW
    assert [(u["upi_id"], u["status"]) for u in client.get(URL, headers=h).json()["upi_ids"]] == [(NEW, "active")]
    assert db.execute("SELECT status FROM operator_upi_ids WHERE upi_id = %s", (OLD,)).fetchone()[0] == "replaced"

    # Priya (booking amount) and Kavya (pending rent) are told, in their language, without the UPI ID.
    told = outbox(db, "upi.changed")
    assert {t["phone"], kavya} <= {x[0] for x in told}
    assert all(NEW not in x[1] and OLD not in x[1] for x in told)
    assert any(accepted["ref"] in x[1] for x in told)  # the booking's link
    assert outbox(db, "upi.checked")
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'upi_id.check_matches'").fetchone()[0] == 2


def test_doesnt_match_keeps_the_old_one_and_tells_the_owner_why(client, db, world):
    active_upi(client, world)
    new_id = waiting_id(client, world, NEW)
    admin = world["admin"]["h"]
    r = client.post(f"{CHECKS}/{new_id}/does-not-match", headers=admin, json={"reason": "no"})
    assert r.status_code == 422
    reason = "The UPI name is not the owner's or the business's name"
    r = client.post(f"{CHECKS}/{new_id}/does-not-match", headers=admin, json={"reason": reason})
    assert r.status_code == 200 and r.json()["status"] == "check_failed"
    body = client.get(URL, headers=world["owner"]["h"]).json()
    assert [(u["upi_id"], u["status"], u["check_note"]) for u in body["upi_ids"]] == \
        [(OLD, "active", None), (NEW, "check_failed", reason)]
    assert [t["upi"]["offered"] for t in body["types"] if t["purpose"] == "rent"] == [True]
    [(_, variables, _)] = outbox(db, "upi.check_failed")[:1]
    assert reason in variables and NEW not in variables
    assert not outbox(db, "upi.changed")

    # Checked once; unknown rows 404; owners, wardens and support can't check; nobody checks their own.
    assert client.post(f"{CHECKS}/{new_id}/matches", headers=admin).json()["code"] == "upi_check_wrong_state"
    assert client.post(f"{CHECKS}/00000000-0000-0000-0000-000000000000/matches",
                       headers=admin).json()["code"] == "upi_check_not_found"
    again = waiting_id(client, world, "srisai.pg@paytm")
    for who in ("owner", "warden"):
        assert client.post(f"{CHECKS}/{again}/matches", headers=world[who]["h"]).status_code == 403
        assert client.get(CHECKS, headers=world[who]["h"]).status_code == 403
    support = make_user(db, "+919000200071", "Support Sita", [("support", None)], mfa=True)
    assert client.get(CHECKS, headers=support["h"]).status_code == 403
    finance = make_user(db, "+919000200072", "Finance Kiran", [("finance", None)], mfa=True)
    assert client.get(CHECKS, headers=finance["h"]).status_code == 200
    # Someone who added a UPI ID (here, a finance account) never checks it.
    db.execute("UPDATE operator_upi_ids SET status = 'replaced', replaced_at = now() WHERE id = %s", (again,))
    own = db.execute("""INSERT INTO operator_upi_ids (operator_id, upi_id, upi_name, created_by)
                        VALUES (%s, 'kiran.self@ybl', 'KIRAN', %s) RETURNING id""",
                     (world["operator_id"], finance["id"])).fetchone()[0]
    r = client.post(f"{CHECKS}/{own}/matches", headers=finance["h"])
    assert (r.status_code, r.json()["code"]) == (403, "upi_check_own")


def test_only_a_tenant_with_an_accepted_booking_or_a_stay_there_sees_it(client, db, world, pg):  # noqa: F811
    active_upi(client, world)
    t = pg["tenant"]
    stranger = make_user(db, "+919000300099", "Anil Stranger", [("tenant", None)])
    # A request not yet accepted: nothing.
    b = client.post("/v1/bookings", headers=t["h"], json=booking_body(pg)).json()
    assert client.get("/v1/me/upi-payees", headers=t["h"]).json()["items"] == []
    bed = client.get(f"/v1/owner/bookings/{b['id']}/beds", headers=world["owner"]["h"]).json()[0]["bed_id"]
    client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=world["owner"]["h"], json={"bed_id": bed})
    assert [p["upi_id"] for p in client.get("/v1/me/upi-payees", headers=t["h"]).json()["items"]] == [OLD]
    # Someone unrelated, the other operator's owner and a signed-out caller: nothing.
    assert client.get("/v1/me/upi-payees", headers=stranger["h"]).json()["items"] == []
    assert client.get("/v1/me/upi-payees", headers=world["other_owner"]["h"]).json()["items"] == []
    assert client.get("/v1/me/upi-payees").status_code == 401
    assert client.get(URL, headers=world["other_owner"]["h"]).json()["upi_ids"] == []
    # A resident (matched by mobile) sees it while they live there; not after moving out.
    kavya = make_user(db, "+919000400011", "Kavya Iyer", [("tenant", None)])
    stay = resident_with_rent(client, db, world, pg, kavya["phone"])
    [p] = client.get("/v1/me/upi-payees", headers=kavya["h"]).json()["items"]
    assert (p["upi_id"], p["stay_ref"] is not None) == (OLD, True)
    db.execute("UPDATE stays SET move_out_date = current_date WHERE id = %s", (stay,))
    assert client.get("/v1/me/upi-payees", headers=kavya["h"]).json()["items"] == []
    # Never in public listings.
    listing = client.get(f"/v1/public/listings/{pg['slug']}")
    assert listing.status_code == 200 and OLD not in listing.text and "RAMESH KUMAR" not in listing.text.upper()


def test_a_property_override_wins_and_ending_it_goes_back_with_tenants_told(client, db, world, pg, accepted):  # noqa: F811
    client.put(f"{URL}/types", headers=world["owner"]["h"],
               json={"purpose": "booking_amount", "upi_enabled": True, "online_enabled": False})
    active_upi(client, world)
    own = next(u["id"] for u in add(client, world, NEW, "SRI SAI LADIES HOSTEL", pg["id"]).json()["upi_ids"]
               if u["property_id"] == pg["id"])
    client.post(f"{CHECKS}/{own}/matches", headers=world["admin"]["h"])
    [p] = client.get("/v1/me/upi-payees", headers=pg["tenant"]["h"]).json()["items"]
    assert (p["upi_id"], p["upi_name"]) == (NEW, "SRI SAI LADIES HOSTEL")
    assert len(outbox(db, "upi.changed")) >= 1  # the property's payments moved from OLD to NEW

    stale_reauth(db, world["owner"]["id"])
    r = client.post(f"{URL}/upi-ids/end-override", headers=world["owner"]["h"], json={"property_id": pg["id"]})
    assert r.json()["code"] == "reauth_required"
    db.execute("UPDATE auth_sessions SET reauth_at = now() WHERE user_id = %s", (world["owner"]["id"],))
    before = len(outbox(db, "upi.changed"))
    r = client.post(f"{URL}/upi-ids/end-override", headers=world["owner"]["h"], json={"property_id": pg["id"]})
    assert r.status_code == 200, r.text
    assert [p["upi_id"] for p in client.get("/v1/me/upi-payees", headers=pg["tenant"]["h"]).json()["items"]] == [OLD]
    assert len(outbox(db, "upi.changed")) > before
    r = client.post(f"{URL}/upi-ids/end-override", headers=world["owner"]["h"], json={"property_id": pg["id"]})
    assert r.json()["code"] == "upi_id_not_found"
    r = client.post(f"{URL}/upi-ids/end-override", headers=world["other_owner"]["h"], json={"property_id": pg["id"]})
    assert r.status_code == 404


def test_rows_are_snapshots_that_only_move_forward(client, db, world):
    active_upi(client, world)
    row = db.execute("SELECT id FROM operator_upi_ids").fetchone()[0]
    for sql in ("UPDATE operator_upi_ids SET upi_id = 'someone.else@ybl' WHERE id = %s",
                "UPDATE operator_upi_ids SET upi_name = 'SOMEONE ELSE' WHERE id = %s",
                "UPDATE operator_upi_ids SET status = 'waiting_check' WHERE id = %s",
                "UPDATE operator_upi_ids SET check_note = 'changed my mind' WHERE id = %s",
                "DELETE FROM operator_upi_ids WHERE id = %s"):
        with pytest.raises(psycopg.errors.CheckViolation):
            db.execute(sql, (row,))
    # A second active one in the same scope is refused; whoever added it can't be the one who checked it.
    with pytest.raises(psycopg.errors.UniqueViolation):
        db.execute("""INSERT INTO operator_upi_ids (operator_id, upi_id, upi_name, status, checked_by, checked_at,
                          created_by) VALUES (%s, 'two@ybl', 'TWO', 'active', %s, now(), %s)""",
                   (world["operator_id"], world["admin"]["id"], world["owner"]["id"]))
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("""INSERT INTO operator_upi_ids (operator_id, upi_id, upi_name, status, checked_by, checked_at,
                          created_by) VALUES (%s, 'own@ybl', 'OWN', 'check_failed', %s, now(), %s)""",
                   (world["operator_id"], world["owner"]["id"], world["owner"]["id"]))


def test_no_log_line_audit_detail_or_message_carries_a_upi_id(client, db, world, pg, accepted, caplog):  # noqa: F811
    caplog.set_level(logging.DEBUG)
    client.put(f"{URL}/types", headers=world["owner"]["h"],
               json={"purpose": "booking_amount", "upi_enabled": True, "online_enabled": True})
    active_upi(client, world)
    add(client, world, "not valid@okhdfc")
    new_id = waiting_id(client, world, NEW)
    client.get(CHECKS, headers=world["admin"]["h"])
    client.post(f"{CHECKS}/{new_id}/matches", headers=world["admin"]["h"])
    client.get("/v1/me/upi-payees", headers=pg["tenant"]["h"])
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:  # send everything queued (simulated adapters)
        drain(c, build_adapters())
        c.commit()
    logged = "\n".join(rec.getMessage() for rec in caplog.records)
    for secret in (OLD, NEW, "not valid@okhdfc", "RAMESH KUMAR"):
        assert secret not in logged
        for table, col in (("audit_log", "detail::text"), ("notifications_outbox", "variables::text"),
                           ("notifications_outbox", "coalesce(last_error, '')")):
            assert not db.execute(f"SELECT 1 FROM {table} WHERE {col} ILIKE %s", (f"%{secret}%",)).fetchone()
    assert db.execute("SELECT count(*) FROM notifications_outbox WHERE event_key LIKE 'upi.%%'").fetchone()[0] > 0


def test_upi_notices_are_in_the_catalog_in_both_languages_without_a_upi_id():
    from app.notifications.catalog import CATALOG
    for event in ("upi.added", "upi.checked", "upi.check_failed", "upi.changed"):
        langs = {(t.channel, t.language) for t in CATALOG if t.event_key == event}
        assert {("sms_dlt", "en"), ("sms_dlt", "te"), ("whatsapp", "en"), ("whatsapp", "te"),
                ("push_expo", "en"), ("push_expo", "te")} <= langs
        assert all("upi_id" not in t.variables for t in CATALOG if t.event_key == event)



def test_review_fixes_offered_rules_owner_notice_files_and_reason(client, db, world, pg, accepted, monkeypatch):  # noqa: F811
    from app.config import settings
    h = world["owner"]["h"]
    active_upi(client, world)
    # Online only for every payment type (online working): the tenant has no use for the UPI ID, so it isn't shown.
    for purpose in ("booking_amount", "rent", "deposit"):
        client.put(f"{URL}/types", headers=h, json={"purpose": purpose, "upi_enabled": False, "online_enabled": True})
    [p] = client.get("/v1/me/upi-payees", headers=pg["tenant"]["h"]).json()["items"]
    assert (p["upi_id"], p["upi_name"], p["reason"]) == (None, None, "upi_not_offered")
    # Online can't be used now: UPI is the fallback, so the tenant sees it and is told when it changes.
    monkeypatch.setattr(settings, "payments_provider", "none")
    assert client.get("/v1/me/upi-payees", headers=pg["tenant"]["h"]).json()["items"][0]["upi_id"] == OLD
    client.post(f"{CHECKS}/{waiting_id(client, world, NEW)}/matches", headers=world["admin"]["h"])
    assert pg["tenant"]["phone"] in {x[0] for x in outbox(db, "upi.changed")}

    # Ending a property's own UPI ID tells the owners (security notice, at once).
    own = next(u["id"] for u in add(client, world, "ladies.hostel@ybl", "SRI SAI", pg["id"]).json()["upi_ids"]
               if u["property_id"] == pg["id"])
    client.post(f"{CHECKS}/{own}/matches", headers=world["admin"]["h"])
    client.post(f"{URL}/upi-ids/end-override", headers=h, json={"property_id": pg["id"]})
    removed = outbox(db, "upi.removed")
    assert removed and json.loads(removed[0][1]) == {"scope": "Sri Sai Ladies Hostel"}

    # A reason that is only spaces around a short word is a clean 422, not a database error.
    waiting = waiting_id(client, world, "third.id@ybl")
    r = client.post(f"{CHECKS}/{waiting}/does-not-match", headers=world["admin"]["h"], json={"reason": "     no"})
    assert (r.status_code, r.json()["code"]) == (422, "validation_failed")

    # The checker may open the owner's verified documents listed beside the UPI ID.
    from tests.conftest import completed_upload
    upload = completed_upload(db, world["owner"]["id"], pg["id"])
    d = client.post(f"/v1/properties/{pg['id']}/compliance-documents", headers=h, json={
        "doc_type": "fire_noc", "doc_number": "F-1", "issued_on": "2025-01-01",
        "expires_on": str(date.today() + timedelta(days=365)), "upload_id": upload}).json()
    assert client.post(f"/v1/admin/compliance-documents/{d['id']}/verify",
                       headers=world["admin"]["h"]).status_code == 200
    finance = make_user(db, "+919000200072", "Finance Kiran", [("finance", None)], mfa=True)
    [c] = client.get(CHECKS, headers=finance["h"]).json()["items"]
    assert [d["upload_id"] for d in c["documents"]] == [upload]
    assert client.get(f"/v1/files/{upload}", headers=finance["h"]).status_code != 404  # allowed (scan state aside)
    stranger = make_user(db, "+919000300099", "Anil Stranger", [("tenant", None)])
    assert client.get(f"/v1/files/{upload}", headers=stranger["h"]).status_code == 404
