"""Phase 4: visits, booking requests, bed holds, expiry, notifications, WhatsApp quick replies."""
import re
from datetime import date, datetime, timedelta
from uuid import uuid4

import psycopg
import pytest
from psycopg.rows import dict_row

from app import requests as rq
from app.notifications.adapters import (
    DltSmsRequest,
    GupshupProvider,
    Msg91Provider,
    OutgoingMessage,
    WhatsAppCloudAdapter,
)
from app.notifications.catalog import CATALOG, REQUEST_EVENTS
from app.notifications.service import drain
from tests.conftest import TEST_DSN, make_user, resident
from tests.test_whatsapp import post


@pytest.fixture()
def pg(client, db, world, girls_pg):
    """The girls' PG, fresh (so listed), owner phone known; plus a tenant with a name."""
    pid = girls_pg["property"]["id"]
    client.post(f"/v1/properties/{pid}/vacancy/confirm", headers=world["owner"]["h"])
    db.execute("UPDATE properties SET contact_phone = '+919000200077' WHERE id = %s", (pid,))
    tenant = make_user(db, "+919000300001", "Priya Reddy", [("tenant", None)])
    slug = db.execute("SELECT slug FROM properties WHERE id = %s", (pid,)).fetchone()[0]
    return {"id": pid, "slug": slug, "tenant": tenant, **girls_pg}


def slots(client, pg):
    r = client.get(f"/v1/public/listings/{pg['slug']}/visit-slots")
    assert r.status_code == 200
    return r.json()["slots"]


def events(db, event_key):
    return [r[0] for r in db.execute(
        "SELECT to_address FROM notifications_outbox WHERE event_key = %s ORDER BY id", (event_key,))]


def booking_body(pg, **over):
    return {"property_id": pg["id"], "sharing": 2, "ac": False, "attached_bath": False,
            "move_in_date": str(date.today() + timedelta(days=5)), "stay_months": 6,
            "occupation": "IT employee", "employer_or_institute": "Infosys", "share_consent": True} | over


def run_expiry(now: datetime) -> dict:
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        out = rq.expire_due(c, now=now)
        c.commit()
    return out


# --- visits ---------------------------------------------------------------------------------------

def test_visit_slots_follow_hours_and_lead_time(client, db, pg):
    s = slots(client, pg)
    assert s, "default hours give slots"
    first = datetime.fromisoformat(s[0])
    assert first >= datetime.now(rq.IST) + timedelta(hours=2)
    assert all(datetime.fromisoformat(x).minute in (0, 30) for x in s)
    # Owner sets Sundays only, 18:00-19:00 -> only Sunday 6:00 and 6:30 PM.
    db.execute("INSERT INTO property_visit_hours VALUES (%s, 7, '18:00', '19:00')", (pg["id"],))
    s = [datetime.fromisoformat(x).astimezone(rq.IST) for x in slots(client, pg)]
    assert s and all(x.isoweekday() == 7 and x.hour == 18 for x in s)


def test_visit_flow_reveals_contact_only_after_confirmation(client, db, world, pg):
    t = pg["tenant"]
    slot = slots(client, pg)[0]
    r = client.post("/v1/visits", headers=t["h"], json={"property_id": pg["id"], "slot_at": slot,
                                                         "note": "Coming with my mother"})
    assert r.status_code == 201, r.text
    visit = r.json()
    assert visit["status"] == "requested" and visit["contact"] is None
    assert "Anjaiah" not in r.text  # no address before confirmation

    inbox = client.get("/v1/owner/requests", headers=world["owner"]["h"]).json()["items"]
    item = next(i for i in inbox if i["id"] == visit["id"])
    assert item["tenant_first_name"] == "Priya" and item["tenant_phone"] is None
    assert events(db, "visit.requested")  # owner told

    r = client.post(f"/v1/owner/visits/{visit['id']}/confirm", headers=world["warden"]["h"])
    assert r.status_code == 200 and r.json()["tenant_phone"] == t["phone"]
    mine = client.get("/v1/me/visits", headers=t["h"]).json()["items"][0]
    assert mine["status"] == "confirmed"
    assert mine["contact"] == {"address": "Plot 12, Anjaiah Nagar", "phone": "+919000200077"}
    assert [e["status"] for e in mine["events"]] == ["requested", "confirmed"]
    assert events(db, "visit.confirmed") == [t["phone"]]
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'visit.confirm'").fetchone()[0] == 1


def test_new_time_then_tenant_accepts_or_reschedules(client, db, world, pg):
    t, h = pg["tenant"], world["owner"]["h"]
    s = slots(client, pg)
    v = client.post("/v1/visits", headers=t["h"], json={"property_id": pg["id"], "slot_at": s[0]}).json()
    r = client.post(f"/v1/owner/visits/{v['id']}/propose", headers=h, json={"slot_at": s[3]})
    assert r.json()["status"] == "new_time_proposed"
    v2 = client.post(f"/v1/visits/{v['id']}/accept-time", headers=t["h"]).json()
    assert v2["status"] == "confirmed" and v2["slot_at"] == client.get(
        "/v1/me/visits", headers=t["h"]).json()["items"][0]["slot_at"]
    assert datetime.fromisoformat(v2["slot_at"]) == datetime.fromisoformat(s[3])

    # Owner changes it again; tenant picks another time -> back to requested.
    client.post(f"/v1/owner/visits/{v['id']}/propose", headers=h, json={"slot_at": s[4]})
    v3 = client.post(f"/v1/visits/{v['id']}/reschedule", headers=t["h"], json={"slot_at": s[5]}).json()
    assert v3["status"] == "requested"
    bad = client.post(f"/v1/visits/{v['id']}/reschedule", headers=t["h"], json={"slot_at": s[6]})
    assert bad.json()["code"] == "request_wrong_state"
    odd = client.post(f"/v1/owner/visits/{v['id']}/propose", headers=h,
                      json={"slot_at": "2030-01-01T03:17:00+05:30"})
    assert odd.json()["code"] == "slot_unavailable"


def test_decline_needs_a_reason_and_wrong_moves_are_refused(client, db, world, pg):
    t, h = pg["tenant"], world["owner"]["h"]
    v = client.post("/v1/visits", headers=t["h"],
                    json={"property_id": pg["id"], "slot_at": slots(client, pg)[0]}).json()
    assert client.post(f"/v1/owner/visits/{v['id']}/decline", headers=h, json={"reason": "no"}).status_code == 422
    r = client.post(f"/v1/owner/visits/{v['id']}/decline", headers=h, json={"reason": "Full this week"})
    assert r.json()["status"] == "declined"
    assert client.post(f"/v1/owner/visits/{v['id']}/confirm", headers=h).json()["code"] == "request_wrong_state"
    # The database refuses illegal transitions even if the app tried.
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("UPDATE visits SET status = 'confirmed' WHERE id = %s", (v["id"],))
    with pytest.raises(psycopg.errors.RaiseException):
        db.execute("DELETE FROM request_events")


def test_open_request_limits(client, db, world, pg):
    t = pg["tenant"]
    s = slots(client, pg)
    assert client.post("/v1/visits", headers=t["h"], json={"property_id": pg["id"], "slot_at": s[0]}).status_code == 201
    again = client.post("/v1/visits", headers=t["h"], json={"property_id": pg["id"], "slot_at": s[1]})
    assert again.json()["code"] == "request_already_open"
    # 4 more PGs -> 5 open; the 6th is refused.
    for i in range(4):
        other = db.execute(
            """INSERT INTO properties (operator_id, name, gender_policy, address, locality, city)
               VALUES (%s, %s, 'girls', 'x', 'Gachibowli', 'Hyderabad') RETURNING id""",
            (world["operator_id"], f"PG {i}")).fetchone()[0]
        r = client.post("/v1/visits", headers=t["h"], json={"property_id": str(other), "slot_at": s[0]})
        assert r.status_code == 201, r.text
    r = client.post("/v1/bookings", headers=t["h"], json=booking_body(pg))
    assert r.json()["code"] == "too_many_open_requests"
    assert client.get("/v1/me/open-requests", headers=t["h"]).json() == {"open": 5, "limit": 5}


# --- bookings and holds ---------------------------------------------------------------------------

def test_booking_needs_consent_and_a_real_room_type(client, pg):
    t = pg["tenant"]
    assert client.post("/v1/bookings", headers=t["h"], json=booking_body(pg, share_consent=False)).json()["code"] \
        == "consent_to_share_required"
    assert client.post("/v1/bookings", headers=t["h"], json=booking_body(pg, sharing=5)).json()["code"] \
        == "room_type_not_found"
    far = str(date.today() + timedelta(days=120))
    assert client.post("/v1/bookings", headers=t["h"], json=booking_body(pg, move_in_date=far)).json()["code"] \
        == "move_in_out_of_range"


def test_the_90_day_move_in_limit_follows_the_test_clock(client, pg, monkeypatch):
    """Every time rule reads app.clock: with the clock 60 days ahead, 'today' and the 90 days move with it."""
    from app import clock
    from app.config import settings
    from tests.conftest import TEST_DSN

    monkeypatch.setattr(settings, "test_clock", True)
    t = pg["tenant"]

    def ask(days):
        return client.post("/v1/bookings", headers=t["h"],
                           json=booking_body(pg, move_in_date=str(rq.now_ist().date() + timedelta(days=days))))

    with psycopg.connect(TEST_DSN) as c:
        clock.advance(c, 60 * 86400)
        c.commit()
        try:
            assert ask(5).json()["code"] == "move_in_out_of_range"  # before the clock's today
            r = ask(80)  # within 90 days of the clock's today (and within the 30-day online window)
            assert r.status_code == 201, r.text
        finally:
            clock.reset(c)
            c.commit()


def test_booking_flow_hold_payment_and_reveal(client, db, world, pg):
    t, h = pg["tenant"], world["owner"]["h"]
    r = client.post("/v1/bookings", headers=t["h"], json=booking_body(pg))
    assert r.status_code == 201, r.text
    b = r.json()
    assert b["status"] == "requested" and b["rent_paise"] == 900000 and b["booking_amount_paise"] == 200000
    assert b["contact"] is None

    item = next(i for i in client.get("/v1/owner/requests", headers=h).json()["items"] if i["id"] == b["id"])
    assert item["occupation"] == "IT employee" and item["tenant_phone"] is None
    assert item["tenant_full_name"] is None  # the full name (for move-in) only once the owner accepts
    beds = client.get(f"/v1/owner/bookings/{b['id']}/beds", headers=h).json()
    assert len(beds) == 2
    before = client.get("/v1/public/listings", params={"city": "hyderabad"}).json()["total_available_beds"]

    r = client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=h, json={"bed_id": beds[1]["bed_id"]})
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "accepted" and r.json()["tenant_phone"] == t["phone"]
    assert r.json()["bed"] == {"room_label": "101", "bed_label": beds[1]["bed_label"]}
    name, deposit = db.execute("SELECT tenant_name, deposit_paise FROM bookings WHERE id = %s", (b["id"],)).fetchone()
    assert (r.json()["tenant_full_name"], r.json()["deposit_paise"]) == (name, deposit) and deposit > 0
    status = db.execute("SELECT status FROM bed_availability WHERE bed_id = %s", (beds[1]["bed_id"],)).fetchone()[0]
    assert status == "held"
    after = client.get("/v1/public/listings", params={"city": "hyderabad"}).json()["total_available_beds"]
    assert after == before - 1   # a held bed is not available

    mine = client.get("/v1/me/bookings", headers=t["h"]).json()["items"][0]
    assert mine["contact"]["address"] == "Plot 12, Anjaiah Nagar" and mine["hold_expires_at"]
    assert events(db, "booking.accepted") == [t["phone"]]

    # Wardens cannot mark money received; owners can.
    assert client.post(f"/v1/owner/bookings/{b['id']}/mark-paid", headers=world["warden"]["h"],
                       json={"reference": "UPI 1234"}).status_code == 403
    r = client.post(f"/v1/owner/bookings/{b['id']}/mark-paid", headers=h, json={"reference": "UPI 1234"})
    assert r.json()["status"] == "confirmed" and r.json()["hold_expires_at"] is None
    assert [e["status"] for e in client.get("/v1/me/bookings", headers=t["h"]).json()["items"][0]["events"]] == \
        ["requested", "accepted", "confirmed"]


def test_hold_blocks_move_in_and_second_hold(client, db, world, pg):
    t, h = pg["tenant"], world["owner"]["h"]
    b = client.post("/v1/bookings", headers=t["h"], json=booking_body(pg)).json()
    bed = client.get(f"/v1/owner/bookings/{b['id']}/beds", headers=h).json()[0]["bed_id"]
    client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=h, json={"bed_id": bed})

    # Moving someone else into the held bed fails (single exclusion constraint over stays + holds).
    r = client.post("/v1/stays/move-in", headers=h, json={"bed_id": bed, "resident": resident()})
    assert r.status_code in (409, 422), r.text
    assert db.execute("SELECT count(*) FROM stays WHERE bed_id = %s", (bed,)).fetchone()[0] == 0

    # A second tenant's booking cannot hold the same bed.
    t2 = make_user(db, "+919000300002", "Sneha Rao", [("tenant", None)])
    b2 = client.post("/v1/bookings", headers=t2["h"], json=booking_body(pg)).json()
    r = client.post(f"/v1/owner/bookings/{b2['id']}/accept", headers=h, json={"bed_id": bed})
    assert r.json()["code"] == "bed_not_available"
    with pytest.raises((psycopg.errors.ExclusionViolation, psycopg.errors.UniqueViolation)):
        db.execute("INSERT INTO bed_holds (bed_id, booking_id) VALUES (%s, %s)", (bed, b2["id"]))

    # Tenant cancels -> hold released -> bed available again.
    r = client.post(f"/v1/bookings/{b['id']}/cancel", headers=t["h"], json={"reason": "Found a place nearer office"})
    assert r.json()["status"] == "cancelled"
    assert db.execute("SELECT status FROM bed_availability WHERE bed_id = %s", (bed,)).fetchone()[0] == "available"
    assert client.post(f"/v1/owner/bookings/{b2['id']}/accept", headers=h, json={"bed_id": bed}).status_code == 200


def test_expiry_job(client, db, world, pg):
    t, h = pg["tenant"], world["owner"]["h"]
    v = client.post("/v1/visits", headers=t["h"],
                    json={"property_id": pg["id"], "slot_at": slots(client, pg)[0]}).json()
    b = client.post("/v1/bookings", headers=t["h"], json=booking_body(pg)).json()
    t2 = make_user(db, "+919000300002", "Sneha Rao", [("tenant", None)])
    b2 = client.post("/v1/bookings", headers=t2["h"], json=booking_body(pg)).json()
    client.post(f"/v1/owner/bookings/{b2['id']}/accept", headers=h, json={})

    out = run_expiry(datetime.now(rq.IST) + timedelta(hours=30))
    assert out == {"visits_expired": 1, "bookings_expired": 2, "holds_released": 1, "visits_unanswered": 0}
    statuses = dict(db.execute("SELECT id::text, status::text FROM bookings").fetchall())
    assert statuses == {b["id"]: "expired", b2["id"]: "expired"}
    assert db.execute("SELECT status FROM visits WHERE id = %s", (v["id"],)).fetchone()[0] == "expired"
    assert db.execute("SELECT count(*) FROM bed_holds WHERE released_at IS NULL").fetchone()[0] == 0
    assert db.execute("SELECT actor_user_id FROM request_events WHERE status = 'expired' LIMIT 1").fetchone()[0] is None
    assert events(db, "booking.hold_released")  # owner told the bed is free again
    assert run_expiry(datetime.now(rq.IST) + timedelta(hours=31)) == {k: 0 for k in out}


def _confirmed_visit(client, world, pg):
    v = client.post("/v1/visits", headers=pg["tenant"]["h"],
                    json={"property_id": pg["id"], "slot_at": slots(client, pg)[0]}).json()
    client.post(f"/v1/owner/visits/{v['id']}/confirm", headers=world["owner"]["h"])
    return v


def test_confirmed_visit_never_completes_by_itself(client, db, world, pg):
    v = _confirmed_visit(client, world, pg)
    slot = datetime.fromisoformat(v["slot_at"])
    # Hours after the visit time, the owner has not answered: still confirmed (the owner is asked).
    out = run_expiry(slot + timedelta(hours=23))
    assert out["visits_unanswered"] == 0
    assert db.execute("SELECT status FROM visits WHERE id = %s", (v["id"],)).fetchone()[0] == "confirmed"


def test_unanswered_visit_expires_24_hours_after_its_time(client, db, world, pg):
    v = _confirmed_visit(client, world, pg)
    out = run_expiry(datetime.fromisoformat(v["slot_at"]) + timedelta(hours=25))
    assert out["visits_unanswered"] == 1
    assert db.execute("SELECT status FROM visits WHERE id = %s", (v["id"],)).fetchone()[0] == "expired"
    mine = client.get("/v1/me/visits", headers=pg["tenant"]["h"]).json()["items"][0]
    assert mine["status"] == "expired" and "confirmed" in [e["status"] for e in mine["events"]]


def test_owner_answers_did_the_visit_happen(client, db, world, pg):
    h = world["owner"]["h"]
    yes, no = _confirmed_visit(client, world, pg), None
    r = client.post(f"/v1/owner/visits/{yes['id']}/complete", headers=h)
    assert r.status_code == 200 and r.json()["status"] == "completed"
    # A second visit (another tenant) answered No: expired, a no show.
    t2 = make_user(db, "+919000300002", "Sneha Rao", [("tenant", None)])
    no = client.post("/v1/visits", headers=t2["h"],
                     json={"property_id": pg["id"], "slot_at": slots(client, pg)[0]}).json()
    client.post(f"/v1/owner/visits/{no['id']}/confirm", headers=h)
    r = client.post(f"/v1/owner/visits/{no['id']}/no-show", headers=h)
    assert r.status_code == 200 and r.json()["status"] == "expired"
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'visit.no_show'").fetchone()[0] == 1
    # Answered once: a second answer is refused.
    assert client.post(f"/v1/owner/visits/{no['id']}/no-show", headers=h).status_code == 409


def test_did_the_visit_happen_is_scoped_to_the_operator(client, db, world, pg):
    v = _confirmed_visit(client, world, pg)
    other = world["other_owner"]["h"]
    assert client.post(f"/v1/owner/visits/{v['id']}/no-show", headers=other).status_code == 404
    assert client.post(f"/v1/owner/visits/{v['id']}/complete", headers=other).status_code == 404
    assert client.post(f"/v1/owner/visits/{v['id']}/no-show", headers=world["staff"]["h"]).status_code == 403
    assert db.execute("SELECT status FROM visits WHERE id = %s", (v["id"],)).fetchone()[0] == "confirmed"


def test_operator_isolation_and_roles(client, db, world, pg):
    b = client.post("/v1/bookings", headers=pg["tenant"]["h"], json=booking_body(pg)).json()
    other = world["other_owner"]["h"]
    assert client.get("/v1/owner/requests", headers=other).json()["items"] == []
    assert client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=other, json={}).status_code == 404
    assert client.get(f"/v1/owner/bookings/{b['id']}/beds", headers=other).status_code == 404
    assert client.get("/v1/owner/requests", headers=world["staff"]["h"]).status_code == 403
    # Another tenant cannot see or cancel it.
    t2 = make_user(db, "+919000300002", "Sneha", [("tenant", None)])
    r = client.post(f"/v1/bookings/{b['id']}/cancel", headers=t2["h"], json={"reason": "not mine"})
    assert r.status_code == 404
    assert client.get("/v1/me/bookings", headers=t2["h"]).json()["items"] == []


def test_any_signed_in_account_reads_only_its_own_bookings_and_visits(client, db, world, pg):
    """Srini, 2026-12-11: an owner-only account opening Bookings gets its own list (empty), not a 403, and
    never the requests made at its own property."""
    t = pg["tenant"]
    assert client.post("/v1/bookings", headers=t["h"], json=booking_body(pg)).status_code == 201
    r = client.post("/v1/visits", headers=t["h"], json={"property_id": pg["id"], "slot_at": slots(client, pg)[0]})
    assert r.status_code == 201, r.text
    owner = world["owner"]["h"]  # owner of the PG that got both requests; no tenant grant
    for path in ("/v1/me/bookings", "/v1/me/visits"):
        r = client.get(path, headers=owner)
        assert r.status_code == 200, r.text
        assert r.json()["items"] == [] and r.json()["next_cursor"] is None
        assert client.get(path, headers=world["staff"]["h"]).json()["items"] == []
        assert len(client.get(path, headers=t["h"]).json()["items"]) == 1  # the tenant still sees theirs
        assert client.get(path).status_code == 401
    # Requesting to book at its own property is refused, with the reason (test below covers the rest).
    r = client.post("/v1/bookings", headers=owner, json=booking_body(pg))
    assert r.status_code == 403 and r.json()["code"] == "own_property_booking"


def verified_emails(db, world):
    for who in ("warden", "staff"):
        db.execute("UPDATE users SET email = %s, email_verified_at = now() WHERE id = %s",
                   (f"{who}@example.com", world[who]["id"]))


def test_any_account_may_request_to_book_except_at_its_own_property(client, db, world, pg):
    """Srini, 2026-12-11: any signed-in account may request to book, except at a property of an operator where it
    holds an owner, warden or staff grant; that refusal says why. The tenant flow is unchanged."""
    verified_emails(db, world)  # the email gate comes first (docs/adr/0036); this is about the grants
    # Owner, warden and staff of the PG's operator: refused with the reason, nothing written.
    for who in ("owner", "warden", "staff"):
        r = client.post("/v1/bookings", headers=world[who]["h"], json=booking_body(pg))
        assert r.status_code == 403, (who, r.text)
        assert r.json()["code"] == "own_property_booking", who
    assert db.execute("SELECT count(*) FROM bookings").fetchone()[0] == 0

    # An owner of another operator (no tenant grant) books here like anyone else, and manages its own request.
    other = world["other_owner"]["h"]
    r = client.post("/v1/bookings", headers=other, json=booking_body(pg))
    assert r.status_code == 201, r.text
    b = r.json()
    assert client.get("/v1/me/open-requests", headers=other).json()["open"] == 1
    assert [x["id"] for x in client.get("/v1/me/bookings", headers=other).json()["items"]] == [b["id"]]
    # Someone else's booking stays invisible: the tenant can't cancel or pay it (404, not 403).
    t = pg["tenant"]
    assert client.post(f"/v1/bookings/{b['id']}/cancel", headers=t["h"], json={"reason": "Not mine"}).status_code == 404
    assert client.post(f"/v1/bookings/{b['id']}/pay", headers=t["h"]).status_code in (404, 409)
    r = client.post(f"/v1/bookings/{b['id']}/cancel", headers=other, json={"reason": "Found another place"})
    assert r.status_code == 200 and r.json()["status"] == "cancelled", r.text

    # A revoked grant no longer counts as "own property".
    db.execute("UPDATE role_grants SET revoked_at = now(), revoked_by = user_id, revoke_reason = 'left' "
               "WHERE user_id = (SELECT id FROM users WHERE phone = %s) AND role = 'staff'",
               (world["staff"]["phone"],))
    assert client.post("/v1/bookings", headers=world["staff"]["h"], json=booking_body(pg)).status_code == 201

    # The tenant is unchanged; no token is still 401.
    assert client.post("/v1/bookings", headers=t["h"], json=booking_body(pg)).status_code == 201
    assert client.post("/v1/bookings", json=booking_body(pg)).status_code == 401



def test_any_account_may_schedule_a_visit_except_at_its_own_property(client, db, world, pg):
    """Srini, 2026-12-11: schedule visit follows the request-to-book rule. Owner, warden and staff of the PG's
    operator are refused with the reason; any other signed-in account asks as itself and manages only its own
    visit; a revoked grant no longer counts; the tenant flow is unchanged."""
    verified_emails(db, world)  # the email gate comes first (docs/adr/0036); this is about the grants
    s = slots(client, pg)
    body = {"property_id": pg["id"], "slot_at": s[0]}
    for who in ("owner", "warden", "staff"):
        r = client.post("/v1/visits", headers=world[who]["h"], json=body)
        assert r.status_code == 403, (who, r.text)
        assert r.json()["code"] == "own_property_visit", who
    assert db.execute("SELECT count(*) FROM visits").fetchone()[0] == 0

    other = world["other_owner"]["h"]  # owner of another operator, no tenant grant
    r = client.post("/v1/visits", headers=other, json=body)
    assert r.status_code == 201, r.text
    v = r.json()
    assert [x["id"] for x in client.get("/v1/me/visits", headers=other).json()["items"]] == [v["id"]]
    # The owner proposes a new time; only the account that asked can accept it, reschedule or cancel (else 404).
    r = client.post(f"/v1/owner/visits/{v['id']}/propose", headers=world["owner"]["h"], json={"slot_at": s[1]})
    assert r.status_code == 200, r.text
    t = pg["tenant"]
    assert client.post(f"/v1/visits/{v['id']}/accept-time", headers=t["h"]).status_code == 404
    assert client.post(f"/v1/visits/{v['id']}/reschedule", headers=t["h"], json={"slot_at": s[2]}).status_code == 404
    assert client.post(f"/v1/visits/{v['id']}/cancel", headers=t["h"], json={"reason": "Not mine"}).status_code == 404
    r = client.post(f"/v1/visits/{v['id']}/accept-time", headers=other)
    assert r.status_code == 200 and r.json()["status"] == "confirmed", r.text
    r = client.post(f"/v1/visits/{v['id']}/cancel", headers=other, json={"reason": "Found another place"})
    assert r.status_code == 200 and r.json()["status"] == "cancelled", r.text

    db.execute("UPDATE role_grants SET revoked_at = now(), revoked_by = user_id, revoke_reason = 'left' "
               "WHERE user_id = (SELECT id FROM users WHERE phone = %s) AND role = 'staff'",
               (world["staff"]["phone"],))
    assert client.post("/v1/visits", headers=world["staff"]["h"], json=body).status_code == 201

    assert client.post("/v1/visits", headers=t["h"], json=body).status_code == 201
    assert client.post("/v1/visits", json=body).status_code == 401

# --- WhatsApp quick replies -------------------------------------------------------------------------

def tap(client, phone, payload, msg_id):
    return post(client, {"entry": [{"changes": [{"value": {"messages": [
        {"id": msg_id, "from": phone.lstrip("+"), "type": "button",
         "button": {"text": "Accept", "payload": payload}}]}}]}]})


def _state(db, booking_id):
    row = db.execute("SELECT status::text, decline_reason FROM bookings WHERE id = %s", (booking_id,)).fetchone()
    holds = db.execute("SELECT count(*) FROM bed_holds WHERE booking_id = %s", (booking_id,)).fetchone()[0]
    return row[0], row[1], holds


def _bot_replies(db, phone):
    return [r[0]["text"] for r in db.execute(
        "SELECT variables FROM notifications_outbox WHERE event_key = 'whatsapp.bot_reply' AND to_address = %s "
        "ORDER BY id", (phone,))]


def test_whatsapp_quick_reply_never_acts_and_links_to_the_console(client, db, world, pg):
    """Srini, 2026-12-08: a tap on Accept or Decline (in a new message or one sent before) never changes the
    booking; the reply is a link to the console at that request with the Accept sheet or the decline reasons open."""
    t = pg["tenant"]
    b = client.post("/v1/bookings", headers=t["h"], json=booking_body(pg)).json()
    requested = db.execute("SELECT variables FROM notifications_outbox WHERE event_key = 'booking.requested' "
                           "AND to_address = %s", (world["owner"]["phone"],)).fetchone()[0]
    assert requested["_accept"].startswith(f"bk:{b['id']}:accept:")
    owner = world["owner"]["phone"]

    # Forged signature and someone else's phone: nothing changes and no link is sent.
    assert tap(client, owner, f"bk:{b['id']}:accept:0000000000000000", "w1").status_code == 200
    assert tap(client, world["other_owner"]["phone"], requested["_accept"], "w2").status_code == 200
    assert not any("/owner/requests" in x for x in _bot_replies(db, world["other_owner"]["phone"]))

    # The genuine Accept (the payload format of messages already delivered) and Decline: still requested, no hold.
    assert tap(client, owner, requested["_accept"], "w3").status_code == 200
    assert tap(client, owner, requested["_decline"], "w4").status_code == 200
    tap(client, world["warden"]["phone"], rq.quick_reply_token(b["id"], "decline"), "w5")
    assert _state(db, b["id"]) == ("requested", None, 0)
    assert db.execute("SELECT count(*) FROM audit_log WHERE action IN ('booking.accept', 'booking.decline')"
                      ).fetchone()[0] == 0
    assert db.execute("SELECT count(*) FROM notifications_outbox WHERE event_key IN "
                      "('booking.accepted', 'booking.declined')").fetchone()[0] == 0

    replies = _bot_replies(db, owner)
    assert any(f"/owner/requests?booking={b['id']}&reply=accept" in x for x in replies), replies
    assert any(f"/owner/requests?booking={b['id']}&reply=decline" in x for x in replies), replies
    assert not any(b["ref"] in x for x in replies)  # a readable reference never opens anything
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'booking.quick_reply_link'").fetchone()[0] == 3

    # Once answered in the console, a later tap says so (no link).
    client.post(f"/v1/owner/bookings/{b['id']}/decline", headers=world["owner"]["h"], json={"reason": "Full now"})
    tap(client, owner, requested["_accept"], "w6")
    assert _bot_replies(db, owner)[-1] == "This request is already answered or has expired."
    assert _state(db, b["id"])[0] == "declined"


def test_owner_email_buttons_open_the_console(client, db, world, pg):
    """The email's Accept and Decline are links to the console (the drain adds them); neither acts."""
    from app.config import settings
    from app.notifications.email_layout import build_email
    from app.notifications.quick_reply import console_link, email_actions

    db.execute("UPDATE users SET email = 'owner@example.com', email_verified_at = now() WHERE id = %s",
               (world["owner"]["id"],))
    b = client.post("/v1/bookings", headers=pg["tenant"]["h"], json=booking_body(pg)).json()
    accept, decline = console_link(b["id"], "accept"), console_link(b["id"], "decline")
    assert email_actions("en", [rq.quick_reply_token(b["id"], "accept"), rq.quick_reply_token(b["id"], "decline"),
                                f"bk:{b['id']}:accept:0000000000000000"]) == [("Accept", accept), ("Decline", decline)]
    assert email_actions("te", [rq.quick_reply_token(b["id"], "accept")])[0][0] == "అంగీకరించండి"

    class Broken:
        def send(self, msg):
            raise RuntimeError("down")

    class Capture:
        def __init__(self):
            self.sent = []

        def send(self, msg):
            self.sent.append(msg)
            return "ok"

    email = Capture()
    db.execute("UPDATE notifications_outbox SET max_attempts = 1, not_before = now()")
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        for _ in range(3):
            drain(c, {"sms_dlt": Broken(), "whatsapp": Broken(), "email_ses": email, "push_expo": Capture()})
            c.commit()
    owner_mail = [m for m in email.sent if m.event_key == "booking.requested" and m.to == "owner@example.com"]
    assert owner_mail and owner_mail[0].actions == [("Accept", accept), ("Decline", decline)]

    m = owner_mail[0]
    built = build_email(settings, m.to, m.subject, m.text, m.language, actions=m.actions)
    assert f"Accept: {accept}" in built.get_body(("plain",)).get_content()
    assert f'href="{decline.replace("&", "&amp;")}"' in built.get_body(("html",)).get_content()
    assert _state(db, b["id"]) == ("requested", None, 0)


def test_owner_booking_request_reads_one_and_scopes(client, db, world, pg):
    b = client.post("/v1/bookings", headers=pg["tenant"]["h"], json=booking_body(pg)).json()
    r = client.get(f"/v1/owner/bookings/{b['id']}", headers=world["owner"]["h"])
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "requested" and r.json()["tenant_phone"] is None
    assert client.get(f"/v1/owner/bookings/{b['id']}", headers=world["other_owner"]["h"]).status_code == 404
    assert client.get(f"/v1/owner/bookings/{b['id']}", headers=world["staff"]["h"]).status_code == 403
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'requests.read' AND entity_id = %s",
                      (b["id"],)).fetchone()[0] == 1
    assert _state(db, b["id"]) == ("requested", None, 0)


# --- templates, fallback, providers ----------------------------------------------------------------

def test_every_request_event_has_all_channels_and_languages():
    by_key = {}
    for tdef in CATALOG:
        by_key.setdefault(tdef.event_key, []).append(tdef)
    for event in REQUEST_EVENTS:
        combos = {(x.channel, x.language) for x in by_key[event]}
        assert combos == {(c, lang) for c in ("sms_dlt", "whatsapp", "email_ses", "push_expo")
                          for lang in ("en", "te")} | {(c, "hi") for c in ("email_ses", "push_expo")}
        # Same variables on every text channel (the SMS of a request to book and the email of a visit request add
        # the link); a push has only the link (generic lock-screen text).
        text = {x.variables for x in by_key[event] if x.channel != "push_expo"}
        assert len(text) == (2 if event in ("booking.requested", "visit.requested") else 1)
        assert {v for x in by_key[event] if x.channel == "sms_dlt" for v in x.variables} >= (
            {"link"} if event == "booking.requested" else set())


def test_fallback_goes_sms_whatsapp_email_with_the_right_address(db, client, world, pg):
    db.execute("UPDATE users SET email = 'priya@example.com', email_verified_at = now() WHERE id = %s",
               (pg["tenant"]["id"],))
    b = client.post("/v1/bookings", headers=pg["tenant"]["h"], json=booking_body(pg)).json()
    client.post(f"/v1/owner/bookings/{b['id']}/decline", headers=world["owner"]["h"], json={"reason": "Full now"})
    db.execute("UPDATE notifications_outbox SET max_attempts = 1, not_before = now()")  # ignore quiet hours

    class Broken:
        def send(self, msg):
            raise RuntimeError("down")

    class Ok:
        def __init__(self):
            self.sent = []

        def send(self, msg):
            self.sent.append((msg.channel, msg.to))
            return "ok"

    email = Ok()
    adapters = {"sms_dlt": Broken(), "whatsapp": Broken(), "email_ses": email}
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        for _ in range(3):
            drain(c, adapters)
            c.commit()
    assert ("email_ses", "priya@example.com") in email.sent

    # Without an email the chain ends: recorded as undeliverable, never silently dropped.
    db.execute("UPDATE users SET email = NULL, email_verified_at = NULL")
    b2 = client.post("/v1/bookings", headers=make_user(db, "+919000300009", "Ravi", [("tenant", None)])["h"],
                     json=booking_body(pg)).json()
    client.post(f"/v1/owner/bookings/{b2['id']}/decline", headers=world["owner"]["h"], json={"reason": "Full now"})
    db.execute("UPDATE notifications_outbox SET max_attempts = 1, not_before = now()")  # ignore quiet hours
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        for _ in range(3):
            drain(c, {"sms_dlt": Broken(), "whatsapp": Broken(), "email_ses": Broken()})
            c.commit()
    assert db.execute("SELECT count(*) FROM integration_events WHERE adapter = 'undeliverable'").fetchone()[0] >= 1


def _msg(**over) -> OutgoingMessage:
    base = dict(channel="whatsapp", to="+919000200001", language="te", event_key="booking.requested",
                provider_template_id="nivasgo_booking_requested_v1", kind="template", subject=None, text="x",
                values=["PG", "Priya", "2 sharing", "Mon, 7 Dec"], variables={}, sensitive=False,
                buttons=["bk:1:accept:sig", "bk:1:decline:sig"])
    return OutgoingMessage(**(base | over))


def test_whatsapp_template_has_quick_reply_buttons():
    body = WhatsAppCloudAdapter().payload(_msg())
    comps = body["template"]["components"]
    assert comps[0]["parameters"] == [{"type": "text", "text": v} for v in _msg().values]
    assert [c["parameters"][0]["payload"] for c in comps[1:]] == ["bk:1:accept:sig", "bk:1:decline:sig"]
    assert all(c["sub_type"] == "quick_reply" for c in comps[1:])


def test_sms_provider_payloads():
    req = DltSmsRequest(to="+919000200001", dlt_entity_id="1101", sender_header="NIVSGO", dlt_template_id="1107",
                        values=["Sri Sai", "Wed, 2 Dec"], unicode=True)
    body = Msg91Provider("key", {"1107": "tmpl-1"}).body(req)
    assert body == {"template_id": "tmpl-1", "short_url": 0,
                    "recipients": [{"mobiles": "919000200001", "var1": "Sri Sai", "var2": "Wed, 2 Dec"}]}
    with pytest.raises(RuntimeError):
        Msg91Provider("key", {}).body(req)
    params = GupshupProvider("2000", "pw").params(req, "రెండు")
    assert params["msg_type"] == "Unicode_Text" and params["dltTemplateId"] == "1107"
    assert params["principalEntityId"] == "1101" and params["mask"] == "NIVSGO" and params["send_to"] == "919000200001"


def test_profile_name_is_needed_before_a_booking(client, db, pg):
    nameless = make_user(db, "+919000300005", None, [("tenant", None)])
    r = client.post("/v1/bookings", headers=nameless["h"], json=booking_body(pg))
    assert r.json()["code"] == "validation_failed"
    r = client.post("/v1/visits", headers=nameless["h"],
                    json={"property_id": pg["id"], "slot_at": slots(client, pg)[0]})
    assert r.json()["code"] == "validation_failed"
    me = client.patch("/v1/me", headers=nameless["h"], json={"name": "  Kavya   R ", "language": "te"}).json()
    assert me["name"] == "Kavya R" and me["language"] == "te"
    assert client.post("/v1/bookings", headers=nameless["h"], json=booking_body(pg)).status_code == 201
    hindi = client.patch("/v1/me", headers=nameless["h"], json={"language": "hi"}).json()  # migration 085
    assert hindi["language"] == "hi"


def test_booking_takes_the_rent_shown_and_holds_a_bed_at_that_rent(client, db, world, pg):
    """Two rooms of the same type at different rents are two choices on the listing: the booking keeps the
    rent the tenant chose, and the owner can only hold a bed in a room at that rent (QA 2026-12-05: the
    form said ₹7,500 and the booking stored ₹7,000)."""
    t, h = pg["tenant"], world["owner"]["h"]
    r103 = client.post(f"/v1/properties/{pg['id']}/rooms", headers=h, json={
        "label": "103", "floor": 1, "sharing": 3, "monthly_rent_paise": 700000}).json()
    client.post(f"/v1/properties/{pg['id']}/vacancy/confirm", headers=h)
    listing = client.get(f"/v1/public/listings/{pg['slug']}").json()
    assert sorted(rt["rent_paise"] for rt in listing["rooms"] if rt["sharing"] == 3) == [700000, 750000]

    body = booking_body(pg, sharing=3, rent_paise=750000)
    r = client.post("/v1/bookings", headers=t["h"], json=body)
    assert r.status_code == 201, r.text
    b = r.json()
    assert b["rent_paise"] == 750000
    beds = client.get(f"/v1/owner/bookings/{b['id']}/beds", headers=h).json()
    assert {x["room_label"] for x in beds} == {"102"}
    cheaper = db.execute("SELECT id FROM beds WHERE room_id = %s LIMIT 1", (r103["id"],)).fetchone()[0]
    r = client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=h, json={"bed_id": str(cheaper)})
    assert r.status_code == 409 and r.json()["code"] == "bed_not_available"
    r = client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=h, json={"bed_id": beds[0]["bed_id"]})
    assert r.status_code == 200 and r.json()["bed"]["room_label"] == "102"

    # A rent no room of that type has is not a room type.
    other = make_user(db, "+919000300002", "Lakshmi Rao", [("tenant", None)])
    assert client.post("/v1/bookings", headers=other["h"], json=booking_body(pg, sharing=3, rent_paise=720000)) \
        .json()["code"] == "room_type_not_found"
    # Older clients that send no rent get the lowest rent of the type, and beds at that rent.
    r = client.post("/v1/bookings", headers=other["h"], json=booking_body(pg, sharing=3))
    assert r.status_code == 201 and r.json()["rent_paise"] == 700000
    beds = client.get(f"/v1/owner/bookings/{r.json()['id']}/beds", headers=h).json()
    assert beds and {x["room_label"] for x in beds} == {"103"}


def test_requests_waiting_counts_only_the_operators_own_requests(client, db, world, pg):
    """The menu badge: visit and booking requests waiting for the owner, operator-scoped, no personal data."""
    h = world["owner"]["h"]
    waiting = lambda hh, **q: client.get("/v1/owner/requests/waiting", headers=hh, params=q)  # noqa: E731
    assert waiting(h).json() == {"waiting": 0}
    b = client.post("/v1/bookings", headers=pg["tenant"]["h"], json=booking_body(pg)).json()
    v = client.post("/v1/visits", headers=pg["tenant"]["h"],
                    json={"property_id": pg["id"], "slot_at": slots(client, pg)[0]}).json()
    r = waiting(h, property_id=pg["id"])
    assert r.status_code == 200 and r.json() == {"waiting": 2}
    assert "Priya" not in r.text
    assert waiting(h).json() == {"waiting": 2}
    # Answered: no longer waiting for the owner.
    client.post(f"/v1/owner/visits/{v['id']}/confirm", headers=h)
    assert waiting(h).json() == {"waiting": 1}
    client.post(f"/v1/owner/bookings/{b['id']}/decline", headers=h, json={"reason": "No bed for those dates"})
    assert waiting(h).json() == {"waiting": 0}
    # Another operator counts none of them, even naming this property; staff and tenants may not ask.
    client.post("/v1/bookings", headers=pg["tenant"]["h"], json=booking_body(pg))
    assert waiting(world["other_owner"]["h"], property_id=pg["id"]).json() == {"waiting": 0}
    assert waiting(world["other_owner"]["h"]).json() == {"waiting": 0}
    assert waiting(world["staff"]["h"]).status_code == 403
    assert waiting(pg["tenant"]["h"]).status_code == 403
    assert client.get("/v1/owner/requests/waiting").status_code == 401


# --- Accept sheet: bed choice, suggested bed, Undo (Srini, owner walk fixes 2026-12-07) ---------------------

def _accepted_messages(db, booking_id):
    return db.execute("SELECT status, not_before - created_at AS wait FROM notifications_outbox "
                      "WHERE event_key = 'booking.accepted' AND dedupe_key LIKE %s ORDER BY id",
                      (f"booking:{booking_id}:accepted:%",)).fetchall()


def test_accept_holds_the_chosen_bed_and_the_suggested_one_first(client, db, world, pg):
    t, h = pg["tenant"], world["owner"]["h"]
    r103 = client.post(f"/v1/properties/{pg['id']}/rooms", headers=h, json={
        "label": "G3", "floor": 0, "sharing": 3, "monthly_rent_paise": 750000}).json()
    b = client.post("/v1/bookings", headers=t["h"], json=booking_body(pg, sharing=3, rent_paise=750000)).json()
    # Both rooms empty: the lowest floor is suggested (one suggestion, first).
    beds = client.get(f"/v1/owner/bookings/{b['id']}/beds", headers=h).json()
    assert len(beds) == 6 and [x["suggested"] for x in beds] == [True] + [False] * 5
    assert beds[0]["room_label"] == r103["label"]
    # Someone moves into room 102: its free beds come first now (fill a room before opening another).
    client.post("/v1/stays/move-in", headers=h, json={"bed_id": pg["r102"]["beds"][0]["id"], "resident": resident()})
    beds = client.get(f"/v1/owner/bookings/{b['id']}/beds", headers=h).json()
    assert len(beds) == 5 and beds[0]["suggested"] and beds[0]["room_label"] == "102"
    # The owner picks the other one, not the suggestion: that bed is held, and only that one.
    chosen = beds[1]
    r = client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=h, json={"bed_id": chosen["bed_id"]})
    assert r.status_code == 200, r.text
    assert r.json()["bed"] == {"room_label": chosen["room_label"], "bed_label": chosen["bed_label"]}
    assert r.json()["bed_id"] == chosen["bed_id"]
    held = [x[0] for x in db.execute("SELECT bed_id::text FROM bed_availability WHERE status = 'held'")]
    assert held == [chosen["bed_id"]]
    # The tenant's message waits out the Undo window (queued, not yet due).
    (status, wait), = _accepted_messages(db, b["id"])
    assert status == "pending" and wait >= timedelta(seconds=rq.UNDO_SECONDS)


def test_accept_refuses_an_unavailable_bed(client, db, world, pg):
    t, h = pg["tenant"], world["owner"]["h"]
    b = client.post("/v1/bookings", headers=t["h"], json=booking_body(pg)).json()
    bed = client.get(f"/v1/owner/bookings/{b['id']}/beds", headers=h).json()[0]["bed_id"]
    client.post("/v1/stays/move-in", headers=h, json={"bed_id": bed, "resident": resident()})
    r = client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=h, json={"bed_id": bed})
    assert r.status_code == 409 and r.json()["code"] == "bed_not_available"
    # A bed of another property (or a made-up id) is no different.
    r = client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=h, json={"bed_id": str(uuid4())})
    assert r.status_code == 409 and r.json()["code"] == "bed_not_available"
    assert db.execute("SELECT status FROM bookings WHERE id = %s", (b["id"],)).fetchone()[0] == "requested"


def test_undo_puts_the_request_back_and_frees_the_bed(client, db, world, pg):
    t, h = pg["tenant"], world["owner"]["h"]
    b = client.post("/v1/bookings", headers=t["h"], json=booking_body(pg)).json()
    bed = client.get(f"/v1/owner/bookings/{b['id']}/beds", headers=h).json()[0]["bed_id"]
    client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=h, json={"bed_id": bed})

    r = client.post(f"/v1/owner/bookings/{b['id']}/undo-accept", headers=world["warden"]["h"])
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "requested" and r.json()["bed"] is None and r.json()["tenant_phone"] is None
    assert db.execute("SELECT status FROM bed_availability WHERE bed_id = %s", (bed,)).fetchone()[0] == "available"
    assert db.execute("SELECT release_reason FROM bed_holds WHERE booking_id = %s", (b["id"],)).fetchone()[0] \
        == "undone"
    # The tenant is never told: the waiting message is cancelled; their page shows the request waiting again.
    assert [m[0] for m in _accepted_messages(db, b["id"])] == ["cancelled"]
    assert client.get("/v1/me/bookings", headers=t["h"]).json()["items"][0]["contact"] is None
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'booking.undo_accept'").fetchone()[0] == 1
    # Accepting again holds a bed again and queues a new message.
    r = client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=h, json={"bed_id": bed})
    assert r.status_code == 200, r.text
    assert [m[0] for m in _accepted_messages(db, b["id"])] == ["cancelled", "pending"]
    # Undo twice: the second finds nothing accepted.
    client.post(f"/v1/owner/bookings/{b['id']}/undo-accept", headers=h)
    r = client.post(f"/v1/owner/bookings/{b['id']}/undo-accept", headers=h)
    assert r.status_code == 409 and r.json()["code"] == "request_wrong_state"


def test_undo_only_within_the_window(client, db, world, pg):
    t, h = pg["tenant"], world["owner"]["h"]
    b = client.post("/v1/bookings", headers=t["h"], json=booking_body(pg)).json()
    client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=h, json={})
    db.execute("UPDATE bookings SET accepted_at = now() - interval '61 seconds' WHERE id = %s", (b["id"],))
    r = client.post(f"/v1/owner/bookings/{b['id']}/undo-accept", headers=h)
    assert r.status_code == 409 and r.json()["code"] == "undo_window_passed"
    assert db.execute("SELECT status FROM bookings WHERE id = %s", (b["id"],)).fetchone()[0] == "accepted"
    # The database refuses it too (migration 059), whatever the app does.
    db.execute("UPDATE bed_holds SET released_at = now(), release_reason = 'undone' WHERE booking_id = %s",
               (b["id"],))
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("""UPDATE bookings SET status = 'requested', bed_id = NULL, accepted_at = NULL,
                      hold_expires_at = NULL WHERE id = %s""", (b["id"],))


def test_undo_after_the_tenant_was_told_is_refused(client, db, world, pg):
    t, h = pg["tenant"], world["owner"]["h"]
    b = client.post("/v1/bookings", headers=t["h"], json=booking_body(pg)).json()
    client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=h, json={})
    db.execute("UPDATE notifications_outbox SET status = 'sent', sent_at = now() WHERE event_key = 'booking.accepted'")
    r = client.post(f"/v1/owner/bookings/{b['id']}/undo-accept", headers=h)
    assert r.status_code == 409 and r.json()["code"] == "undo_window_passed"


def test_undo_after_payment_is_refused(client, db, world, pg):
    t, h = pg["tenant"], world["owner"]["h"]
    b = client.post("/v1/bookings", headers=t["h"], json=booking_body(pg)).json()
    client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=h, json={})
    # Paid directly (owner marks it): the booking is confirmed and cannot go back.
    client.post(f"/v1/owner/bookings/{b['id']}/mark-paid", headers=h, json={"reference": "UPI 4321"})
    r = client.post(f"/v1/owner/bookings/{b['id']}/undo-accept", headers=h)
    assert r.status_code == 409 and r.json()["code"] == "request_wrong_state"
    # Paying online started (an order exists) while still accepted: refused, and the database agrees.
    t2 = make_user(db, "+919000300002", "Sneha Rao", [("tenant", None)])
    b2 = client.post("/v1/bookings", headers=t2["h"], json=booking_body(pg)).json()
    client.post(f"/v1/owner/bookings/{b2['id']}/accept", headers=h, json={})
    assert client.post(f"/v1/bookings/{b2['id']}/pay", headers=t2["h"]).status_code == 200
    r = client.post(f"/v1/owner/bookings/{b2['id']}/undo-accept", headers=h)
    assert r.status_code == 409 and r.json()["code"] == "booking_payment_started"
    db.execute("UPDATE bed_holds SET released_at = now(), release_reason = 'undone' WHERE booking_id = %s",
               (b2["id"],))
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("""UPDATE bookings SET status = 'requested', bed_id = NULL, accepted_at = NULL,
                      hold_expires_at = NULL WHERE id = %s""", (b2["id"],))


def test_undo_and_beds_of_another_operator_are_404(client, db, world, pg):
    b = client.post("/v1/bookings", headers=pg["tenant"]["h"], json=booking_body(pg)).json()
    client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=world["owner"]["h"], json={})
    other = world["other_owner"]["h"]
    r = client.post(f"/v1/owner/bookings/{b['id']}/undo-accept", headers=other)
    assert r.status_code == 404 and r.json()["code"] == "request_not_found"
    assert client.post(f"/v1/owner/bookings/{b['id']}/undo-accept", headers=world["staff"]["h"]).status_code == 403
    assert db.execute("SELECT status FROM bookings WHERE id = %s", (b["id"],)).fetchone()[0] == "accepted"


# --- owner alerts: push + email + WhatsApp, SMS only as the fallback (Srini, 2026-12-08) ---------------------------

short_re = re.compile(r"https?://[^/]+/r/[A-HJ-NP-Z2-9]{8}")


def _owner_channels(db, event, phone=None):
    """(channel, fallback chain) of the messages queued for the owner, in order."""
    return [(r[0], r[1]) for r in db.execute(
        """SELECT channel::text, fallback_channels::text[] FROM notifications_outbox WHERE event_key = %s
           AND (to_address = %s OR to_address LIKE 'ExponentPushToken%%' OR to_address LIKE '%%@%%') ORDER BY id""",
        (event, phone))]


def test_owner_request_goes_to_app_email_and_whatsapp_not_sms(client, db, world, pg):
    owner = world["owner"]
    db.execute("UPDATE users SET email = 'owner@example.com', email_verified_at = now() WHERE id = %s", (owner["id"],))
    assert client.post("/v1/me/push-tokens", headers=owner["h"],
                       json={"token": "ExponentPushToken[owner-phone]", "platform": "android"}).status_code == 201
    b = client.post("/v1/bookings", headers=pg["tenant"]["h"], json=booking_body(pg)).json()
    sent = _owner_channels(db, "booking.requested", owner["phone"])
    assert sorted(c for c, _ in sent) == ["email_ses", "push_expo", "whatsapp"]  # no SMS queued up front
    assert dict(sent)["whatsapp"] == ["sms_dlt"]  # SMS waits as the WhatsApp fallback
    row = db.execute("SELECT variables FROM notifications_outbox WHERE event_key = 'booking.requested' "
                     "AND channel = 'push_expo'").fetchone()[0]
    assert list(row) == ["link"] and short_re.fullmatch(row["link"])  # a short link; nothing else on the lock screen
    assert str(b["id"]) not in row["link"]
    # Visit requests take the same route.
    slot = slots(client, pg)[0]
    client.post("/v1/visits", headers=pg["tenant"]["h"], json={"property_id": pg["id"], "slot_at": slot})
    assert sorted(c for c, _ in _owner_channels(db, "visit.requested", owner["phone"])) == [
        "email_ses", "push_expo", "whatsapp"]


def test_owner_with_no_app_and_no_email_gets_whatsapp_and_sms_with_the_link(client, db, world, pg):
    owner = world["owner"]
    db.execute("UPDATE users SET email = NULL, email_verified_at = NULL WHERE id = %s", (owner["id"],))
    b = client.post("/v1/bookings", headers=pg["tenant"]["h"], json=booking_body(pg)).json()
    sent = _owner_channels(db, "booking.requested", owner["phone"])
    assert sorted(c for c, _ in sent) == ["sms_dlt", "whatsapp"]
    sms = db.execute("SELECT variables FROM notifications_outbox WHERE event_key = 'booking.requested' "
                     "AND channel = 'sms_dlt' AND to_address = %s", (owner["phone"],)).fetchone()[0]
    assert short_re.fullmatch(sms["link"]) and str(b["id"]) not in sms["link"]
    assert len(sms["link"].replace(rq.settings.web_base_url.rstrip("/"), "https://nivasgo.in")) <= 30  # one DLT var
    # The SMS template is the draft with the link as its last (DLT) value.
    t = db.execute("SELECT body, variables FROM notification_templates WHERE event_key = 'booking.requested' "
                   "AND channel = 'sms_dlt' AND language = 'en'").fetchone()
    assert t[0].endswith("{link}") and t[1][-1] == "link"
    # An email nobody confirmed is not an email channel: still WhatsApp + SMS for the next request.
    db.execute("UPDATE users SET email = 'owner@example.com', email_verified_at = NULL WHERE id = %s", (owner["id"],))
    slot = slots(client, pg)[0]
    client.post("/v1/visits", headers=pg["tenant"]["h"], json={"property_id": pg["id"], "slot_at": slot})
    assert sorted(c for c, _ in _owner_channels(db, "visit.requested", owner["phone"])) == ["sms_dlt", "whatsapp"]


def test_sms_follows_a_failed_whatsapp_and_the_link_never_acts(client, db, world, pg):
    owner = world["owner"]
    db.execute("UPDATE users SET email = 'owner@example.com', email_verified_at = now() WHERE id = %s", (owner["id"],))
    b = client.post("/v1/bookings", headers=pg["tenant"]["h"], json=booking_body(pg)).json()

    class Broken:
        def send(self, msg):
            raise RuntimeError("down")

    class Capture:
        def __init__(self):
            self.sent = []

        def send(self, msg):
            self.sent.append(msg)
            return "ok"

    sms, email = Capture(), Capture()
    db.execute("UPDATE notifications_outbox SET max_attempts = 1, not_before = now()")
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        for _ in range(3):
            drain(c, {"sms_dlt": sms, "whatsapp": Broken(), "email_ses": email, "push_expo": Capture()})
            c.commit()
    to_owner = [m for m in sms.sent if m.event_key == "booking.requested" and m.to == owner["phone"]]
    assert len(to_owner) == 1 and short_re.fullmatch(to_owner[0].values[-1])
    assert str(b["id"]) not in to_owner[0].values[-1]
    assert len([m for m in email.sent if m.event_key == "booking.requested"]) == 1
    # Neither the SMS link nor the email's buttons accepted or declined anything.
    assert _state(db, b["id"]) == ("requested", None, 0)


def _code_of(db, booking_id):
    return db.execute("SELECT code FROM request_link_codes WHERE booking_id = %s ORDER BY created_at DESC",
                      (booking_id,)).fetchone()[0]


def test_short_link_resolves_only_for_its_operator_and_never_acts(client, db, world, pg):
    b = client.post("/v1/bookings", headers=pg["tenant"]["h"], json=booking_body(pg)).json()
    code = _code_of(db, b["id"])
    assert re.fullmatch(r"[A-HJ-NP-Z2-9]{8}", code) and re.search(r"[G-Z]", code)  # never only hex
    r = client.get(f"/v1/owner/request-links/{code}", headers=world["owner"]["h"])
    assert r.status_code == 200 and r.json() == {"kind": "booking", "request_id": b["id"], "reply": None}
    assert client.get(f"/v1/owner/request-links/{code.lower()}", headers=world["owner"]["h"]).status_code == 200
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'requests.link_opened' AND entity_id = %s",
                      (b["id"],)).fetchone()[0] == 2
    # Another operator, staff, a tenant and an unknown code: nothing is revealed.
    assert client.get(f"/v1/owner/request-links/{code}", headers=world["other_owner"]["h"]).status_code == 404
    assert client.get(f"/v1/owner/request-links/{code}", headers=world["staff"]["h"]).status_code == 403
    assert client.get(f"/v1/owner/request-links/{code}", headers=pg["tenant"]["h"]).status_code == 403
    assert client.get("/v1/owner/request-links/ZZZZZZZZ", headers=world["owner"]["h"]).status_code == 404
    # Resolving changed nothing.
    assert _state(db, b["id"]) == ("requested", None, 0)
    # A week later it is expired: 410, still nothing changed.
    db.execute("UPDATE request_link_codes SET expires_at = now() - interval '1 minute' WHERE code = %s", (code,))
    r = client.get(f"/v1/owner/request-links/{code}", headers=world["owner"]["h"])
    assert r.status_code == 410 and r.json()["code"] == "request_link_expired"
    assert _state(db, b["id"]) == ("requested", None, 0)


def test_codes_are_rejected_when_they_look_like_ids(db):
    for bad in ("ABCDEF23", "abcdef23", "AB0DEFGH", "ABCDEFG"):
        with psycopg.connect(TEST_DSN) as c:
            with pytest.raises(psycopg.errors.CheckViolation):
                c.execute("INSERT INTO request_link_codes (code, kind, visit_id, operator_id) "
                             "VALUES (%s, 'visit', gen_random_uuid(), gen_random_uuid())", (bad,))
