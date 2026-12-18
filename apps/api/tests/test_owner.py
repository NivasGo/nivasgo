"""Phase 5: owner console API."""
from datetime import date, timedelta

import pytest

from app.config import settings
from tests.conftest import make_user, resident
from tests.test_bookings import booking_body


def outbox_vars(db, event_key):
    return [r[0] for r in db.execute("SELECT variables FROM notifications_outbox WHERE event_key = %s ORDER BY id",
                                     (event_key,))]


def audit_count(db, action):
    return db.execute("SELECT count(*) FROM audit_log WHERE action = %s", (action,)).fetchone()[0]


@pytest.fixture()
def pg(client, db, world, girls_pg):
    pid = girls_pg["property"]["id"]
    client.post(f"/v1/properties/{pid}/vacancy/confirm", headers=world["owner"]["h"])
    return {"id": pid, **girls_pg}


# --- consent and move-in ------------------------------------------------------------------------

def test_consent_by_a_code_from_the_residents_phone_while_sms_is_on(client, db, world, pg, mobile_login_on):
    """The code path (SMS on). With SMS off, paper or the invite link instead: tests/test_consent.py."""
    h = world["warden"]["h"]
    bed = pg["r101"]["beds"][0]["id"]
    phone = "+919000400001"
    body = {"bed_id": bed, "resident": resident(phone=phone), "consent_challenge_id": None}
    # Consent said to be given, but no code (or paper form) to show for it.
    assert client.post("/v1/stays/move-in", headers=h, json=body).json()["code"] == "consent_required"

    c = client.post("/v1/move-in/consent", headers=h, json={"property_id": pg["id"], "phone": phone,
                                                             "language": "te"}).json()
    sent = outbox_vars(db, "resident.consent_code")[-1]
    assert sent["property"] == "Sri Sai Ladies Hostel" and len(sent["code"]) == 6
    # Not yet verified -> refused.
    assert client.post("/v1/stays/move-in", headers=h, json=body | {"consent_challenge_id": c["challenge_id"]}
                       ).json()["code"] == "consent_required"
    wrong = "000000" if sent["code"] != "000000" else "111111"
    assert client.post(f"/v1/move-in/consent/{c['challenge_id']}/verify", headers=h,
                       json={"code": wrong}).json()["code"] == "otp_invalid"
    assert db.execute("SELECT attempts FROM consent_challenges").fetchone()[0] == 1
    # Another operator cannot verify it.
    assert client.post(f"/v1/move-in/consent/{c['challenge_id']}/verify", headers=world["other_owner"]["h"],
                       json={"code": sent["code"]}).status_code == 404
    ok = client.post(f"/v1/move-in/consent/{c['challenge_id']}/verify", headers=h, json={"code": sent["code"]})
    assert ok.json() == {"challenge_id": c["challenge_id"], "verified": True}

    # A verified code for a different phone does not work.
    other = dict(body, resident=resident(phone="+919000400002"), consent_challenge_id=c["challenge_id"])
    assert client.post("/v1/stays/move-in", headers=h, json=other).json()["code"] == "consent_required"
    stay = client.post("/v1/stays/move-in", headers=h, json=body | {"consent_challenge_id": c["challenge_id"]})
    assert stay.status_code == 201, stay.text
    row = db.execute("SELECT consent_method, consent_challenge_id IS NOT NULL, consent_at IS NOT NULL FROM residents"
                     ).fetchone()
    assert row == ("otp", True, True)
    rec = db.execute("SELECT detail FROM audit_log WHERE action = 'consent.record'").fetchone()[0]
    assert rec["method"] == "otp" and rec["stay_id"] == stay.json()["id"]
    # Used once only.
    again = dict(body, bed_id=pg["r101"]["beds"][1]["id"], consent_challenge_id=c["challenge_id"])
    assert client.post("/v1/stays/move-in", headers=h, json=again).json()["code"] == "consent_required"
    assert audit_count(db, "consent.start") == 1


def test_move_in_from_a_confirmed_booking(client, db, world, pg):
    tenant = make_user(db, "+919000300001", "Priya Reddy", [("tenant", None)])
    pg_ref = {"id": pg["id"]}
    b = client.post("/v1/bookings", headers=tenant["h"], json=booking_body(pg_ref)).json()
    bed = client.get(f"/v1/owner/bookings/{b['id']}/beds", headers=world["owner"]["h"]).json()[0]["bed_id"]
    client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=world["owner"]["h"], json={"bed_id": bed})
    body = {"bed_id": bed, "resident": resident(phone=tenant["phone"]), "booking_id": b["id"]}
    early = client.post("/v1/stays/move-in", headers=world["owner"]["h"], json=body)
    assert early.json()["code"] == "request_wrong_state"   # accepted but not paid yet
    client.post(f"/v1/owner/bookings/{b['id']}/mark-paid", headers=world["owner"]["h"], json={"reference": "UPI 1"})
    r = client.post("/v1/stays/move-in", headers=world["owner"]["h"], json=body)
    assert r.status_code == 201, r.text
    row = db.execute("SELECT status::text, stay_id IS NOT NULL FROM bookings WHERE id = %s", (b["id"],)).fetchone()
    assert row == ("moved_in", True)
    assert db.execute("SELECT release_reason FROM bed_holds").fetchone()[0] == "moved_in"
    assert db.execute("SELECT rent_paise FROM stays").fetchone()[0] == 900000
    # The tenant who booked holds the resident record: their stay shows without an invite (ADR 0036 §8).
    assert db.execute("SELECT user_id FROM residents").fetchone()[0] == tenant["id"]
    assert client.get("/v1/me/complaints", headers=tenant["h"]).json()["can_raise"]


def test_move_in_from_a_booking_keeps_an_existing_link(client, db, world, pg):
    """A resident record already linked to another account (an invite) keeps that link."""
    tenant = make_user(db, "+919000300001", "Priya Reddy", [("tenant", None)])
    earlier = make_user(db, "+919000300002", "Priya R", [("tenant", None)], phone_verified=False)
    h = world["owner"]["h"]
    first = client.post("/v1/stays/move-in", headers=h, json={
        "bed_id": pg["r102"]["beds"][0]["id"], "resident": resident(phone=tenant["phone"])}).json()
    db.execute("UPDATE residents SET user_id = %s", (earlier["id"],))
    db.execute("UPDATE stays SET move_out_date = move_in_date WHERE id = %s", (first["id"],))
    b = client.post("/v1/bookings", headers=tenant["h"], json=booking_body({"id": pg["id"]})).json()
    bed = client.get(f"/v1/owner/bookings/{b['id']}/beds", headers=h).json()[0]["bed_id"]
    client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=h, json={"bed_id": bed})
    client.post(f"/v1/owner/bookings/{b['id']}/mark-paid", headers=h, json={"reference": "UPI 1"})
    r = client.post("/v1/stays/move-in", headers=h, json={
        "bed_id": bed, "resident": resident(phone=tenant["phone"]), "booking_id": b["id"]})
    assert r.status_code == 201, r.text
    assert db.execute("SELECT user_id FROM residents").fetchone()[0] == earlier["id"]


# --- notice, beds, rooms ------------------------------------------------------------------------

def test_notice_bed_map_and_dashboard(client, db, world, pg):
    h = world["owner"]["h"]
    s1 = client.post("/v1/stays/move-in", headers=h, json={"bed_id": pg["r101"]["beds"][0]["id"],
                                                            "resident": resident(full_name="Kavya Reddy")}).json()
    when = date.today() + timedelta(days=12)
    r = client.post(f"/v1/stays/{s1['id']}/notice", headers=world["warden"]["h"],
                    json={"expected_move_out_date": str(when)})
    assert r.json()["expected_move_out_date"] == str(when)
    assert client.post(f"/v1/stays/{s1['id']}/notice", headers=world["other_owner"]["h"],
                       json={"expected_move_out_date": str(when)}).status_code == 404

    m = client.get(f"/v1/properties/{pg['id']}/bed-map", headers=h).json()
    beds = {b["bed_id"]: b for room in m["rooms"] for b in room["beds"]}
    mine = beds[pg["r101"]["beds"][0]["id"]]
    assert mine["status"] == "on_notice" and mine["resident_first_name"] == "Kavya"
    assert mine["available_from"] == str(when) and mine["stay_id"] == s1["id"]
    assert m["counts"] == {"available": 4, "held": 0, "occupied": 0, "on_notice": 1, "repair": 0}
    staff = client.get(f"/v1/properties/{pg['id']}/bed-map", headers=world["staff"]["h"]).json()
    sb = next(b for room in staff["rooms"] for b in room["beds"] if b["bed_id"] == mine["bed_id"])
    assert sb["resident_first_name"] == "Kavya" and sb["stay_id"] is None and sb["pending_rent_paise"] is None
    assert "Reddy" not in str(staff)

    d = client.get(f"/v1/properties/{pg['id']}/dashboard", headers=h).json()
    assert d["total_beds"] == 5 and d["occupied_beds"] == 1 and d["on_notice"] == 1 and d["available_beds"] == 4
    assert any(w["kind"] == "move_out" and w["first_name"] == "Kavya" for w in d["this_week"]) is (
        when <= date.today() + timedelta(days=7))
    assert any(w["kind"] == "cctv_due" for w in d["this_week"])
    assert client.get(f"/v1/properties/{pg['id']}/dashboard", headers=world["staff"]["h"]).status_code == 403


def test_rooms_and_beds(client, db, world, pg):
    h = world["owner"]["h"]
    rid = pg["r101"]["id"]
    r = client.patch(f"/v1/rooms/{rid}", headers=h, json={"monthly_rent_paise": 950000, "ac": True})
    assert r.json()["monthly_rent_paise"] == 950000 and r.json()["ac"] is True
    assert client.patch(f"/v1/rooms/{rid}", headers=h, json={"label": "102"}).json()["code"] == "conflict"
    assert client.patch(f"/v1/rooms/{rid}", headers=world["other_owner"]["h"], json={"ac": False}).status_code == 404
    bed = client.post(f"/v1/rooms/{rid}/beds", headers=h, json={"label": "c"}).json()
    assert bed["label"] == "C"
    assert db.execute("SELECT sharing FROM rooms WHERE id = %s", (rid,)).fetchone()[0] == 3
    # Repair: allowed on an empty bed, refused while someone lives there.
    assert client.patch(f"/v1/beds/{bed['id']}", headers=h, json={"active": False}).json()["active"] is False
    stay_bed = pg["r101"]["beds"][0]["id"]
    client.post("/v1/stays/move-in", headers=h, json={"bed_id": stay_bed, "resident": resident()})
    assert client.patch(f"/v1/beds/{stay_bed}", headers=h, json={"active": False}).json()["code"] == \
        "bed_not_available"


# --- listing editing ----------------------------------------------------------------------------

def test_edit_listing_and_publish(client, db, world, pg):
    h = world["owner"]["h"]
    r = client.patch(f"/v1/properties/{pg['id']}", headers=world["warden"]["h"], json={
        "description": "Quiet PG near the metro", "amenities": ["wifi", "cctv"], "meals": ["breakfast", "dinner"],
        "food_menu": {"mon": {"breakfast": "Idli"}}, "house_rules": ["no_smoking"], "gate_closes_at": "22:30",
        "booking_amount_paise": 150000, "locality_slug": "kondapur", "lat": 17.46, "lng": 78.363})
    assert r.status_code == 200, r.text
    s = r.json()
    assert s["locality_slug"] == "kondapur" and s["has_location"] and s["booking_amount_paise"] == 150000
    assert s["food_menu"] == {"mon": {"breakfast": "Idli", "lunch": None, "dinner": None}}
    assert db.execute("SELECT locality FROM properties").fetchone()[0] == "Kondapur"
    assert db.execute("SELECT ST_Distance(location, public_location) > 100 FROM properties").fetchone()[0]
    bad = client.patch(f"/v1/properties/{pg['id']}", headers=h, json={"amenities": ["jacuzzi"]})
    assert bad.status_code == 422
    assert client.patch(f"/v1/properties/{pg['id']}", headers=h, json={"lat": 17.4}).json()["code"] == \
        "location_incomplete"
    assert client.patch(f"/v1/properties/{pg['id']}", headers=world["other_owner"]["h"],
                        json={"name": "Hacked"}).status_code == 404
    assert client.patch(f"/v1/properties/{pg['id']}", headers=world["staff"]["h"],
                        json={"name": "Hacked"}).status_code == 403
    assert audit_count(db, "property.edit") == 1

    # Publishing needs an approved photo; wardens cannot publish.
    assert client.post(f"/v1/properties/{pg['id']}/publish", headers=world["warden"]["h"]).status_code == 403
    off = client.post(f"/v1/properties/{pg['id']}/publish", headers=h, params={"listed": False}).json()
    assert off == {"listed": False, "missing": []}
    on = client.post(f"/v1/properties/{pg['id']}/publish", headers=h).json()
    assert on == {"listed": False, "missing": ["photos"]}


def test_visit_hours_drive_slots(client, db, world, pg):
    h = world["owner"]["h"]
    r = client.put(f"/v1/properties/{pg['id']}/visit-hours", headers=h,
                   json={"hours": [{"weekday": 6, "starts": "10:00", "ends": "11:00"}]})
    assert r.json()["hours"] == [{"weekday": 6, "starts": "10:00:00", "ends": "11:00:00"}]
    slug = db.execute("SELECT slug FROM properties").fetchone()[0]
    slots = client.get(f"/v1/public/listings/{slug}/visit-slots").json()["slots"]
    assert slots and all(s.endswith(("T10:00:00+05:30", "T10:30:00+05:30")) for s in slots)
    bad = client.put(f"/v1/properties/{pg['id']}/visit-hours", headers=h,
                     json={"hours": [{"weekday": 6, "starts": "11:00", "ends": "10:00"}]})
    assert bad.status_code == 422


def test_photo_label_order_and_delete(client, db, world, pg):
    pid = db.execute(
        """INSERT INTO photos (property_id, storage_key, label, status, width, height, uploaded_by)
           VALUES (%s, NULL, 'room', 'pending', 10, 10, %s) RETURNING id""",
        (pg["id"], world["owner"]["id"])).fetchone()[0]
    r = client.patch(f"/v1/photos/{pid}", headers=world["owner"]["h"], json={"label": "bathroom", "sort_order": 0})
    out = r.json()
    assert {k: out[k] for k in ("id", "label", "sort_order", "status")} == {
        "id": str(pid), "label": "bathroom", "sort_order": 0, "status": "pending"}
    assert out["edit"]["has_master"] is False  # a photo from before the editor: label and order still work
    assert client.delete(f"/v1/photos/{pid}", headers=world["other_owner"]["h"]).status_code == 404
    assert client.delete(f"/v1/photos/{pid}", headers=world["owner"]["h"]).json()["deleted"] is True
    assert db.execute("SELECT count(*) FROM photos").fetchone()[0] == 0


# --- residents, exports, reports, reminders --------------------------------------------------------

def test_residents_are_audited_and_exports_work(client, db, world, pg):
    h = world["owner"]["h"]
    stay = client.post("/v1/stays/move-in", headers=h, json={
        "bed_id": pg["r102"]["beds"][0]["id"], "resident": resident(full_name="Sravya Rao"),
        "move_in_date": "2026-10-01"}).json()
    client.post("/v1/billing/run", headers=h, json={"period": "2026-11"})

    page = client.get(f"/v1/properties/{pg['id']}/residents", headers=h).json()
    assert [r["full_name"] for r in page["items"]] == ["Sravya Rao"]
    assert page["items"][0]["pending_rent_paise"] == 750000
    assert audit_count(db, "residents.list") == 1
    assert client.get(f"/v1/properties/{pg['id']}/residents", headers=world["staff"]["h"]).status_code == 403

    d = client.get(f"/v1/stays/{stay['id']}/resident", headers=world["warden"]["h"]).json()
    assert d["id_masked"] == "XXXX-XXXX-4321" and d["resident"]["consent_method"] == "otp"
    assert audit_count(db, "resident.read") == 1
    assert client.get(f"/v1/stays/{stay['id']}/resident", headers=world["other_owner"]["h"]).status_code == 404
    r = client.put(f"/v1/stays/{stay['id']}/police-verification", headers=h, json={"status": "submitted"})
    assert r.json()["police_verification"] == "submitted"

    for lang in ("en", "te"):
        pdf_r = client.get(f"/v1/properties/{pg['id']}/exports/resident-register.pdf", headers=h,
                           params={"language": lang})
        assert pdf_r.status_code == 200 and pdf_r.content.startswith(b"%PDF")
        assert pdf_r.headers["cache-control"] == "no-store"
    assert audit_count(db, "export.resident_register") == 2
    roll = client.get(f"/v1/properties/{pg['id']}/exports/rent-roll.csv", headers=h)
    assert "Sravya Rao" in roll.text and "7500.0" in roll.text
    assert client.get(f"/v1/properties/{pg['id']}/exports/rent-roll.pdf", headers=h).content.startswith(b"%PDF")
    assert client.get(f"/v1/properties/{pg['id']}/exports/rent-roll.csv", headers=world["warden"]["h"]
                      ).status_code == 403

    rep = client.get(f"/v1/properties/{pg['id']}/reports", headers=h, params={"months": 3}).json()
    assert len(rep["months"]) == 3 and set(rep["funnel_30_days"]) >= {"visits_requested", "moved_in"}
    nov = next(m for m in rep["months"] if m["month"].startswith("2026-11"))
    assert nov["rent_billed_paise"] == 750000 and 0 < nov["occupancy_percent"] <= 100


def test_pending_rent_reminder_is_rate_limited(client, db, world, pg, monkeypatch):
    monkeypatch.setattr(settings, "payments_provider", "none")  # plain reminder (pay links: test_payments.py)
    h = world["owner"]["h"]
    client.post("/v1/stays/move-in", headers=h, json={"bed_id": pg["r102"]["beds"][0]["id"],
                                                      "resident": resident(), "move_in_date": "2026-10-01"})
    client.post("/v1/billing/run", headers=h, json={"period": "2026-11"})
    r = client.post("/v1/pending-rent/remind", headers=h, json={"property_id": pg["id"]})
    assert r.json() == {"sent": 1, "with_pay_link": False}
    v = outbox_vars(db, "rent.reminder")[-1]
    assert v == {"name": "Priya", "property": "Sri Sai Ladies Hostel", "amount": "₹7,500"}
    assert client.post("/v1/pending-rent/remind", headers=h, json={"property_id": pg["id"]}).status_code == 429


def test_onboarding_makes_you_an_owner(client, db):
    me = make_user(db, "+919000700001", None, [("tenant", None)])
    body = {"business_name": "Lakshmi Hostels", "your_name": "Lakshmi Devi", "language": "te",
            "accept_owner_terms": True,
            "property": {"name": "Lakshmi Ladies PG", "gender_policy": "girls", "address": "12-4, Road 3, Ameerpet",
                         "city_slug": "hyderabad", "locality_slug": "ameerpet"}}
    assert client.post("/v1/onboarding", headers=me["h"], json=body | {"accept_owner_terms": False}).json()["code"] \
        == "terms_not_accepted"
    bad = body | {"property": body["property"] | {"locality_slug": "nowhere"}}
    assert client.post("/v1/onboarding", headers=me["h"], json=bad).json()["code"] == "locality_not_found"
    r = client.post("/v1/onboarding", headers=me["h"], json=body)
    assert r.status_code == 201, r.text
    out = r.json()
    grants = db.execute("SELECT role::text, operator_id::text FROM role_grants WHERE user_id = %s ORDER BY role",
                        (me["id"],)).fetchall()
    assert ("owner", out["operator_id"]) in grants
    prop = db.execute("SELECT listed, locality, manager_display_name FROM properties WHERE id = %s",
                      (out["property_id"],)).fetchone()
    assert prop == (False, "Ameerpet", "Lakshmi")
    assert db.execute("SELECT name FROM users WHERE id = %s", (me["id"],)).fetchone()[0] == "Lakshmi Devi"
    assert audit_count(db, "role_grant.create") == 1
    # The new owner can use the console right away (grants are read per request).
    assert client.get(f"/v1/properties/{out['property_id']}/settings", headers=me["h"]).status_code == 200
    assert client.post("/v1/onboarding", headers=me["h"], json=body).json()["code"] == "conflict"
