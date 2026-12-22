"""Phase 3: public search, listing page, places, shortlist, sitemap data.

Listings are built with SQL for speed; availability still comes from beds/stays (derived)."""
import json
from datetime import timedelta

import pytest

from app.integrations import maps
from tests.conftest import make_user

GACHIBOWLI = (17.4401, 78.3489)


def make_listing(db, operator_id, name, *, locality="gachibowli", city="hyderabad", point=GACHIBOWLI,
                 gender="girls", kind="pg", food=True, veg_only=False, amenities=("wifi",), fresh=True,
                 listed=True, rooms=((3, False, False, 750000, 3),)):
    """rooms: (sharing, ac, attached_bath, rent_paise, beds)."""
    loc = db.execute("SELECT id FROM localities WHERE city_slug = %s AND slug = %s", (city, locality)).fetchone()[0]
    pid = db.execute(
        """INSERT INTO properties (operator_id, name, gender_policy, address, locality_id, location, food_included,
                                   veg_only, amenities, kind, listed, house_rules, meals)
           VALUES (%s, %s, %s, 'Plot 7, Secret Street', %s,
                   CASE WHEN %s::float8 IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography END,
                   %s, %s, %s, %s, %s, '{no_smoking}', '{breakfast,dinner}') RETURNING id""",
        (operator_id, name, gender, loc, point and point[0], point and point[1], point and point[0], food, veg_only,
         list(amenities), kind, listed)).fetchone()[0]
    for i, (sharing, ac, bath, rent, n) in enumerate(rooms):
        room = db.execute("INSERT INTO rooms (property_id, label, sharing, ac, attached_bath, monthly_rent_paise) "
                          "VALUES (%s, %s, %s, %s, %s, %s) RETURNING id", (pid, f"R{i}", sharing, ac, bath, rent)
                          ).fetchone()[0]
        for b in range(n):
            db.execute("INSERT INTO beds (room_id, label) VALUES (%s, %s)", (room, chr(65 + b)))
    if fresh:
        db.execute("INSERT INTO vacancy_confirmations (property_id, via) VALUES (%s, 'web')", (pid,))
    slug = db.execute("SELECT slug FROM properties WHERE id = %s", (pid,)).fetchone()[0]
    return {"id": str(pid), "slug": slug}


def occupy(db, operator_id, property_id, *, notice_days_ago=None, n=1):
    """Moves fake residents into the first n available beds (optionally on notice)."""
    beds = db.execute("""SELECT b.id FROM beds b JOIN rooms r ON r.id = b.room_id WHERE r.property_id = %s
                         AND NOT EXISTS (SELECT 1 FROM stays s WHERE s.bed_id = b.id AND s.move_out_date IS NULL)
                         ORDER BY r.label, b.label LIMIT %s""", (property_id, n)).fetchall()
    for (bed,) in beds:
        res = db.execute(
            """INSERT INTO residents (operator_id, full_name, phone, gender, id_type, id_masked, permanent_address,
                   emergency_contact_name, emergency_contact_phone, consent_version, consent_at)
               VALUES (%s, 'Priya Secretname', '+9198' || lpad((random()*1e8)::int::text, 8, '0'), 'female',
                       'passport', 'XXXX1234', 'Guntur', 'Ravi', '+919000400099', 'v1', now()) RETURNING id""",
            (operator_id,)).fetchone()[0]
        db.execute("""INSERT INTO stays (bed_id, resident_id, move_in_date, rent_paise, notice_given_on)
                      VALUES (%s, %s, current_date - 30, 750000,
                              CASE WHEN %s::int IS NULL THEN NULL ELSE current_date - %s::int END)""",
                   (bed, res, notice_days_ago, notice_days_ago))


@pytest.fixture()
def op(db):
    """An operator whose owner has a verified mobile and email (needed before a listing goes live)."""
    op_id = db.execute("INSERT INTO operators (name, phone) VALUES ('Sri Sai Hostels', '+919000200001') "
                       "RETURNING id").fetchone()[0]
    make_user(db, "+919000200071", "Search Owner", [("owner", op_id)])
    return op_id


def search(client, **params):
    r = client.get("/v1/public/listings", params={"city": "hyderabad", **params})
    assert r.status_code == 200, r.text
    return r.json()


def names(page):
    return [i["name"] for i in page["items"]]


def test_filters(client, db, op):
    make_listing(db, op, "Girls Budget", rooms=((3, False, False, 600000, 3),), amenities=("wifi", "cctv"))
    make_listing(db, op, "Girls AC", rooms=((2, True, True, 1100000, 2),), veg_only=True)
    make_listing(db, op, "Boys Hostel", gender="boys", kind="hostel", food=False, rooms=((4, False, False, 500000, 4),))
    make_listing(db, op, "Coed Single", gender="coed", kind="coliving", rooms=((1, True, True, 1500000, 1),))

    assert set(names(search(client))) == {"Girls Budget", "Girls AC", "Boys Hostel", "Coed Single"}
    assert set(names(search(client, gender="girls"))) == {"Girls Budget", "Girls AC"}
    assert names(search(client, kind="hostel")) == ["Boys Hostel"]
    assert set(names(search(client, rent_max_paise=700000))) == {"Girls Budget", "Boys Hostel"}
    assert set(names(search(client, rent_min_paise=1000000))) == {"Girls AC", "Coed Single"}
    assert names(search(client, sharing=[4])) == ["Boys Hostel"]          # 4 = 4 or more
    assert set(names(search(client, sharing=[1, 2]))) == {"Girls AC", "Coed Single"}
    assert set(names(search(client, ac="true", attached_bath="true"))) == {"Girls AC", "Coed Single"}
    assert names(search(client, food="not_included")) == ["Boys Hostel"]
    assert names(search(client, veg_only="true")) == ["Girls AC"]
    assert names(search(client, amenities=["wifi", "cctv"])) == ["Girls Budget"]
    assert names(search(client, q="budget")) == ["Girls Budget"]
    assert search(client, q="%")["items"] == []  # no LIKE wildcards from users

    page = search(client, gender="girls")
    assert page["total_listings"] == 2 and page["total_available_beds"] == 5
    card = next(i for i in page["items"] if i["name"] == "Girls Budget")
    assert card["rent_from_paise"] == 600000 and card["sharing_options"] == [3]
    assert card["has_non_ac"] and not card["has_ac"] and card["locality_slug"] == "gachibowli"

    bad = client.get("/v1/public/listings", params={"city": "hyderabad", "amenities": ["jacuzzi"]})
    assert bad.status_code == 422 and bad.json()["code"] == "validation_failed"
    assert client.get("/v1/public/listings", params={"city": "atlantis"}).json()["code"] == "city_not_found"


def test_city_slug_is_case_insensitive(client, db, op):
    make_listing(db, op, "Any")
    assert names(search(client, city="Hyderabad")) == ["Any"]


def test_anchors_radius_and_distance(client, db, op):
    make_listing(db, op, "Near", point=(17.4405, 78.3492))
    make_listing(db, op, "Kondapur", locality="kondapur", point=(17.4600, 78.3630))   # ~2.7 km
    make_listing(db, op, "Ameerpet", locality="ameerpet", point=(17.4375, 78.4482))   # ~10.5 km
    make_listing(db, op, "No point, in Gachibowli", point=None)

    page = search(client, locality="gachibowli", sort="distance")
    assert names(page)[:2] == ["Near", "Kondapur"]
    assert "Ameerpet" not in names(page)
    assert "No point, in Gachibowli" in names(page)   # same locality, even without a point
    assert page["anchor"] == {"kind": "locality", "name": "Gachibowli", "name_te": "గచ్చిబౌలి", "radius_m": 4000}
    near = page["items"][0]
    assert near["distance_m"] % 100 == 0 and near["distance_m"] <= 600  # fuzzed <= 400 m + rounding

    assert "Ameerpet" in names(search(client, locality="gachibowli", radius_km=15))
    assert names(search(client, landmark="ameerpet-metro", sort="distance"))[0] == "Ameerpet"
    assert names(search(client, lat=17.4600, lng=78.3630, radius_km=1)) == ["Kondapur"]

    assert client.get("/v1/public/listings", params={"city": "hyderabad", "sort": "distance"}).json()["code"] \
        == "sort_needs_location"
    assert client.get("/v1/public/listings", params={"city": "hyderabad", "lat": 17.4}).json()["code"] \
        == "location_incomplete"
    assert client.get("/v1/public/listings", params={"city": "hyderabad", "locality": "nowhere"}).json()["code"] \
        == "locality_not_found"


def test_freshness_and_unlisted(client, db, op):
    make_listing(db, op, "Fresh")
    stale = make_listing(db, op, "Stale", fresh=False)
    make_listing(db, op, "Hidden", listed=False)
    assert names(search(client)) == ["Fresh"]

    detail = client.get(f"/v1/public/listings/{stale['slug']}").json()
    assert detail["fresh"] is False
    assert all(r["available_beds"] is None for r in detail["rooms"])   # unconfirmed is not shown as fact

    hidden_slug = db.execute("SELECT slug FROM properties WHERE name = 'Hidden'").fetchone()[0]
    assert client.get(f"/v1/public/listings/{hidden_slug}").json()["code"] == "listing_not_found"


def test_full_beds_and_move_in_date_with_notice(client, db, op):
    p = make_listing(db, op, "Full soon", rooms=((2, False, False, 700000, 2),))
    occupy(db, op, p["id"], n=1)
    occupy(db, op, p["id"], n=1, notice_days_ago=10)      # notice 30 days -> available in ~20 days
    assert search(client)["items"] == []                    # no bed available now

    # The database's date (India time), not the test machine's: from 18:30 to 00:00 UTC they differ by a day.
    today = db.execute("SELECT current_date").fetchone()[0]
    soon = (today + timedelta(days=25)).isoformat()
    later = search(client, move_in=soon)
    assert names(later) == ["Full soon"] and later["items"][0]["available_beds"] == 1
    assert search(client, move_in=(today + timedelta(days=5)).isoformat())["items"] == []

    rooms = client.get(f"/v1/public/listings/{p['slug']}").json()["rooms"]
    assert rooms[0]["available_beds"] == 0
    assert rooms[0]["next_available_on"] == (today + timedelta(days=20)).isoformat()


@pytest.mark.parametrize("sort", ["relevance", "rent", "updated", "distance", "newest"])
def test_cursor_pages_cover_everything_once(client, db, op, sort):
    for i in range(7):
        make_listing(db, op, f"L{i}", rooms=((3, False, False, 500000 + (i % 3) * 100000, 2),),
                     point=(17.4401 + i * 0.002, 78.3489))
    seen, cursor = [], None
    while True:
        params = {"limit": 2, "locality": "gachibowli", "sort": sort} | ({"cursor": cursor} if cursor else {})
        page = search(client, **params)
        assert page["total_listings"] == 7
        seen += names(page)
        cursor = page["next_cursor"]
        if not cursor:
            break
    assert sorted(seen) == [f"L{i}" for i in range(7)]
    if sort == "rent":
        rents = [db.execute("SELECT min(monthly_rent_paise) FROM rooms r JOIN properties p ON p.id = r.property_id "
                            "WHERE p.name = %s", (n,)).fetchone()[0] for n in seen]
        assert rents == sorted(rents)


def test_cursor_is_signed_and_scoped_to_sort(client, db, op):
    for i in range(3):
        make_listing(db, op, f"L{i}")
    cursor = search(client, limit=1)["next_cursor"]
    r = client.get("/v1/public/listings", params={"city": "hyderabad", "cursor": cursor, "sort": "rent"})
    assert r.status_code == 422
    r = client.get("/v1/public/listings", params={"city": "hyderabad", "cursor": cursor[:-2] + "xx"})
    assert r.status_code == 422


def test_public_responses_have_no_personal_data_or_real_coordinates(client, db, op):
    p = make_listing(db, op, "Private Place", point=(17.441234, 78.351234))
    occupy(db, op, p["id"])
    real_lat, real_lng = 17.441234, 78.351234
    bodies = [
        client.get("/v1/public/listings", params={"city": "hyderabad", "locality": "gachibowli"}).text,
        client.get(f"/v1/public/listings/{p['slug']}").text,
        client.get("/v1/public/places", params={"city": "hyderabad", "q": "private"}).text,
        client.get("/v1/public/sitemap").text,
        client.get("/v1/public/cities/hyderabad/localities").text,
    ]
    for body in bodies:
        assert "Secret Street" not in body and "Secretname" not in body and "+9198" not in body
        assert "+919000200001" not in body                     # operator phone
        assert "17.4412" not in body and "78.3512" not in body  # real point, any precision

    detail = json.loads(bodies[1])
    approx = detail["approx_location"]
    dist = db.execute("SELECT ST_Distance(location, ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography) "
                      "FROM properties WHERE id = %s", (approx["lng"], approx["lat"], p["id"])).fetchone()[0]
    assert 50 < dist < approx["radius_m"]  # not the real point, but the circle contains it
    assert (approx["lat"], approx["lng"]) != (real_lat, real_lng)


def test_public_location_is_fuzzed_by_the_database(db, op):
    p = make_listing(db, op, "Fuzz")
    d1 = db.execute("SELECT ST_Distance(location, public_location) FROM properties WHERE id = %s",
                    (p["id"],)).fetchone()[0]
    assert 150 <= d1 <= 400.5
    # Hand-setting public_location is ignored; moving the property re-fuzzes it.
    db.execute("UPDATE properties SET public_location = location WHERE id = %s", (p["id"],))
    assert db.execute("SELECT ST_Distance(location, public_location) > 100 FROM properties WHERE id = %s",
                      (p["id"],)).fetchone()[0]
    db.execute("UPDATE properties SET location = ST_SetSRID(ST_MakePoint(78.36, 17.45), 4326)::geography "
               "WHERE id = %s", (p["id"],))
    d2 = db.execute("SELECT ST_Distance(location, public_location) FROM properties WHERE id = %s",
                    (p["id"],)).fetchone()[0]
    assert 150 <= d2 <= 400.5


def test_small_location_corrections_keep_the_public_point(db, op):
    """Re-fuzzing on every small edit would let repeated public points be averaged to find the PG."""
    p = make_listing(db, op, "Corrections")

    def points():
        return db.execute("SELECT ST_AsText(location::geometry), ST_AsText(public_location::geometry), "
                          "ST_Distance(location, public_location) FROM properties WHERE id = %s",
                          (p["id"],)).fetchone()

    def move(metres: float, toward_public: bool = False):
        # Sideways (90° from the public point) keeps the distance in band; toward it shrinks it.
        turn = "0" if toward_public else "pi() / 2"
        db.execute(f"""UPDATE properties SET location = ST_Project(location, %s,
                           ST_Azimuth(location, public_location) + {turn})::geography WHERE id = %s""",
                   (metres, p["id"]))

    real, public, _ = points()
    move(90)
    real2, public2, d = points()
    assert real2 != real and public2 == public and 150 <= d <= 450

    move(150)  # more than 100 m: a new public point
    _, public3, d = points()
    assert public3 != public2 and 150 <= d <= 400.5

    # A small move toward the public point keeps it only while it stays at least 150 m away.
    for _ in range(12):
        move(300)  # re-fuzz to a fresh random distance
        _, before, d_before = points()
        move(99, toward_public=True)
        _, after, d_after = points()
        if d_before - 99 >= 150.5:
            assert after == before
        elif d_before - 99 < 149.5:
            assert after != before
        assert 150 <= d_after <= 450

    # Still never settable by hand.
    _, before, _ = points()
    db.execute("UPDATE properties SET public_location = location WHERE id = %s", (p["id"],))
    assert points()[1] == before


def test_listing_detail(client, db, op):
    p = make_listing(db, op, "Detail PG", rooms=((2, True, True, 900000, 2), (3, False, False, 750000, 3)))
    db.execute("""UPDATE properties SET food_menu = '{"mon": {"breakfast": "Idli"}}',
                  manager_display_name = 'Ramesh K.', gate_closes_at = '22:30', operating_since = 2019
                  WHERE id = %s""", (p["id"],))
    d = client.get(f"/v1/public/listings/{p['slug']}").json()
    assert d["name"] == "Detail PG" and d["fresh"] and d["available_beds"] == 5 and d["rent_from_paise"] == 750000
    assert [r["sharing"] for r in d["rooms"]] == [2, 3]
    assert d["rooms"][0]["deposit_paise"] == 900000          # default: one month's rent
    assert d["food_menu"] == {"mon": {"breakfast": "Idli", "lunch": None, "dinner": None}}
    assert d["manager_name"] == "Ramesh K." and d["gate_closes_at"] == "22:30:00"
    assert d["payee_name"] and "address" not in d and "phone" not in d and "lat" not in d  # who is paid; no address
    assert d["verification"]["checks"] == [] and d["verification"]["cctv"] is None and d["verified"] is False
    assert {n["name"] for n in d["nearby"]} >= {"Gachibowli bus stop"}
    assert d["city_te"] == "హైదరాబాద్"


def test_places_autocomplete(client, db, op, monkeypatch):
    make_listing(db, op, "Gachibowli Grand PG")
    kinds = {(p["kind"], p["name"]) for p in client.get(
        "/v1/public/places", params={"city": "hyderabad", "q": "gachi"}).json()}
    assert ("locality", "Gachibowli") in kinds and ("listing", "Gachibowli Grand PG") in kinds
    assert ("landmark", "Gachibowli bus stop") in kinds
    te = client.get("/v1/public/places", params={"city": "hyderabad", "q": "గచ్చి"}).json()
    assert te[0]["slug"] == "gachibowli"
    assert client.get("/v1/public/places", params={"city": "hyderabad", "q": "g"}).status_code == 422

    class FakeProvider:
        name = "google"

        def autocomplete(self, q, *, city):
            return [maps.Suggestion("Some Tower", "Raidurg", ref="google:abc123")]

        def resolve(self, ref):
            assert ref == "abc123"
            return (17.43, 78.38)

    monkeypatch.setattr(maps, "provider", lambda: FakeProvider())
    got = client.get("/v1/public/places", params={"city": "hyderabad", "q": "some tower"}).json()
    assert got[0]["kind"] == "landmark"          # our own data first (trigram: Cyber Towers)
    assert got[-1:] == [{"kind": "place", "slug": None, "name": "Some Tower", "name_te": None, "secondary": "Raidurg",
                    "ref": "google:abc123", "lat": None, "lng": None, "landmark_kind": None,
                         "places": None}]
    assert client.get("/v1/public/places/resolve", params={"ref": "google:abc123"}).json() == \
        {"lat": 17.43, "lng": 78.38}
    assert client.get("/v1/public/places/resolve", params={"ref": "ola:abc123"}).json()["code"] == "place_not_found"


def test_places_say_what_they_are_and_how_many_places_are_there(client, db, op):
    make_listing(db, op, "Gachibowli Grand PG")
    got = client.get("/v1/public/places", params={"city": "hyderabad", "q": "gachi"}).json()
    # Areas first, then landmarks, then listing names.
    order = [p["kind"] for p in got]
    assert order == sorted(order, key=["locality", "landmark", "listing"].index)
    area = next(p for p in got if p["kind"] == "locality")
    assert area["places"] >= 1 and area["landmark_kind"] is None
    stop = next(p for p in got if p["kind"] == "landmark")
    assert stop["landmark_kind"] == "bus" and isinstance(stop["places"], int)
    assert next(p for p in got if p["kind"] == "listing")["places"] is None
    # Public data only: no property location, address or owner in a suggestion.
    assert set(got[0]) == {"kind", "landmark_kind", "places", "slug", "name", "name_te", "secondary", "ref",
                           "lat", "lng"}
    # Counts follow what search shows: an unlisted place is not counted.
    before = area["places"]
    db.execute("UPDATE properties SET listed = false WHERE name = 'Gachibowli Grand PG'")
    again = client.get("/v1/public/places", params={"city": "hyderabad", "q": "gachi"}).json()
    assert next(p for p in again if p["kind"] == "locality")["places"] == before - 1


def test_maps_provider_failure_degrades_and_is_recorded(client, db, op, monkeypatch):
    class Broken:
        name = "ola"

        def autocomplete(self, q, *, city):
            raise TimeoutError("slow")

    monkeypatch.setattr(maps, "provider", lambda: Broken())
    r = client.get("/v1/public/places", params={"city": "hyderabad", "q": "zzzz"})
    assert r.status_code == 200 and r.json() == []
    row = db.execute("SELECT service, adapter, ok, code FROM integration_events ORDER BY id DESC LIMIT 1").fetchone()
    assert row == ("maps", "ola", False, "timeout")


def test_maps_without_key_degrades(monkeypatch, db):
    from app.config import settings
    monkeypatch.setattr(settings, "maps_provider", "google")
    monkeypatch.setattr(settings, "maps_api_key", "")
    assert maps.provider().name == "none"
    assert db.execute("SELECT code FROM integration_events WHERE adapter = 'google'").fetchone() == ("not_configured",)


def test_simulated_geocode_uses_reference_data(db):
    city = {"slug": "hyderabad", "name": "Hyderabad"}
    got = maps.SimulatedMaps().geocode("Plot 4, near Raheja Mindspace, Madhapur", city=city)
    assert [g.name for g in got][:2] == ["Raheja Mindspace", "Madhapur"]


def test_shortlist(client, db, op):
    a = make_listing(db, op, "A")
    b = make_listing(db, op, "B")
    hidden = make_listing(db, op, "Hidden", listed=False)
    t1 = make_user(db, "+919000300001", "Tenant One", [("tenant", None)])
    t2 = make_user(db, "+919000300002", "Tenant Two", [("tenant", None)])

    assert client.get("/v1/me/shortlist").status_code == 401
    assert client.put(f"/v1/me/shortlist/{a['id']}", headers=t1["h"]).json() == \
        {"property_id": a["id"], "shortlisted": True}
    client.put(f"/v1/me/shortlist/{a['id']}", headers=t1["h"])  # idempotent
    client.put(f"/v1/me/shortlist/{b['id']}", headers=t1["h"])
    assert client.put(f"/v1/me/shortlist/{hidden['id']}", headers=t1["h"]).json()["code"] == "listing_not_found"

    page = client.get("/v1/me/shortlist", headers=t1["h"], params={"limit": 1}).json()
    assert [i["listing"]["name"] for i in page["items"]] == ["B"] and page["next_cursor"]
    page2 = client.get("/v1/me/shortlist", headers=t1["h"], params={"cursor": page["next_cursor"]}).json()
    assert [i["listing"]["name"] for i in page2["items"]] == ["A"]
    assert set(client.get("/v1/me/shortlist/ids", headers=t1["h"]).json()["property_ids"]) == {a["id"], b["id"]}
    assert client.get("/v1/me/shortlist", headers=t2["h"]).json()["items"] == []

    # The owner hides a shortlisted listing: it stays, flagged.
    db.execute("UPDATE properties SET listed = false WHERE id = %s", (a["id"],))
    items = client.get("/v1/me/shortlist", headers=t1["h"]).json()["items"]
    assert {i["listing"]["name"]: i["listed"] for i in items} == {"A": False, "B": True}

    assert client.delete(f"/v1/me/shortlist/{a['id']}", headers=t1["h"]).json()["shortlisted"] is False
    assert client.delete(f"/v1/me/shortlist/{a['id']}", headers=t1["h"]).status_code == 200


def test_cities_localities_and_sitemap(client, db, op):
    make_listing(db, op, "G1", gender="girls")
    make_listing(db, op, "B1", gender="boys", locality="kondapur", point=(17.46, 78.363))
    make_listing(db, op, "Stale", fresh=False)
    cities = {c["slug"]: c for c in client.get("/v1/public/cities").json()}
    assert cities["hyderabad"]["listings"] == 2 and cities["hyderabad"]["available_beds"] == 6
    assert cities["vijayawada"]["listings"] == 0

    locs = {loc["slug"]: loc for loc in client.get("/v1/public/cities/hyderabad/localities").json()}
    assert locs["gachibowli"]["listings"] == 1 and locs["gachibowli"]["popular"]
    assert client.get("/v1/public/cities/nowhere/localities").json()["code"] == "city_not_found"

    sm = client.get("/v1/public/sitemap").json()
    assert sm["cities"] == ["hyderabad", "vijayawada", "visakhapatnam"]
    assert {(loc["slug"], tuple(loc["genders"])) for loc in sm["localities"]} == \
        {("gachibowli", ("girls",)), ("kondapur", ("boys",))}
    assert len(sm["listings"]) == 2   # stale listing not in the sitemap


def test_unknown_locality_text_is_refused(db, op):
    import psycopg
    with pytest.raises(psycopg.errors.ForeignKeyViolation):
        db.execute("INSERT INTO properties (operator_id, name, gender_policy, address, locality, city) "
                   "VALUES (%s, 'X', 'girls', 'a', 'Nowhere Nagar', 'Hyderabad')", (op,))


def test_typed_place_finds_the_same_places_as_choosing_it(client, db, op):
    """Section 8: typing "Madhapur" returns what choosing Madhapur returns (it used to be 2 vs 6)."""
    make_listing(db, op, "Madhapur Main", locality="madhapur", point=(17.4483, 78.3915))
    make_listing(db, op, "Madhapur Lane", locality="madhapur", point=(17.4500, 78.3900))
    make_listing(db, op, "Kondapur Near", locality="kondapur", point=(17.4600, 78.3630))
    make_listing(db, op, "Gachibowli Near", point=(17.4401, 78.3489))
    make_listing(db, op, "Ameerpet Far", locality="ameerpet", point=(17.4375, 78.4482))

    chosen = set(names(search(client, locality="madhapur")))
    assert {"Madhapur Main", "Madhapur Lane"} <= chosen and "Ameerpet Far" not in chosen
    for typed in ("Madhapur", "madhapur", "  MADHAPUR ", "Madhapr", "మాదాపూర్"):
        page = search(client, q=typed)
        assert set(names(page)) == chosen, typed
        assert page["anchor"]["kind"] == "locality" and page["anchor"]["name"] == "Madhapur", typed

    # An alias: "Hitech City" (and "HITEC") cover Madhapur, Kondapur and Gachibowli, not Ameerpet.
    for typed in ("Hitech City", "hitec", "Cyber Towers"):
        got = set(names(search(client, q=typed)))
        assert {"Madhapur Main", "Kondapur Near", "Gachibowli Near"} <= got, typed
        assert "Ameerpet Far" not in got, typed

    # Not a place: property names, with small typos; nothing matches nonsense.
    make_listing(db, op, "Lakshmi Residency", locality="kondapur", point=(17.4610, 78.3640))
    assert names(search(client, q="Lane")) == ["Madhapur Lane"]
    assert names(search(client, q="Lakshmi Residency")) == ["Lakshmi Residency"]
    assert names(search(client, q="Laksmi Residensy")) == ["Lakshmi Residency"]
    assert search(client, q="zzzz qqqq")["items"] == []


def test_newest_sort_puts_recently_added_places_first(client, db, op):
    old = make_listing(db, op, "Older place")
    db.execute("UPDATE properties SET created_at = now() - interval '30 days' WHERE id = %s", (old["id"],))
    make_listing(db, op, "Newer place")
    assert names(search(client, sort="newest")) == ["Newer place", "Older place"]


def test_name_search_finds_a_full_property_but_plain_search_hides_it(client, db, op):
    """A property with no Available bed is found by its name (partial, any case), shows 0 Available and its
    usual rent, and never leaks the address; without a name it stays out of the results."""
    full = make_listing(db, op, "Trident Ladies Hostel", rooms=((2, False, False, 900000, 2),))
    occupy(db, op, full["id"], n=2)
    make_listing(db, op, "Open Nest", rooms=((3, False, False, 700000, 3),))

    assert names(search(client)) == ["Open Nest"]
    page = search(client, q="tRiDeNt lad")
    assert names(page) == ["Trident Ladies Hostel"]
    item = page["items"][0]
    assert item["available_beds"] == 0 and item["rent_from_paise"] == 900000
    assert page["total_available_beds"] == 0
    assert "Secret Street" not in json.dumps(page)
    # A bed-level filter means "show me beds": the full property is not offered then.
    assert search(client, q="trident", rent_max_paise=1000000)["items"] == []
