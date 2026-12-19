"""Owner tools for the listing data (overnight plan, section 3): transit points the owner confirms or hides
(migration 035), the availability freshness steps (remind at 5 days, "may be out of date" at 7, out of search at
14), and waitlist counts per room type (a count only, operator-scoped)."""
from datetime import UTC, datetime, timedelta

import psycopg
import pytest
from psycopg.rows import dict_row

from app.config import Settings, check_startup_settings, settings
from app.routers.owner import _freshness
from jobs import vacancy_ping
from tests.conftest import TEST_DSN, make_user
from tests.test_search import make_listing, occupy

AMEERPET_METRO = (17.4374, 78.4481)


@pytest.fixture()
def world(db):
    op = db.execute("INSERT INTO operators (name, phone, language) VALUES ('Tools PG', '+919000200301', 'en') "
                    "RETURNING id").fetchone()[0]
    owner = make_user(db, "+919000200302", "Tools Owner", [("owner", op)])
    other_op = db.execute("INSERT INTO operators (name, phone) VALUES ('Elsewhere', '+919000200303') "
                          "RETURNING id").fetchone()[0]
    other = make_user(db, "+919000200304", "Other Owner", [("owner", other_op)])
    staff = make_user(db, "+919000200305", "Tools Staff", [("staff", op)])
    return {"op": op, "owner": owner, "other": other, "staff": staff}


def _age(db, pid, days, hours=2):
    """Availability last confirmed `days` days (and a couple of hours) ago."""
    db.execute("UPDATE vacancy_confirmations SET confirmed_at = now() - make_interval(days => %s, hours => %s) "
               "WHERE property_id = %s", (days, hours, pid))


def _search_names(client):
    return [i["name"] for i in client.get("/v1/public/listings", params={"city": "hyderabad"}).json()["items"]]


# --- transit points ---------------------------------------------------------------------------------------

def test_owner_confirms_or_hides_transit_points_and_hidden_ones_never_show(client, db, world):
    listing = make_listing(db, world["op"], "Transit PG", locality="ameerpet", point=AMEERPET_METRO)
    url, h = f"/v1/properties/{listing['id']}/transit", world["owner"]["h"]
    points = client.get(url, headers=h).json()
    assert len(points) == 2 and {p["status"] for p in points} == {"unreviewed"}
    first, second = points
    assert first["distance_m"] <= second["distance_m"] and first["mode"] == "metro"

    r = client.put(f"{url}/{second['landmark_id']}", headers=h, json={"status": "confirmed"})
    assert r.status_code == 200 and r.json()["status"] == "confirmed"
    r = client.put(f"{url}/{first['landmark_id']}", headers=h, json={"status": "hidden"})
    assert r.status_code == 200 and r.json()["status"] == "hidden"
    assert [p["status"] for p in client.get(url, headers=h).json()] == ["hidden", "confirmed"]

    # Public: the hidden point is gone from the page and the card; the card shows the next one instead.
    detail = client.get(f"/v1/public/listings/{listing['slug']}").json()
    assert [t["name"] for t in detail["transit"]] == [second["name"]]
    card = client.get("/v1/public/listings", params={"city": "hyderabad", "locality": "ameerpet"}).json()["items"][0]
    assert card["transit"]["name"] == second["name"]
    shortlist = client.get("/v1/public/listings/cards", params={"ids": listing["id"]}).json()
    assert [c["transit"]["name"] for c in shortlist] == [second["name"]]

    # The decision outlives a recompute (a station added somewhere else re-runs every property).
    db.execute("""INSERT INTO landmarks (city_slug, slug, name, kind, transit_mode, location)
                  VALUES ('hyderabad', 'far-test-stop', 'Far test stop', 'transit', 'bus', pt(17.30, 78.60))""")
    assert [p["status"] for p in client.get(url, headers=h).json()] == ["hidden", "confirmed"]
    assert [t["name"] for t in client.get(f"/v1/public/listings/{listing['slug']}").json()["transit"]] \
        == [second["name"]]
    db.execute("DELETE FROM landmarks WHERE slug = 'far-test-stop'")

    # Confirming shows it again; every decision is audited.
    client.put(f"{url}/{first['landmark_id']}", headers=h, json={"status": "confirmed"})
    assert len(client.get(f"/v1/public/listings/{listing['slug']}").json()["transit"]) == 2
    audits = db.execute("SELECT actor_id, entity_id, detail->>'status' FROM audit_log "
                        "WHERE action = 'property.transit_review' ORDER BY id").fetchall()
    assert [a[2] for a in audits] == ["confirmed", "hidden", "confirmed"]
    assert {str(a[0]) for a in audits} == {str(world["owner"]["id"])} and audits[0][1] == listing["id"]


def test_transit_points_cannot_be_invented_and_are_operator_scoped(client, db, world):
    listing = make_listing(db, world["op"], "Scoped PG", locality="ameerpet", point=AMEERPET_METRO)
    url = f"/v1/properties/{listing['id']}/transit"
    point = client.get(url, headers=world["owner"]["h"]).json()[0]
    # A landmark that is not one of the measured points: 404, nothing stored.
    far = db.execute("SELECT id FROM landmarks WHERE slug = 'benz-circle-bus-stop'").fetchone()[0]
    r = client.put(f"{url}/{far}", headers=world["owner"]["h"], json={"status": "confirmed"})
    assert r.status_code == 404 and r.json()["code"] == "transit_point_not_found"
    assert client.put(f"{url}/{point['landmark_id']}", headers=world["owner"]["h"],
                      json={"status": "moved"}).status_code == 422
    # Another operator gets 404; staff (bed map only) are refused; no login is 401.
    assert client.get(url, headers=world["other"]["h"]).status_code == 404
    assert client.put(f"{url}/{point['landmark_id']}", headers=world["other"]["h"],
                      json={"status": "hidden"}).status_code == 404
    assert client.get(url, headers=world["staff"]["h"]).status_code == 403
    assert client.get(url).status_code == 401
    assert db.execute("SELECT count(*) FROM property_transit_reviews").fetchone()[0] == 0


def test_hidden_points_are_filtered_by_the_database_view(db, world):
    """The rule lives in the database: property_transit_public never has a hidden row."""
    listing = make_listing(db, world["op"], "View PG", locality="ameerpet", point=AMEERPET_METRO)
    lm = db.execute("SELECT landmark_id FROM property_transit WHERE property_id = %s AND rank = 1",
                    (listing["id"],)).fetchone()[0]
    db.execute("INSERT INTO property_transit_reviews (property_id, landmark_id, status) VALUES (%s, %s, 'hidden')",
               (listing["id"], lm))
    rows = db.execute("SELECT landmark_id, rank, public_rank FROM property_transit_public WHERE property_id = %s",
                      (listing["id"],)).fetchall()
    assert len(rows) == 1 and rows[0][0] != lm and (rows[0][1], rows[0][2]) == (2, 1)
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("INSERT INTO property_transit_reviews (property_id, landmark_id, status) "
                   "VALUES (%s, %s, 'shown')", (listing["id"], lm))


# --- availability freshness steps ------------------------------------------------------------------------

def test_freshness_steps_on_the_dashboard(client, db, world):
    listing = make_listing(db, world["op"], "Steps PG")
    url, h = f"/v1/properties/{listing['id']}/dashboard", world["owner"]["h"]
    expected = {0: "fresh", 4: "fresh", 5: "remind", 6: "remind", 7: "out_of_date", 13: "out_of_date",
                14: "hidden", 30: "hidden"}
    for days, step in expected.items():
        _age(db, listing["id"], days)
        d = client.get(url, headers=h).json()
        assert d["freshness"] == step, (days, d)
    last = datetime.fromisoformat(d["last_verified_at"])
    assert datetime.fromisoformat(d["out_of_date_on"]) - last == timedelta(days=7)
    assert datetime.fromisoformat(d["hides_on"]) - last == timedelta(days=14)
    assert d["listed"] is True

    # One tap brings it back.
    r = client.post(f"/v1/properties/{listing['id']}/vacancy/confirm", headers=h)
    assert r.status_code == 201
    assert client.get(url, headers=h).json()["freshness"] == "fresh"
    assert client.get(url, headers=world["other"]["h"]).status_code == 404


def test_freshness_boundaries_follow_the_settings(monkeypatch):
    now = datetime(2026, 12, 4, 12, 0, tzinfo=UTC)
    assert _freshness(None, now)["freshness"] == "hidden"  # never confirmed
    monkeypatch.setattr(settings, "vacancy_remind_days", 2)
    monkeypatch.setattr(settings, "vacancy_fresh_days", 3)
    monkeypatch.setattr(settings, "vacancy_hide_days", 4)
    steps = [_freshness(now - timedelta(days=d), now)["freshness"] for d in (1, 2, 3, 4)]
    assert steps == ["fresh", "remind", "out_of_date", "hidden"]


def test_thresholds_must_be_in_order():
    ok = Settings(app_env="test")
    assert (ok.vacancy_remind_days, ok.vacancy_fresh_days, ok.vacancy_hide_days) == (5, 7, 14)
    assert not any("VACANCY" in p for p in check_startup_settings(ok))
    bad = Settings(app_env="test", vacancy_remind_days=7, vacancy_fresh_days=7, vacancy_hide_days=14)
    assert any("VACANCY_REMIND_DAYS" in p for p in check_startup_settings(bad))


def test_tenants_see_out_of_date_at_7_days_and_search_drops_it_at_14(client, db, world):
    listing = make_listing(db, world["op"], "Aging PG")

    def card():
        items = client.get("/v1/public/listings", params={"city": "hyderabad"}).json()["items"]
        return next((i for i in items if i["name"] == "Aging PG"), None)

    assert card()["fresh"] is True
    _age(db, listing["id"], 6)
    assert card()["fresh"] is True
    _age(db, listing["id"], 8)  # still in search, marked "Availability may be out of date"
    assert card()["fresh"] is False and card()["available_beds"] == 3
    detail = client.get(f"/v1/public/listings/{listing['slug']}").json()
    assert detail["fresh"] is False
    city = next(c for c in client.get("/v1/public/cities").json() if c["slug"] == "hyderabad")
    assert city["listings"] >= 1  # counts match what search shows
    _age(db, listing["id"], 14)  # out of search results; the page still opens and says why
    assert card() is None and "Aging PG" not in _search_names(client)
    assert client.get(f"/v1/public/listings/{listing['slug']}").status_code == 200
    # Confirming brings it straight back.
    client.post(f"/v1/properties/{listing['id']}/vacancy/confirm", headers=world["owner"]["h"])
    assert card()["fresh"] is True


def test_reminders_at_5_7_and_14_days_once_a_week_each(db, world):
    listing = make_listing(db, world["op"], "Remind PG")
    owner = world["owner"]
    with psycopg.connect(TEST_DSN, row_factory=dict_row, autocommit=True) as conn:
        def outbox():
            return [r["event_key"] for r in conn.execute(
                "SELECT event_key FROM notifications_outbox WHERE recipient_user_id = %s ORDER BY id", (owner["id"],))]

        # A fixed Wednesday noon in India, so all steps fall in the same ISO week.
        now = datetime(2026, 12, 2, 12, 0, tzinfo=UTC)

        def confirmed(days):
            db.execute("UPDATE vacancy_confirmations SET confirmed_at = %s WHERE property_id = %s",
                       (now - timedelta(days=days, hours=1), listing["id"]))

        confirmed(4)
        assert vacancy_ping.remind(conn, now=now) == 0
        confirmed(5)
        assert vacancy_ping.remind(conn, now=now) == 1
        assert vacancy_ping.remind(conn, now=now) == 0  # once a week
        assert outbox() == ["availability.weekly_check"]
        confirmed(7)
        assert vacancy_ping.remind(conn, now=now) == 1
        confirmed(14)
        assert vacancy_ping.remind(conn, now=now) == 1
        assert vacancy_ping.remind(conn, now=now) == 0
        assert outbox() == ["availability.weekly_check", "availability.out_of_date", "availability.hidden"]
        rows = {r["event_key"]: r for r in conn.execute(
            "SELECT event_key, variables, dedupe_key FROM notifications_outbox WHERE recipient_user_id = %s",
            (owner["id"],))}
        assert rows["availability.weekly_check"]["variables"] == {"property": "Remind PG", "beds": 3}
        assert rows["availability.out_of_date"]["variables"] == {"property": "Remind PG", "days": 7, "beds": 3}
        assert rows["availability.hidden"]["variables"] == {"property": "Remind PG", "days": 14, "beds": 3}
        assert rows["availability.hidden"]["dedupe_key"].endswith(":2026-49")
        # Next week, still hidden: one more reminder, not more.
        later = now + timedelta(days=7)
        assert vacancy_ping.remind(conn, now=later) == 1
        assert vacancy_ping.remind(conn, now=later) == 0


def test_hidden_listings_and_never_confirmed_ones_get_the_hidden_reminder(db, world):
    make_listing(db, world["op"], "Never PG", fresh=False)
    with psycopg.connect(TEST_DSN, row_factory=dict_row, autocommit=True) as conn:
        assert vacancy_ping.remind(conn) == 1
        row = conn.execute("SELECT event_key, variables FROM notifications_outbox WHERE recipient_user_id = %s",
                           (world["owner"]["id"],)).fetchone()
    assert row["event_key"] == "availability.hidden" and row["variables"]["days"] == 14


# --- waitlist counts ---------------------------------------------------------------------------------------

def test_owner_sees_waitlist_counts_per_room_type_only(client, db, world):
    listing = make_listing(db, world["op"], "Popular PG",
                           rooms=((2, True, True, 900000, 2), (3, False, False, 700000, 1)))
    occupy(db, world["op"], listing["id"], n=3)  # everything is full
    for i in range(3):
        t = make_user(db, f"+91900020031{i}", f"Waiting Person {i}", [("tenant", None)])
        assert client.post("/v1/waitlist", headers=t["h"], json={
            "property_id": listing["id"], "sharing": 2, "ac": True, "attached_bath": True}).status_code == 201
    t = make_user(db, "+919000200319", "Another Person", [("tenant", None)])
    client.post("/v1/waitlist", headers=t["h"], json={
        "property_id": listing["id"], "sharing": 3, "ac": False, "attached_bath": False})
    # An expired request does not count.
    db.execute("UPDATE room_waitlist SET created_at = now() - interval '61 days' WHERE user_id = %s", (t["id"],))

    url = f"/v1/properties/{listing['id']}/waitlist"
    r = client.get(url, headers=world["owner"]["h"])
    assert r.status_code == 200
    assert r.json() == [{"sharing": 2, "ac": True, "attached_bath": True, "waiting": 3}]
    # A count only: no names, phones or ids anywhere in the response.
    assert "Waiting Person" not in r.text and "+9198" not in r.text and "user" not in r.text
    # Another operator gets 404; staff are refused; no login is 401.
    assert client.get(url, headers=world["other"]["h"]).status_code == 404
    assert client.get(url, headers=world["staff"]["h"]).status_code == 403
    assert client.get(url).status_code == 401


# --- the owner's own pin ------------------------------------------------------------------------------------

def test_owner_sees_the_exact_pin_of_their_own_property_and_nobody_else_does(client, db, world):
    listing = make_listing(db, world["op"], "Pinned PG", locality="ameerpet", point=AMEERPET_METRO)
    url = f"/v1/properties/{listing['id']}/settings"
    s = client.get(url, headers=world["owner"]["h"]).json()
    assert s["has_location"] is True
    assert s["location"] == pytest.approx({"lat": AMEERPET_METRO[0], "lng": AMEERPET_METRO[1]})
    # Another operator: 404 and no body with a location.
    r = client.get(url, headers=world["other"]["h"])
    assert r.status_code == 404 and "location" not in r.text.replace("location_", "")
    # No pin yet: null.
    db.execute("UPDATE properties SET location = NULL WHERE id = %s", (listing["id"],))
    assert client.get(url, headers=world["owner"]["h"]).json()["location"] is None


def test_public_listing_endpoints_never_carry_the_exact_pin(client, db, world):
    listing = make_listing(db, world["op"], "Public PG", locality="ameerpet", point=AMEERPET_METRO)
    exact = f"{AMEERPET_METRO[0]}"
    for path in ("/v1/public/listings?city=hyderabad", f"/v1/public/listings/{listing['slug']}"):
        r = client.get(path)
        assert r.status_code == 200, path
        assert exact not in r.text and "has_location" not in r.text
