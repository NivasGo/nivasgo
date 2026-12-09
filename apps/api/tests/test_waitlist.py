"""Part A2: "Notify me" on a full room type (one notice when a bed opens, at most 3), and saved "Distance from"
places. Personal data: only the person sees their rows; they are exported and erased with the account."""
import psycopg
import pytest
from psycopg.rows import dict_row

from app.routers import waitlist
from tests.conftest import TEST_DSN, make_user
from tests.test_search import make_listing, occupy


@pytest.fixture()
def full(db):
    op = db.execute("INSERT INTO operators (name, phone) VALUES ('Wait PG', '+919000200801') "
                    "RETURNING id").fetchone()[0]
    make_user(db, "+919000200802", "Wait Owner", [("owner", op)])
    listing = make_listing(db, op, "Full PG", rooms=((2, True, True, 900000, 2), (3, False, False, 700000, 1)))
    occupy(db, op, listing["id"], n=2)  # room R0 (2 sharing, AC, attached) is now full
    tenant = make_user(db, "+919000200803", "Waiting Tenant", [("tenant", None)])
    return {"op": op, "listing": listing, "tenant": tenant}


BODY = {"sharing": 2, "ac": True, "attached_bath": True}


def outbox(db):
    return db.execute("SELECT count(*) FROM notifications_outbox WHERE event_key = 'waitlist.bed_open' "
                      "AND channel = 'sms_dlt'").fetchone()[0]


def free_one_bed(db, listing_id, on=True):
    if on:
        db.execute("""UPDATE stays SET move_out_date = current_date - 1 WHERE id = (
                          SELECT s.id FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
                          WHERE r.property_id = %s AND r.sharing = 2 AND s.move_out_date IS NULL LIMIT 1)""",
                   (listing_id,))
    else:
        db.execute("""UPDATE stays SET move_out_date = NULL WHERE move_out_date IS NOT NULL AND id IN (
                          SELECT s.id FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
                          WHERE r.property_id = %s)""", (listing_id,))


def run_job():
    with psycopg.connect(TEST_DSN, row_factory=dict_row, autocommit=True) as conn:
        sent = waitlist.notify_when_beds_open(conn)
        waitlist.expire_waitlist(conn)  # as the worker does
        return sent


def test_notify_me_only_on_a_full_room_and_only_for_yourself(client, db, full):
    h, pid = full["tenant"]["h"], full["listing"]["id"]
    r = client.post("/v1/waitlist", headers=h, json=BODY | {"property_id": pid})
    assert r.status_code == 201 and r.json()["notices_sent"] == 0
    again = client.post("/v1/waitlist", headers=h, json=BODY | {"property_id": pid})
    assert again.json()["id"] == r.json()["id"]  # the same request
    open_room = client.post("/v1/waitlist", headers=h,
                            json={"property_id": pid, "sharing": 3, "ac": False, "attached_bath": False})
    assert open_room.status_code == 409 and open_room.json()["code"] == "beds_available"
    assert client.post("/v1/waitlist", json=BODY | {"property_id": pid}).status_code == 401
    other = make_user(db, "+919000200804", "Someone Else", [("tenant", None)])
    assert client.get("/v1/waitlist", headers=other["h"]).json() == []
    assert client.delete(f"/v1/waitlist/{r.json()['id']}", headers=other["h"]).status_code == 404
    assert client.delete(f"/v1/waitlist/{r.json()['id']}", headers=h).status_code == 204


def test_one_notice_per_opening_and_at_most_three(client, db, full):
    h, pid = full["tenant"]["h"], full["listing"]["id"]
    client.post("/v1/waitlist", headers=h, json=BODY | {"property_id": pid})
    assert run_job() == 0 and outbox(db) == 0          # still full: nothing to say
    for n in (1, 2, 3):
        free_one_bed(db, pid)
        assert run_job() == 1 and outbox(db) == n       # a bed opened: one notice
        assert run_job() == 0 and outbox(db) == n       # still open: no repeat
        free_one_bed(db, pid, on=False)                 # full again
        run_job()
    free_one_bed(db, pid)
    assert run_job() == 0 and outbox(db) == 3           # stops after 3
    assert client.get("/v1/waitlist", headers=h).json() == []  # done: no longer listed


def test_requests_expire_after_60_days_and_are_deleted(client, db, full):
    h, pid = full["tenant"]["h"], full["listing"]["id"]
    first = client.post("/v1/waitlist", headers=h, json=BODY | {"property_id": pid}).json()
    assert first["expires_at"] > first["created_at"]
    db.execute("UPDATE room_waitlist SET created_at = now() - interval '61 days'")
    assert client.get("/v1/waitlist", headers=h).json() == []
    free_one_bed(db, pid)
    assert run_job() == 0 and outbox(db) == 0           # expired: no notice
    assert db.execute("SELECT count(*) FROM room_waitlist").fetchone()[0] == 0  # and deleted


def test_asking_again_after_expiry_starts_a_new_request(client, db, full):
    h, pid = full["tenant"]["h"], full["listing"]["id"]
    client.post("/v1/waitlist", headers=h, json=BODY | {"property_id": pid})
    db.execute("UPDATE room_waitlist SET notices_sent = 3, was_available = true")
    again = client.post("/v1/waitlist", headers=h, json=BODY | {"property_id": pid})
    assert again.status_code == 201 and again.json()["notices_sent"] == 0
    assert len(client.get("/v1/waitlist", headers=h).json()) == 1


def test_notify_me_on_a_full_room_next_to_the_same_room_at_another_rent(client, db):
    """The listing shows rooms by sharing, AC, bathroom and rent. A full room next to one with the same
    sharing/AC/bath at another rent (Orchid House in the demo data) must still take "Notify me", and a bed in the
    other room must not set off a notice."""
    op = db.execute("INSERT INTO operators (name, phone) VALUES ('Twin Rooms', '+919000200811') "
                    "RETURNING id").fetchone()[0]
    make_user(db, "+919000200813", "Twin Owner", [("owner", op)])  # a listing needs a verified owner
    listing = make_listing(db, op, "Twin Rooms", rooms=((2, True, True, 900000, 2), (2, True, True, 800000, 2)))
    occupy(db, op, listing["id"], n=2)  # R0 (₹9,000) is full; R1 (₹8,000, same sharing/AC/bath) has 2 beds
    h = make_user(db, "+919000200812", "Twin Waiter", [("tenant", None)])["h"]
    pid = listing["id"]
    rooms = {r["rent_paise"]: r["available_beds"]
             for r in client.get(f"/v1/public/listings/{listing['slug']}").json()["rooms"]}
    assert rooms == {900000: 0, 800000: 2}  # what the listing shows

    r = client.post("/v1/waitlist", headers=h, json=BODY | {"property_id": pid, "rent_paise": 900000})
    assert r.status_code == 201, r.text
    assert r.json()["rent_paise"] == 900000
    taken = client.post("/v1/waitlist", headers=h, json=BODY | {"property_id": pid, "rent_paise": 800000})
    assert taken.status_code == 409 and taken.json()["code"] == "beds_available"
    unknown = client.post("/v1/waitlist", headers=h, json=BODY | {"property_id": pid, "rent_paise": 123400})
    assert unknown.status_code == 404
    assert client.post("/v1/waitlist", headers=h,
                       json=BODY | {"property_id": pid, "rent_paise": 900000}).json()["id"] == r.json()["id"]

    assert run_job() == 0 and outbox(db) == 0  # the ₹8,000 room's beds are not the room asked for
    db.execute("""UPDATE stays SET move_out_date = current_date - 1 WHERE id = (
                      SELECT s.id FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms rm ON rm.id = b.room_id
                      WHERE rm.property_id = %s AND rm.monthly_rent_paise = 900000 AND s.move_out_date IS NULL
                      LIMIT 1)""", (pid,))
    assert run_job() == 1 and outbox(db) == 1  # a bed opened in the room asked for


def test_saved_places_rounded_mine_only_five_at_most(client, db, full):
    h = full["tenant"]["h"]
    r = client.post("/v1/me/saved-places", headers=h, json={"city_slug": "hyderabad", "label": "My office",
                                                            "lat": 17.4130123, "lng": 78.3420987})
    assert r.status_code == 201
    assert (r.json()["kind"], r.json()["lat"], r.json()["lng"]) == ("point", 17.413, 78.342)
    assert client.post("/v1/me/saved-places", headers=h, json={"city_slug": "hyderabad", "label": "x",
                                                               "lat": 17.4}).status_code == 422
    for i in range(4):
        assert client.post("/v1/me/saved-places", headers=h,
                           json={"city_slug": "hyderabad", "label": f"College {i}",
                                 "landmark_slug": "osmania-university"}).status_code == 201
    full_r = client.post("/v1/me/saved-places", headers=h,
                         json={"city_slug": "hyderabad", "label": "Sixth", "locality_slug": "ameerpet"})
    assert full_r.status_code == 409 and full_r.json()["code"] == "saved_places_full"
    other = make_user(db, "+919000200805", "Other Tenant", [("tenant", None)])
    assert client.get("/v1/me/saved-places", headers=other["h"]).json() == []
    assert client.delete(f"/v1/me/saved-places/{r.json()['id']}", headers=other["h"]).status_code == 404


def test_erasure_removes_waitlist_and_saved_places(client, db, full):
    from app.privacy import build_export, erase_user
    h, pid = full["tenant"]["h"], full["listing"]["id"]
    client.post("/v1/waitlist", headers=h, json=BODY | {"property_id": pid})
    client.post("/v1/me/saved-places", headers=h, json={"city_slug": "hyderabad", "label": "Office",
                                                        "landmark_slug": "financial-district"})
    with psycopg.connect(TEST_DSN, row_factory=dict_row, autocommit=True) as conn:
        data = build_export(conn, full["tenant"]["id"])
        assert len(data["room_waitlist"]) == 1 and len(data["saved_places"]) == 1
        erase_user(conn, full["tenant"]["id"], full["tenant"]["id"], files=[])
    assert db.execute("SELECT count(*) FROM room_waitlist").fetchone()[0] == 0
    assert db.execute("SELECT count(*) FROM saved_places").fetchone()[0] == 0
