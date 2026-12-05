"""Migration 037 and the listing: claims the data has to back up (2026-12-05 click-through).

- "Veg only" never sits next to a non-veg menu (the database refuses it; the API says why).
- Room types that read the same at different rents say which floor each is on.
- The Safe Stay badge needs every current resident police-verified; dashboard, compliance and the public
  listing agree, and the reason is given.
"""
import psycopg
import pytest
from psycopg.types.json import Jsonb

from tests.conftest import resident
from tests.test_compliance_and_public import add_all_docs, completed_upload
from tests.test_search import make_listing, op  # noqa: F401 (op: a fixture)

NON_VEG_MENU = {"mon": {"breakfast": "Bread, omelette", "lunch": "Chicken / veg biryani", "dinner": "Chapati, dal"}}


def test_database_finds_non_veg_dishes_in_english_and_telugu(db):
    found = db.execute("SELECT menu_non_veg_items(%s::jsonb)", (Jsonb({
        "mon": {"breakfast": "Bread, omelette", "lunch": "Veg pulao", "dinner": "Rice, egg curry"},
        "tue": {"breakfast": "Eggplant curry", "lunch": "చికెన్ బిర్యానీ", "dinner": "Paneer, chapati"},
        "wed": {"lunch": "Fish fry", "dinner": "Non-veg thali"}}),)).fetchone()[0]
    assert sorted(found) == sorted(["Bread, omelette", "Rice, egg curry", "చికెన్ బిర్యానీ", "Fish fry",
                                    "Non-veg thali"])  # "Eggplant" is a vegetable
    assert db.execute("SELECT menu_non_veg_items(NULL)").fetchone()[0] == []


def test_veg_only_listing_cannot_have_a_non_veg_menu(client, db, world, girls_pg):
    pid, h = girls_pg["property"]["id"], world["owner"]["h"]
    url = f"/v1/properties/{pid}"
    assert client.patch(url, headers=h, json={"food_menu": NON_VEG_MENU}).status_code == 200
    r = client.patch(url, headers=h, json={"veg_only": True})
    assert r.status_code == 422 and r.json()["code"] == "veg_only_menu_has_non_veg"
    assert client.get(f"{url}/settings", headers=h).json()["veg_only"] is False  # nothing changed

    veg = {"mon": {"breakfast": "Idli", "lunch": "Veg biryani", "dinner": "Chapati, paneer"}}
    r = client.patch(url, headers=h, json={"veg_only": True, "food_menu": veg})
    assert r.status_code == 200 and r.json()["veg_only"] is True
    # Adding a non-veg dish to a veg-only menu is refused too.
    r = client.patch(url, headers=h, json={"food_menu": NON_VEG_MENU})
    assert r.json()["code"] == "veg_only_menu_has_non_veg"
    # The rule lives in the database, not only in the API.
    with pytest.raises(psycopg.errors.CheckViolation) as e:
        db.execute("UPDATE properties SET food_menu = %s WHERE id = %s",
                   (Jsonb(NON_VEG_MENU), pid))
    assert e.value.diag.constraint_name == "properties_veg_only_menu"


def test_same_looking_room_types_say_their_floor(client, db, op):  # noqa: F811
    listing = make_listing(db, op, "Floors PG", rooms=())
    for label, floor, sharing, rent in (("102", 1, 3, 750000), ("201", 2, 3, 700000), ("101", 1, 2, 900000)):
        room = db.execute("INSERT INTO rooms (property_id, label, floor, sharing, monthly_rent_paise) "
                          "VALUES (%s, %s, %s, %s, %s) RETURNING id", (listing["id"], label, floor, sharing, rent)
                          ).fetchone()[0]
        db.execute("INSERT INTO beds (room_id, label) VALUES (%s, 'A')", (room,))
    rooms = {r["rent_paise"]: r for r in client.get(f"/v1/public/listings/{listing['slug']}").json()["rooms"]}
    assert (rooms[750000]["floors"], rooms[750000]["shares_description"]) == ([1], True)
    assert (rooms[700000]["floors"], rooms[700000]["shares_description"]) == ([2], True)
    assert (rooms[900000]["floors"], rooms[900000]["shares_description"]) == ([1], False)


def verify_everything(client, db, world, pid):
    for i in add_all_docs(client, db, world, pid):
        client.post(f"/v1/admin/compliance-documents/{i}/verify", headers=world["admin"]["h"])
    client.post(f"/v1/properties/{pid}/cctv-checks", headers=world["warden"]["h"],
                json={"cameras_total": 4, "cameras_working": 4,
                      "upload_id": completed_upload(db, world["warden"]["id"], pid, "cctv_photo", "image/jpeg")})


def test_badge_needs_every_current_resident_police_verified(client, db, world, girls_pg):
    pid, h = girls_pg["property"]["id"], world["owner"]["h"]
    verify_everything(client, db, world, pid)
    slug = db.execute("SELECT slug FROM properties WHERE id = %s", (pid,)).fetchone()[0]
    assert client.get(f"/v1/properties/{pid}/compliance", headers=h).json()["badge"]["eligible"] is True

    stays = [client.post("/v1/stays/move-in", headers=h, json={
        "bed_id": girls_pg["r101"]["beds"][i]["id"],
        "resident": resident(full_name=f"Priya {i}", phone=f"+91987650000{i}")}).json() for i in range(2)]
    db.execute("UPDATE properties SET listed = true WHERE id = %s", (pid,))

    badge = client.get(f"/v1/properties/{pid}/compliance", headers=h).json()["badge"]
    assert badge["eligible"] is False and badge["reasons"] == ["police_verification:2_not_verified"]
    dash = client.get(f"/v1/properties/{pid}/dashboard", headers=h).json()
    assert dash["verified"] is False and dash["badge_reasons"] == ["police_verification:2_not_verified"]
    public = client.get(f"/v1/public/listings/{slug}").json()
    assert public["verified"] is False and public["verification"]["residents_police_verified"] is False
    assert "Priya" not in str(public)  # a yes/no only

    client.put(f"/v1/stays/{stays[0]['id']}/police-verification", headers=h, json={"status": "verified"})
    badge = client.get(f"/v1/properties/{pid}/compliance", headers=h).json()["badge"]
    assert badge["reasons"] == ["police_verification:1_not_verified"]

    # Submitted is not done; a resident who moved out no longer counts.
    client.put(f"/v1/stays/{stays[1]['id']}/police-verification", headers=h, json={"status": "submitted"})
    assert client.get(f"/v1/properties/{pid}/dashboard", headers=h).json()["verified"] is False
    db.execute("UPDATE stays SET move_out_date = current_date WHERE id = %s", (stays[1]["id"],))
    dash = client.get(f"/v1/properties/{pid}/dashboard", headers=h).json()
    assert dash["verified"] is True and dash["badge_reasons"] == []
    public = client.get(f"/v1/public/listings/{slug}").json()
    assert public["verified"] is True and public["verification"]["residents_police_verified"] is True


def test_a_place_with_nobody_living_there_is_not_held_back(client, db, world, girls_pg):
    pid = girls_pg["property"]["id"]
    verify_everything(client, db, world, pid)
    badge = client.get(f"/v1/properties/{pid}/compliance", headers=world["owner"]["h"]).json()["badge"]
    assert badge["eligible"] is True
