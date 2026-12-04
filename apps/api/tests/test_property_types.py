"""Property types as data (migration 025): the lookup table, the API enum kept in sync, the filter, and the
foreign key that refuses unknown types."""
import typing

import psycopg
import pytest

from app.listings import PropertyKind
from tests.test_search import make_listing, names, op, search  # noqa: F401  (op is a fixture)


def test_property_types_endpoint_lists_the_four_types_in_order(client):
    r = client.get("/v1/public/property-types")
    assert r.status_code == 200
    rows = r.json()
    assert [t["key"] for t in rows] == ["pg", "hostel", "coliving", "student_housing"]
    assert rows[3] == {"key": "student_housing", "label_en": "Student housing", "label_te": "విద్యార్థి వసతి",
                       "label_hi": "छात्र आवास", "icon": "book-open", "sort": 40}


def test_api_enum_matches_the_table(db):
    keys = {k for (k,) in db.execute("SELECT key FROM property_types").fetchall()}
    assert set(typing.get_args(PropertyKind)) == keys


def test_filter_by_every_type(client, db, op):  # noqa: F811
    for kind in typing.get_args(PropertyKind):
        make_listing(db, op, f"Place {kind}", kind=kind)
    for kind in typing.get_args(PropertyKind):
        page = search(client, kind=kind)
        assert names(page) == [f"Place {kind}"], kind
        assert page["items"][0]["kind"] == kind
    assert len(names(search(client))) == 4


def test_unknown_type_is_refused_by_the_database(db, op):  # noqa: F811
    listing = make_listing(db, op, "Typed place")
    with pytest.raises(psycopg.errors.ForeignKeyViolation):
        with db.transaction():
            db.execute("UPDATE properties SET kind = 'hotel' WHERE id = %s", (listing["id"],))
    assert client_kind(db, listing["id"]) == "pg"


def test_new_properties_default_to_pg(client, db, world):
    prop = client.post("/v1/properties", headers=world["owner"]["h"], json={
        "name": "Default Kind House", "gender_policy": "coed", "address": "Plot 3, Road 2",
        "locality": "Madhapur", "city": "Hyderabad"}).json()
    assert client_kind(db, prop["id"]) == "pg"


def test_owner_can_change_the_type_to_student_housing(client, db, world, girls_pg):
    pid = girls_pg["property"]["id"]
    r = client.patch(f"/v1/properties/{pid}", headers=world["owner"]["h"], json={"kind": "student_housing"})
    assert r.status_code == 200, r.text
    assert r.json()["kind"] == "student_housing"
    assert client_kind(db, pid) == "student_housing"
    bad = client.patch(f"/v1/properties/{pid}", headers=world["owner"]["h"], json={"kind": "hotel"})
    assert bad.status_code == 422


def client_kind(db, property_id) -> str:
    return db.execute("SELECT kind FROM properties WHERE id = %s", (property_id,)).fetchone()[0]

