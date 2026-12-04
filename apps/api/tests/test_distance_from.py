"""Search part B: "Distance from" an office or college. It measures and sorts, never filters, and uses the
public (fuzzed) location."""
import pytest

from tests.conftest import make_user
from tests.test_search import make_listing

FIN_DISTRICT = (17.4130, 78.3420)
KUKATPALLY = (17.4849, 78.4138)


@pytest.fixture()
def two(db):
    op = db.execute("INSERT INTO operators (name, phone) VALUES ('Dist PG', '+919800000601') "
                    "RETURNING id").fetchone()[0]
    make_user(db, "+919800000602", "Dist Owner", [("owner", op)])
    near = make_listing(db, op, "Near Office PG", locality="nanakramguda", point=(17.4170, 78.3420))
    far = make_listing(db, op, "Far Away PG", locality="kukatpally", point=KUKATPALLY)
    return near, far


def search(client, **p):
    r = client.get("/v1/public/listings", params={"city": "hyderabad", **p})
    assert r.status_code == 200, r.text
    return r.json()


def test_distance_from_a_landmark_measures_and_sorts_without_filtering(client, db, two):
    page = search(client, from_landmark="financial-district", sort="distance")
    assert [i["name"] for i in page["items"]] == ["Near Office PG", "Far Away PG"]  # both: no radius filter
    assert page["distance_from"] == {"name": "Financial District", "name_te": "ఫైనాన్షియల్ డిస్ట్రిక్ట్"}
    near, far = page["items"]
    # From the public point (150-400 m from the real one), rounded to 100 m.
    expected = db.execute(
        """SELECT round(ST_Distance(p.public_location, lm.location)::numeric, -2)::int FROM properties p, landmarks lm
           WHERE p.name = 'Near Office PG' AND lm.slug = 'financial-district'""").fetchone()[0]
    assert near["distance_m"] == expected and far["distance_m"] > 8000


def test_distance_from_a_point_is_rounded_and_named(client, db, two):
    page = search(client, from_lat=17.41301234, from_lng=78.34209876, from_name="My office", sort="distance")
    assert page["distance_from"] == {"name": "My office", "name_te": None}
    assert page["items"][0]["name"] == "Near Office PG"
    r = client.get("/v1/public/listings", params={"city": "hyderabad", "from_lat": 17.4})
    assert r.status_code == 422 and r.json()["code"] == "location_incomplete"


def test_distance_sort_needs_a_place(client, two):
    r = client.get("/v1/public/listings", params={"city": "hyderabad", "sort": "distance"})
    assert r.status_code == 422 and r.json()["code"] == "sort_needs_location"


def test_area_filter_and_distance_from_together(client, two):
    page = search(client, locality="kukatpally", from_landmark="financial-district")
    assert [i["name"] for i in page["items"]] == ["Far Away PG"]  # the area filters; distance-from only measures
    assert page["items"][0]["distance_m"] > 8000
