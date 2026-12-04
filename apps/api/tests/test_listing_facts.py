"""Part A of the search/listing redesign: transit distance, electricity terms, warden, visitor hours,
availability freshness and reminders, residents' safety score (migration 028)."""
import psycopg
from psycopg.rows import dict_row

from jobs import send_outbox, vacancy_ping
from tests.conftest import TEST_DSN, make_user
from tests.test_search import make_listing, occupy

AMEERPET_METRO = (17.4374, 78.4481)


def _owner(db):
    op = db.execute("INSERT INTO operators (name, phone, language) VALUES ('Facts PG', '+919800000101', 'en') "
                    "RETURNING id").fetchone()[0]
    return op, make_user(db, "+919800000102", "Facts Owner", [("owner", op)])


def test_transit_is_measured_from_the_public_location_and_kept_current(client, db):
    op, _ = _owner(db)
    listing = make_listing(db, op, "Metro Side PG", locality="ameerpet", point=AMEERPET_METRO)
    rows = db.execute(
        """SELECT t.rank, lm.slug, lm.transit_mode, t.distance_m,
                  round(ST_Distance(p.public_location, lm.location)::numeric, -2)::int AS from_public,
                  round(ST_Distance(p.location, lm.location)::numeric, -2)::int AS from_real
           FROM property_transit t JOIN landmarks lm ON lm.id = t.landmark_id
           JOIN properties p ON p.id = t.property_id WHERE t.property_id = %s ORDER BY t.rank""",
        (listing["id"],)).fetchall()
    assert [r[0] for r in rows] == [1, 2]
    # The public point is 150-400 m from the station in a random direction, so SR Nagar Metro (about 600 m
    # away) can come first; Ameerpet Metro is always one of the two.
    assert "ameerpet-metro" in [r[1] for r in rows] and {r[2] for r in rows} == {"metro"}
    assert rows[0][3] <= rows[1][3]
    for _, _, _, distance, from_public, _ in rows:
        assert distance == max(100, from_public) and distance % 100 == 0  # the fuzzed point, never the real one
    ameerpet = next(r for r in rows if r[1] == "ameerpet-metro")
    assert ameerpet[5] == 0 and 100 <= ameerpet[3] <= 400  # on the station really; 150-400 m publicly

    card = client.get("/v1/public/listings", params={"city": "hyderabad", "locality": "ameerpet"}).json()["items"][0]
    assert card["transit"]["mode"] == "metro" and card["transit"]["distance_m"] == rows[0][3]
    assert card["transit"]["name"] == ("Ameerpet Metro" if rows[0][1] == "ameerpet-metro" else "SR Nagar Metro")
    detail = client.get(f"/v1/public/listings/{listing['slug']}").json()
    assert [t["distance_m"] for t in detail["transit"]] == [r[3] for r in rows]

    # A new stop right next to it becomes the nearest (statement trigger on landmarks).
    db.execute("""INSERT INTO landmarks (city_slug, slug, name, kind, transit_mode, location)
                  SELECT 'hyderabad', 'test-stop', 'Test stop', 'transit', 'bus', public_location
                  FROM properties WHERE id = %s""", (listing["id"],))
    first = db.execute("SELECT lm.slug, t.distance_m FROM property_transit t "
                       "JOIN landmarks lm ON lm.id = t.landmark_id "
                       "WHERE t.property_id = %s AND t.rank = 1", (listing["id"],)).fetchone()
    assert first == ("test-stop", 100)
    db.execute("DELETE FROM landmarks WHERE slug = 'test-stop'")


def test_every_transit_landmark_has_a_mode(db):
    missing = db.execute("SELECT count(*) FROM landmarks WHERE kind = 'transit' AND transit_mode IS NULL")
    assert missing.fetchone()[0] == 0
    assert db.execute("SELECT count(*) FROM landmarks WHERE transit_mode = 'metro'").fetchone()[0] >= 10


def test_no_transit_without_a_location(client, db):
    op, _ = _owner(db)
    listing = make_listing(db, op, "No Pin PG", point=None)
    assert client.get(f"/v1/public/listings/{listing['slug']}").json()["transit"] == []


def test_electricity_terms_warden_and_visitor_hours(client, db):
    op, owner = _owner(db)
    listing = make_listing(db, op, "Terms PG")
    url, h = f"/v1/properties/{listing['id']}", owner["h"]
    # A fixed charge needs its amount; amounts never come without the terms.
    assert client.patch(url, headers=h, json={"electricity": "fixed"}).json()["code"] == "electricity_terms"
    assert client.patch(url, headers=h, json={"electricity_fixed_paise": 50000}).json()["code"] == "electricity_terms"
    r = client.patch(url, headers=h, json={"electricity": "fixed", "electricity_fixed_paise": 50000,
                                           "warden_on_site": True, "visitors_from": "10:00", "visitors_until": "19:30"})
    assert r.status_code == 200, r.text
    s = r.json()
    assert (s["electricity"], s["electricity_fixed_paise"], s["warden_on_site"]) == ("fixed", 50000, True)
    assert "electricity" not in s["rent_includes"]
    detail = client.get(f"/v1/public/listings/{listing['slug']}").json()
    assert detail["electricity"] == {"terms": "fixed", "fixed_paise": 50000, "unit_paise": None}
    assert detail["warden_on_site"] is True
    assert (detail["visitors_from"], detail["visitors_until"]) == ("10:00:00", "19:30:00")

    # Switching to metered drops the fixed amount; "included" puts electricity in rent_includes.
    s = client.patch(url, headers=h, json={"electricity": "metered", "electricity_unit_paise": 900}).json()
    assert (s["electricity"], s["electricity_fixed_paise"], s["electricity_unit_paise"]) == ("metered", None, 900)
    s = client.patch(url, headers=h, json={"electricity": "included"}).json()
    assert "electricity" in s["rent_includes"] and s["electricity_unit_paise"] is None
    # The editor sends the terms with a rent_includes list that leaves electricity out: the terms win.
    s = client.patch(url, headers=h, json={"electricity": "included", "rent_includes": ["wifi"]}).json()
    assert s["electricity"] == "included" and sorted(s["rent_includes"]) == ["electricity", "wifi"]
    # Older clients that only edit rent_includes keep the two in step.
    s = client.patch(url, headers=h, json={"rent_includes": ["wifi"]}).json()
    assert s["electricity"] == "metered"
    # Visitor hours must be in order (database rule).
    assert client.patch(url, headers=h, json={"visitors_from": "20:00"}).status_code in (409, 422)
    # Another operator's owner cannot edit it.
    other_op = db.execute("INSERT INTO operators (name, phone) VALUES ('Other', '+919800000199') "
                          "RETURNING id").fetchone()[0]
    other = make_user(db, "+919800000198", "Other Owner", [("owner", other_op)])
    assert client.patch(url, headers=other["h"], json={"warden_on_site": False}).status_code == 404


def test_card_facts_and_food_flags(client, db):
    op, _ = _owner(db)
    make_listing(db, op, "Veg PG", veg_only=True)
    make_listing(db, op, "Mixed PG", veg_only=False)
    db.execute("UPDATE properties SET gate_closes_at = '22:30', warden_on_site = true WHERE name = 'Veg PG'")
    items = {i["name"]: i for i in client.get("/v1/public/listings", params={"city": "hyderabad"}).json()["items"]}
    veg, mixed = items["Veg PG"], items["Mixed PG"]
    assert (veg["food_veg"], veg["food_nonveg"]) == (True, False)
    assert (mixed["food_veg"], mixed["food_nonveg"]) == (True, True)
    assert veg["meals"] == ["breakfast", "dinner"] and veg["gate_closes_at"] == "22:30:00" and veg["warden_on_site"]
    assert veg["availability_updated_at"] == veg["last_verified_at"] and veg["availability_updated_at"]
    assert veg["cctv"] is None and veg["safety_score"] is None


def test_safety_score_needs_three_published_reviews(client, db):
    op, owner = _owner(db)
    listing = make_listing(db, op, "Reviewed PG", rooms=((3, False, False, 750000, 5),))  # 1 stays free
    occupy(db, op, listing["id"], n=4)
    stays = [r[0] for r in db.execute(
        "SELECT s.id FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id "
        "WHERE r.property_id = %s ORDER BY s.id", (listing["id"],))]

    def review(stay, safety, status="published"):
        db.execute(
            """INSERT INTO reviews (stay_id, property_id, author_user_id, safety, cleanliness, food, owner_warden,
                   value, body, author_display, stayed_months, status)
               VALUES (%s, %s, %s, %s, 4, 4, 4, 4, 'A good stay overall, would recommend it.', 'Resident', 3, %s)""",
            (stay, listing["id"], owner["id"], safety, status))

    def score():
        return client.get(f"/v1/public/listings/{listing['slug']}").json()["safety_score"]

    review(stays[0], 5)
    review(stays[1], 4)
    review(stays[2], 1, status="pending")  # not published: does not count
    assert score() is None
    review(stays[3], 5)
    assert score() == 4.7  # (5 + 4 + 5) / 3, rounded to 0.1
    card = client.get("/v1/public/listings", params={"city": "hyderabad"}).json()["items"][0]
    assert card["safety_score"] == 4.7


def test_availability_reminders_weekly_then_out_of_date(db):
    op, owner = _owner(db)
    listing = make_listing(db, op, "Stale PG")
    with psycopg.connect(TEST_DSN, row_factory=dict_row, autocommit=True) as conn:
        def outbox():
            return [r["event_key"] for r in conn.execute(
                "SELECT event_key FROM notifications_outbox WHERE recipient_user_id = %s ORDER BY id", (owner["id"],))]

        assert vacancy_ping.remind(conn) == 0  # just confirmed: nothing to say
        db.execute("UPDATE vacancy_confirmations SET confirmed_at = now() - interval '6 days 2 hours' "
                   "WHERE property_id = %s", (listing["id"],))
        assert vacancy_ping.remind(conn) == 1
        assert outbox() == ["availability.weekly_check"]
        db.execute("UPDATE vacancy_confirmations SET confirmed_at = now() - interval '9 days' "
                   "WHERE property_id = %s", (listing["id"],))
        assert vacancy_ping.remind(conn) == 1
        assert vacancy_ping.remind(conn) == 0  # once a week per property and person
        assert outbox() == ["availability.weekly_check", "availability.out_of_date"]
        variables = conn.execute("SELECT variables FROM notifications_outbox WHERE event_key = "
                                 "'availability.out_of_date'").fetchone()["variables"]
        assert variables == {"property": "Stale PG", "days": 9, "beds": 3}

    # The page still opens and says why availability is not shown (search drops it at 14 days:
    # tests/test_owner_listing_tools.py).
    detail_fresh = db.execute("SELECT is_fresh FROM property_vacancy WHERE property_id = %s",
                              (listing["id"],)).fetchone()[0]
    assert detail_fresh is False


def test_a_failing_reminder_never_stops_the_outbox(db, monkeypatch):
    """E.g. a new template not synced yet: the worker logs the error type and still sends OTPs."""
    def broken(conn):
        raise RuntimeError("No active template for availability.out_of_date/whatsapp/te")

    sent, warnings = [], []

    class Log:
        def warning(self, msg, *args):
            warnings.append(msg % args)

        def info(self, msg, *args):
            pass

    monkeypatch.setattr(send_outbox, "PERIODIC", [
        (name, every, broken if job is vacancy_ping.remind else job) for name, every, job in send_outbox.PERIODIC])
    monkeypatch.setattr(send_outbox, "drain", lambda conn, adapters: sent.append(1) or 0)
    monkeypatch.setattr(send_outbox, "log", Log())
    monkeypatch.setattr(send_outbox.settings, "database_url", TEST_DSN)
    send_outbox.main(loop=False)
    assert sent == [1]
    assert warnings == ["worker job availability_reminders failed: RuntimeError"]  # only the error type is logged
