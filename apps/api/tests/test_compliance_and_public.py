from datetime import date, timedelta

from tests.conftest import completed_upload, resident

REQUIRED = ["police_registration", "trade_licence", "fssai", "fire_noc", "building_approval"]


def add_all_docs(client, db, world, pid, expires=None):
    ids = []
    for t in REQUIRED:
        d = client.post(f"/v1/properties/{pid}/compliance-documents", headers=world["owner"]["h"], json={
            "doc_type": t, "doc_number": f"{t.upper()}-001", "issued_on": "2025-01-01",
            "expires_on": expires or str(date.today() + timedelta(days=365)),
            "upload_id": completed_upload(db, world["owner"]["id"], pid)}).json()
        ids.append(d["id"])
    return ids


def test_badge_requires_verified_docs_and_working_cctv(client, db, world, girls_pg):
    pid, h = girls_pg["property"]["id"], world["owner"]["h"]
    badge = client.get(f"/v1/properties/{pid}/compliance", headers=h).json()["badge"]
    assert badge["eligible"] is False and "cctv:never_checked" in badge["reasons"]

    ids = add_all_docs(client, db, world, pid)
    reasons = client.get(f"/v1/properties/{pid}/compliance", headers=h).json()["badge"]["reasons"]
    assert "fire_noc:unverified" in reasons  # owners cannot self-verify

    assert client.post(f"/v1/admin/compliance-documents/{ids[0]}/verify", headers=h).status_code == 403
    for i in ids:
        assert client.post(f"/v1/admin/compliance-documents/{i}/verify", headers=world["admin"]["h"]).status_code == 200

    client.post(f"/v1/properties/{pid}/cctv-checks", headers=world["warden"]["h"],
                json={"cameras_total": 6, "cameras_working": 4,
                      "upload_id": completed_upload(db, world["warden"]["id"], pid, "cctv_photo", "image/jpeg")})
    status = client.get(f"/v1/properties/{pid}/compliance", headers=h).json()
    assert status["badge"]["eligible"] is False and status["badge"]["reasons"] == ["cctv:2_not_working"]
    assert status["last_cctv"]["cameras_total"] == 6 and status["last_cctv"]["cameras_working"] == 4

    client.post(f"/v1/properties/{pid}/cctv-checks", headers=world["warden"]["h"],
                json={"cameras_total": 6, "cameras_working": 6,
                      "upload_id": completed_upload(db, world["warden"]["id"], pid, "cctv_photo", "image/jpeg")})
    badge = client.get(f"/v1/properties/{pid}/compliance", headers=h).json()["badge"]
    assert badge["eligible"] is True and badge["reasons"] == []


def test_expired_document_is_flagged(client, db, world, girls_pg):
    pid = girls_pg["property"]["id"]
    client.post(f"/v1/properties/{pid}/compliance-documents", headers=world["owner"]["h"], json={
        "doc_type": "fire_noc", "doc_number": "F-1", "issued_on": "2024-01-01",
        "expires_on": "2025-01-01", "upload_id": completed_upload(db, world["owner"]["id"], pid)})
    docs = client.get(f"/v1/properties/{pid}/compliance", headers=world["owner"]["h"]).json()["documents"]
    assert {d["doc_type"]: d["status"] for d in docs}["fire_noc"] == "expired"


def test_register_export_is_role_gated_and_audited(db, client, world, girls_pg):
    pid = girls_pg["property"]["id"]
    client.post("/v1/stays/move-in", headers=world["owner"]["h"], json={
        "bed_id": girls_pg["r102"]["beds"][0]["id"], "resident": resident()})
    url = f"/v1/properties/{pid}/exports/resident-register.csv"
    assert client.get(url, headers=world["staff"]["h"]).status_code == 403
    r = client.get(url, headers=world["warden"]["h"])
    assert r.status_code == 200 and "XXXX-XXXX-4321" in r.text and "Priya Reddy" in r.text
    logged = db.execute("SELECT actor_id FROM audit_log WHERE action = 'export.resident_register'").fetchall()
    assert [row[0] for row in logged] == [world["warden"]["id"]]


def test_public_search_shows_fresh_listings_without_personal_data(db, client, world, girls_pg):
    pid = girls_pg["property"]["id"]
    # Brand-new property with no activity is NOT fresh -> hidden.
    assert client.get("/v1/public/listings", params={"city": "Hyderabad"}).json()["items"] == []

    client.post("/v1/stays/move-in", headers=world["owner"]["h"], json={
        "bed_id": girls_pg["r101"]["beds"][0]["id"], "resident": resident()})
    res = client.get("/v1/public/listings", params={"city": "hyderabad", "gender": "girls"}).json()["items"]
    assert len(res) == 1
    listing = res[0]
    assert listing["available_beds"] == 4 and listing["rent_from_paise"] == 750000
    assert listing["verified"] is False
    text = str(listing)
    assert "Priya" not in text and "Anjaiah" not in text  # no residents, no street address

    filtered = client.get("/v1/public/listings", params={"city": "Hyderabad", "rent_max_paise": 700000}).json()["items"]
    assert filtered == []

    # Past VACANCY_FRESH_DAYS (7) it stays in search marked out of date; past VACANCY_HIDE_DAYS (14) it leaves.
    db.execute("UPDATE stays SET created_at = now() - interval '10 days'")
    items = client.get("/v1/public/listings", params={"city": "Hyderabad"}).json()["items"]
    assert [i["fresh"] for i in items] == [False]
    db.execute("UPDATE stays SET created_at = now() - interval '15 days'")
    assert client.get("/v1/public/listings", params={"city": "Hyderabad"}).json()["items"] == []
    client.post(f"/v1/properties/{pid}/vacancy/confirm", headers=world["warden"]["h"])
    assert len(client.get("/v1/public/listings", params={"city": "Hyderabad"}).json()["items"]) == 1
