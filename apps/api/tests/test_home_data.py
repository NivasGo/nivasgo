"""Section 2 (product-style home page): shortcuts, popular areas, "confirmed in the last 24 hours"."""
import psycopg
import pytest

from tests.conftest import make_user
from tests.test_search import make_listing


@pytest.fixture()
def op(db):
    """An operator whose owner has a verified mobile and email (needed before a listing goes live)."""
    op_id = db.execute("INSERT INTO operators (name, phone) VALUES ('Home PG', '+919000200301') "
                       "RETURNING id").fetchone()[0]
    make_user(db, "+919000200302", "Home Owner", [("owner", op_id)])
    return op_id


def test_shortcuts_point_at_real_places_and_list_nearby_areas_with_places(client, db, op):
    make_listing(db, op, "Kukatpally PG", locality="kukatpally", point=(17.4849, 78.4138))
    make_listing(db, op, "Miyapur PG", locality="miyapur", point=(17.4968, 78.3614))
    rows = client.get("/v1/public/cities/hyderabad/shortcuts").json()
    assert [r["name"] for r in rows] == ["Hitech City", "Financial District", "JNTU Hyderabad", "Osmania University",
                                         "Ameerpet", "University of Hyderabad"]
    assert {r["icon"] for r in rows} == {"office", "college"}
    jntu = rows[2]
    assert jntu["landmark_slug"] == "jntu-kukatpally" and jntu["locality_slug"] is None
    # Only areas that have places available, nearest first, at most 3.
    assert [a["slug"] for a in jntu["nearby"]] == ["kukatpally", "miyapur"]
    assert rows[3]["nearby"] == []  # nothing listed near Osmania University
    assert client.get("/v1/public/cities/nowhere/shortcuts").status_code == 404


def test_a_shortcut_must_point_at_a_place_in_its_city(db):
    with pytest.raises(psycopg.errors.RaiseException):
        db.execute("INSERT INTO place_shortcuts (city_slug, rank, icon, name, name_te, landmark_slug) "
                   "VALUES ('hyderabad', 12, 'office', 'Nowhere', 'ఎక్కడా లేదు', 'no-such-landmark')")
    with pytest.raises(psycopg.errors.RaiseException):  # a Vijayawada locality is not in Hyderabad
        db.execute("INSERT INTO place_shortcuts (city_slug, rank, icon, name, name_te, locality_slug) "
                   "VALUES ('hyderabad', 12, 'office', 'Benz', 'బెంజ్', 'benz-circle')")


def test_popular_areas_have_a_line_and_a_starting_rent(client, db, op):
    make_listing(db, op, "Cheap", locality="madhapur", rooms=((4, False, False, 550000, 2),))
    make_listing(db, op, "Dear", locality="madhapur", rooms=((1, True, True, 1500000, 1),))
    areas = {a["slug"]: a for a in client.get("/v1/public/cities/hyderabad/localities").json()}
    madhapur = areas["madhapur"]
    assert (madhapur["listings"], madhapur["rent_from_paise"]) == (2, 550000)
    assert madhapur["blurb"] and madhapur["blurb_te"]
    assert areas["kondapur"]["rent_from_paise"] is None  # no places: no price


def test_confirmed_within_hours(client, db, op):
    make_listing(db, op, "Today PG")
    old = make_listing(db, op, "Three Days PG")
    db.execute("UPDATE vacancy_confirmations SET confirmed_at = now() - interval '3 days' WHERE property_id = %s",
               (old["id"],))
    names = lambda **p: sorted(i["name"] for i in client.get(  # noqa: E731
        "/v1/public/listings", params={"city": "hyderabad", **p}).json()["items"])
    assert names() == ["Three Days PG", "Today PG"]
    assert names(confirmed_within_hours=24) == ["Today PG"]
    r = client.get("/v1/public/listings", params={"city": "hyderabad", "confirmed_within_hours": 0})
    assert r.status_code == 422
