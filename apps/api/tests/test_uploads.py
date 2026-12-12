"""Uploads (R2/MinIO): presigned PUT, photo pipeline to WebP, moderation, private files, demo guard,
retention. Storage tests need S3_ENDPOINT_URL (docker compose and CI provide MinIO)."""
import re
from datetime import date, timedelta
from io import BytesIO
from urllib.parse import parse_qs, urlparse

import httpx2
import psycopg
import pytest
from PIL import Image

from app import retention, storage
from app.config import settings
from app.photos import InvalidImage, make_variants, process_image, sniff, variant_key
from tests.conftest import make_user, resident, scan_now

needs_s3 = pytest.mark.skipif(not settings.s3_endpoint_url, reason="S3_ENDPOINT_URL not set (start MinIO)")

GPS_IFD = 0x8825
UUID = r"[0-9a-f-]{36}"
KEY_PATTERN = re.compile(rf"^(raw/{UUID}|(files|photos|p)/{UUID}\.webp)$")


def jpeg_with_gps(width=3000, height=2000, orientation=1) -> bytes:
    im = Image.new("RGB", (width, height), (15, 92, 85))
    exif = Image.Exif()
    exif[0x010F] = "PhoneMaker"
    exif[0x0112] = orientation
    gps = exif.get_ifd(GPS_IFD)
    gps[1], gps[2] = "N", (17.0, 26.0, 24.3)
    gps[3], gps[4] = "E", (78.0, 20.0, 56.1)
    out = BytesIO()
    im.save(out, "JPEG", exif=exif)
    return out.getvalue()


PDF = b"%PDF-1.7\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"


@pytest.fixture(scope="module", autouse=True)
def buckets():
    if settings.s3_endpoint_url:
        storage.ensure_bucket()


def upload(client, h, data: bytes, *, purpose, content_type, **target):
    ticket = client.post("/v1/uploads", headers=h, json={"purpose": purpose, "content_type": content_type,
                                                          "size_bytes": len(data)} | target)
    assert ticket.status_code == 201, ticket.text
    t = ticket.json()
    put = httpx2.put(t["url"], content=data, headers=t["headers"])
    assert put.status_code == 200, put.text
    return t


# --- image processing (no storage needed) ---------------------------------------------------------
def test_process_image_strips_gps_and_metadata_resizes_and_outputs_webp():
    with Image.open(BytesIO(jpeg_with_gps())) as original:
        assert original.getexif().get_ifd(GPS_IFD)  # the fixture really carries a location
    p = process_image(jpeg_with_gps())
    with Image.open(BytesIO(p.data)) as im:
        assert im.format == "WEBP" and p.content_type == "image/webp"
        assert len(im.getexif()) == 0 and "exif" not in im.info and "xmp" not in im.info
        assert (im.width, im.height) == (p.width, p.height) == (1600, 1067)


def test_process_image_applies_orientation_before_stripping():
    p = process_image(jpeg_with_gps(width=1200, height=800, orientation=6))
    assert (p.width, p.height) == (800, 1200)


def test_non_images_are_rejected_and_types_are_sniffed():
    with pytest.raises(InvalidImage):
        process_image(PDF)
    assert sniff(PDF) == "application/pdf" and sniff(jpeg_with_gps(10, 10)) == "image/jpeg"
    assert sniff(b"MZ\x90\x00") is None


# --- declared type / size rules -------------------------------------------------------------------
def test_upload_rules_per_purpose(client, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    big = client.post("/v1/uploads", headers=h, json={"purpose": "listing_photo", "content_type": "image/jpeg",
                                                      "size_bytes": 16 * 1024 * 1024, "property_id": pid})
    assert big.json()["code"] == "upload_too_large"
    pdf_photo = client.post("/v1/uploads", headers=h, json={"purpose": "listing_photo", "content_type":
                                                            "application/pdf", "size_bytes": 10, "property_id": pid})
    assert pdf_photo.json()["code"] == "upload_type_not_allowed"
    staff = client.post("/v1/uploads", headers=world["staff"]["h"], json={
        "purpose": "listing_photo", "content_type": "image/jpeg", "size_bytes": 10, "property_id": pid})
    assert staff.status_code == 403
    foreign = client.post("/v1/uploads", headers=world["other_owner"]["h"], json={
        "purpose": "listing_photo", "content_type": "image/jpeg", "size_bytes": 10, "property_id": pid})
    assert foreign.status_code == 404


def _resident_id(client, world, girls_pg, move_in_date="2026-11-01"):
    stay = client.post("/v1/stays/move-in", headers=world["owner"]["h"], json={
        "bed_id": girls_pg["r101"]["beds"][0]["id"], "resident": resident(), "move_in_date": move_in_date}).json()
    return stay["resident_id"], stay["id"]


def test_full_aadhaar_images_are_refused(client, world, girls_pg):
    rid, _ = _resident_id(client, world, girls_pg)
    body = {"purpose": "id_document", "content_type": "image/jpeg", "size_bytes": 1000, "resident_id": rid}
    for kind in ("aadhaar", "aadhaar_full"):
        r = client.post("/v1/uploads", headers=world["owner"]["h"], json=body | {"doc_kind": kind})
        assert r.status_code == 422 and r.json()["code"] == "aadhaar_not_masked"
    missing = client.post("/v1/uploads", headers=world["owner"]["h"], json=body)
    assert missing.status_code == 422


# --- storage flows ----------------------------------------------------------------------------------
@needs_s3
def test_presigned_put_and_get_round_trip():
    key = storage.raw_upload_key()
    body = b"nivasgo presigned smoke test"
    assert httpx2.put(storage.presign_put(key, "text/plain", len(body)), content=body,
                      headers={"Content-Type": "text/plain", "Content-Length": str(len(body))}).status_code == 200
    got = httpx2.get(storage.presign_get(key))
    assert got.status_code == 200 and got.content == body
    storage.delete(key)
    assert not storage.exists(key)


@needs_s3
def test_listing_photo_pipeline_pending_then_approved_on_cdn(client, db, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    t = upload(client, h, jpeg_with_gps(), purpose="listing_photo", content_type="image/jpeg", property_id=pid)
    done = client.post(f"/v1/uploads/{t['upload_id']}/complete", headers=h, json={"label": "room"}).json()
    photo = done["photo"]
    assert done["status"] == "processed" and photo["status"] == "pending" and photo["label"] == "room"
    # Not viewable until the worker's malware scan is clean: no preview, no approval.
    assert done["scan_status"] == photo["scan_status"] == "pending" and photo["url"] is None
    early = client.post(f"/v1/admin/photos/{photo['id']}/approve", headers=world["admin"]["h"])
    assert early.status_code == 409 and early.json()["code"] == "file_scan_pending"
    assert scan_now() == {"clean": 1, "quarantined": 0, "failed": 0, "waiting": 0, "unavailable": 0}
    listed = client.get(f"/v1/properties/{pid}/photos", headers=h).json()[0]
    assert listed["scan_status"] == "clean"
    assert "nivasgo-media" not in listed["url"]  # pending: private presigned preview, not public
    raw_key = db.execute("SELECT object_key FROM uploads WHERE id = %s", (t["upload_id"],)).fetchone()[0]
    assert not storage.exists(raw_key), "the raw original (with GPS) must be deleted"
    keys = db.execute("SELECT storage_key FROM photos WHERE id = %s", (photo["id"],)).fetchone()
    assert all(KEY_PATTERN.match(k) for k in (raw_key, keys[0]))  # no personal data in keys

    queue = client.get("/v1/admin/photos", headers=world["admin"]["h"]).json()
    assert [p["id"] for p in queue["items"]] == [photo["id"]]
    assert client.post(f"/v1/admin/photos/{photo['id']}/approve", headers=h).status_code == 403  # owners can't
    approved = client.post(f"/v1/admin/photos/{photo['id']}/approve", headers=world["admin"]["h"]).json()
    assert approved["status"] == "approved"
    assert approved["url"] == f"{settings.media_public_base_url}/p/{photo['id']}.webp"
    served = httpx2.get(approved["url"].replace(settings.media_public_base_url,
                                                f"{settings.s3_endpoint_url}/{settings.s3_media_bucket}"))
    assert served.status_code == 200  # public-read media bucket, no signature
    with Image.open(BytesIO(served.content)) as im:
        assert im.format == "WEBP" and len(im.getexif()) == 0


@needs_s3
def test_rejected_photo_files_are_deleted_with_reason(client, db, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    t = upload(client, h, jpeg_with_gps(800, 600), purpose="listing_photo", content_type="image/jpeg", property_id=pid)
    photo = client.post(f"/v1/uploads/{t['upload_id']}/complete", headers=h, json={}).json()["photo"]
    key = db.execute("SELECT storage_key FROM photos WHERE id = %s", (photo["id"],)).fetchone()[0]
    r = client.post(f"/v1/admin/photos/{photo['id']}/reject", headers=world["admin"]["h"],
                    json={"reason": "Shows a resident's face"})
    assert r.json()["status"] == "rejected" and r.json()["url"] is None
    assert not storage.exists(key)
    listed = client.get(f"/v1/properties/{pid}/photos", headers=h).json()
    assert listed[0]["rejection_reason"] == "Shows a resident's face"


@needs_s3
def test_wrong_size_or_type_is_rejected_and_deleted(client, db, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    # Declared JPEG, actually a PDF: caught by magic-byte sniffing on complete.
    t = upload(client, h, PDF, purpose="listing_photo", content_type="image/jpeg", property_id=pid)
    r = client.post(f"/v1/uploads/{t['upload_id']}/complete", headers=h, json={})
    assert r.json()["code"] == "upload_type_not_allowed"
    key = db.execute("SELECT object_key, status FROM uploads WHERE id = %s", (t["upload_id"],)).fetchone()
    assert key[1] == "rejected" and not storage.exists(key[0])
    # The size is part of the signature: a different-size body is refused by storage itself.
    ticket = client.post("/v1/uploads", headers=h, json={"purpose": "listing_photo", "content_type": "image/jpeg",
                                                         "size_bytes": 100, "property_id": pid}).json()
    put = httpx2.put(ticket["url"], content=b"x" * 5000, headers=ticket["headers"] | {"Content-Length": "5000"})
    assert put.status_code >= 400
    # Completing before uploading anything:
    assert client.post(f"/v1/uploads/{ticket['upload_id']}/complete", headers=h, json={}).json()["code"] == \
        "upload_incomplete"


@needs_s3
def test_private_files_are_access_checked_audited_and_short_lived(client, db, world, girls_pg):
    rid, _ = _resident_id(client, world, girls_pg)
    h = world["owner"]["h"]
    t = upload(client, h, PDF, purpose="id_document", content_type="application/pdf", resident_id=rid,
               doc_kind="aadhaar_masked")
    assert client.post(f"/v1/uploads/{t['upload_id']}/complete", headers=h, json={}).json()["status"] == "uploaded"
    assert scan_now()["clean"] == 1

    access = client.get(f"/v1/files/{t['upload_id']}", headers=world["warden"]["h"]).json()
    expires = int(parse_qs(urlparse(access["url"]).query)["X-Amz-Expires"][0])
    assert expires <= 300
    assert httpx2.get(access["url"]).content == PDF
    audit = db.execute("SELECT actor_id, detail FROM audit_log WHERE action = 'file.read'").fetchall()
    assert len(audit) == 1 and audit[0][0] == world["warden"]["id"] and audit[0][1]["purpose"] == "id_document"

    for who in ("staff", "other_owner"):
        assert client.get(f"/v1/files/{t['upload_id']}", headers=world[who]["h"]).status_code == 404
    # Platform reviewers verify compliance documents, but never read ID documents.
    assert client.get(f"/v1/files/{t['upload_id']}", headers=world["admin"]["h"]).status_code == 404


@needs_s3
def test_compliance_document_and_cctv_reference_uploads(client, db, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    t = upload(client, h, PDF, purpose="compliance_doc", content_type="application/pdf", property_id=pid)
    client.post(f"/v1/uploads/{t['upload_id']}/complete", headers=h, json={})
    doc = client.post(f"/v1/properties/{pid}/compliance-documents", headers=h, json={
        "doc_type": "fire_noc", "doc_number": "F-9", "issued_on": "2026-01-01", "upload_id": t["upload_id"]})
    assert doc.status_code == 201 and doc.json()["upload_id"] == t["upload_id"]
    again = client.post(f"/v1/properties/{pid}/compliance-documents", headers=h, json={
        "doc_type": "fssai", "doc_number": "X", "issued_on": "2026-01-01", "upload_id": t["upload_id"]})
    assert again.status_code == 409  # one upload, one document
    # Platform admin (verifying documents) can read it once scanned; the read is logged.
    scan_now()
    assert client.get(f"/v1/files/{t['upload_id']}", headers=world["admin"]["h"]).status_code == 200

    cctv = upload(client, world["warden"]["h"], jpeg_with_gps(1000, 700), purpose="cctv_photo",
                  content_type="image/jpeg", property_id=pid)
    done = client.post(f"/v1/uploads/{cctv['upload_id']}/complete", headers=world["warden"]["h"], json={}).json()
    assert done["status"] == "processed" and done["photo"] is None  # private, metadata stripped
    wrong = client.post(f"/v1/properties/{pid}/cctv-checks", headers=world["warden"]["h"], json={
        "cameras_total": 4, "cameras_working": 4, "upload_id": t["upload_id"]})
    assert wrong.json()["code"] == "upload_purpose_mismatch"
    ok = client.post(f"/v1/properties/{pid}/cctv-checks", headers=world["warden"]["h"], json={
        "cameras_total": 4, "cameras_working": 4, "upload_id": cctv["upload_id"]})
    assert ok.status_code == 201


# --- demo guard -------------------------------------------------------------------------------------
def _demo_listing(db, world, girls_pg, client):
    pid = girls_pg["property"]["id"]
    client.post(f"/v1/properties/{pid}/vacancy/confirm", headers=world["owner"]["h"])
    db.execute("""INSERT INTO photos (property_id, storage_key, media_key, label, status, width, height, is_demo,
                                      uploaded_by)
                  VALUES (%s, 'photos/x.webp', 'p/x.webp', 'room', 'approved', 10, 10, true, %s)""",
               (pid, world["owner"]["id"]))


def test_demo_photos_are_not_served_when_app_env_is_production(client, db, world, girls_pg, monkeypatch):
    _demo_listing(db, world, girls_pg, client)
    listing = client.get("/v1/public/listings", params={"city": "Hyderabad"}).json()["items"][0]
    assert listing["cover_photo"]["url"].endswith("/p/x.webp")  # fine outside production
    monkeypatch.setattr(settings, "app_env", "production")
    listing = client.get("/v1/public/listings", params={"city": "Hyderabad"}).json()["items"][0]
    assert listing["cover_photo"] is None


def test_database_refuses_demo_photos_in_production(db, world, girls_pg):
    insert = """INSERT INTO photos (property_id, label, width, height, is_demo, uploaded_by)
                VALUES (%s, 'room', 10, 10, true, %s)"""
    args = (girls_pg["property"]["id"], world["owner"]["id"])
    db.execute(insert, args)  # fine outside production
    db.execute("SELECT set_config('nivasgo.environment', 'production', false)")
    try:
        with pytest.raises(psycopg.errors.CheckViolation):
            db.execute(insert, args)
    finally:
        db.execute("SELECT set_config('nivasgo.environment', '', false)")


def test_photos_are_public_only_when_approved(db, world, girls_pg):
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("""INSERT INTO photos (property_id, media_key, label, status, width, height, uploaded_by)
                      VALUES (%s, 'p/y.webp', 'room', 'pending', 10, 10, %s)""",
                   (girls_pg["property"]["id"], world["owner"]["id"]))


# --- retention ----------------------------------------------------------------------------------------
def test_retention_deletes_id_images_and_later_anonymises_register_data(client, db, world, girls_pg, monkeypatch):
    rid, stay_id = _resident_id(client, world, girls_pg, move_in_date="2025-01-01")
    uid = db.execute(
        """INSERT INTO uploads (purpose, status, uploaded_by, operator_id, resident_id, doc_kind, content_type,
                                size_bytes, object_key, completed_at)
           VALUES ('id_document', 'uploaded', %s, %s, %s, 'passport', 'application/pdf', 10,
                   'raw/' || gen_random_uuid(), now()) RETURNING id""",
        (world["owner"]["id"], world["operator_id"], rid)).fetchone()[0]
    monkeypatch.setattr(retention, "_delete_object", lambda key: None)
    with psycopg.connect(settings.database_url, row_factory=psycopg.rows.dict_row) as conn:
        assert retention.run(conn)["id_documents_deleted"] == 0  # still living there
    db.execute("UPDATE stays SET move_out_date = %s, closed_at = now() WHERE id = %s",
               (date.today() - timedelta(days=100), stay_id))
    with psycopg.connect(settings.database_url, row_factory=psycopg.rows.dict_row) as conn:
        counts = retention.run(conn)
    assert counts["id_documents_deleted"] == 1 and counts["residents_anonymized"] == 0  # separate settings
    assert db.execute("SELECT status FROM uploads WHERE id = %s", (uid,)).fetchone()[0] == "deleted"

    monkeypatch.setattr(settings, "resident_register_retention_days", 90)
    with psycopg.connect(settings.database_url, row_factory=psycopg.rows.dict_row) as conn:
        assert retention.run(conn)["residents_anonymized"] == 1
    r = db.execute("SELECT full_name, phone, anonymized_at FROM residents WHERE id = %s", (rid,)).fetchone()
    assert r[0] == "[deleted]" and r[1].startswith("deleted:") and r[2]
    actions = [a[0] for a in db.execute("SELECT action FROM audit_log WHERE actor_id IS NULL"
                                        " AND action NOT LIKE 'plan_limit.%%' ORDER BY id")]  # test_plan_limits
    assert actions == ["file.deleted", "resident.anonymized"]
    assert client.get(f"/v1/stays/{stay_id}/statement", headers=world["owner"]["h"]).status_code == 200  # ledger intact


def test_new_user_for_review_photo_must_be_tenant(client, db, girls_pg):
    tenant = make_user(db, "+919000912233", "T", [("tenant", None)])
    r = client.post("/v1/uploads", headers=tenant["h"], json={
        "purpose": "listing_photo", "content_type": "image/jpeg", "size_bytes": 10,
        "property_id": girls_pg["property"]["id"]})
    assert r.status_code == 403


@needs_s3
def test_every_photo_gets_thumb_card_and_full_widths_and_all_reach_the_cdn_when_approved(
        client, db, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    t = upload(client, h, jpeg_with_gps(3000, 2000), purpose="listing_photo", content_type="image/jpeg",
               property_id=pid)
    photo = client.post(f"/v1/uploads/{t['upload_id']}/complete", headers=h, json={}).json()["photo"]
    key = db.execute("SELECT storage_key FROM photos WHERE id = %s", (photo["id"],)).fetchone()[0]
    assert storage.exists(variant_key(key, "thumb")) and storage.exists(variant_key(key, "card"))
    assert scan_now() == {"clean": 1, "quarantined": 0, "failed": 0, "waiting": 0, "unavailable": 0}
    approved = client.post(f"/v1/admin/photos/{photo['id']}/approve", headers=world["admin"]["h"]).json()
    widths = {}
    for name in (None, "card", "thumb"):
        media_key = f"p/{photo['id']}.webp" if name is None else f"p/{photo['id']}-{name}.webp"
        body = storage.internal().get_object(Bucket=storage.media_bucket(), Key=media_key)["Body"].read()
        with Image.open(BytesIO(body)) as im:
            assert im.format == "WEBP" and len(im.getexif()) == 0
            widths[name or "full"] = im.width
    assert widths == {"full": 1600, "card": 720, "thumb": 320}
    assert approved["url"].endswith(f"/p/{photo['id']}.webp")
    r = client.post(f"/v1/admin/photos/{photo['id']}/reject", headers=world["admin"]["h"],
                    json={"reason": "Shows a resident's face"})
    assert r.status_code == 200, r.text
    assert not storage.exists(f"p/{photo['id']}-thumb.webp", bucket=storage.media_bucket())
    assert not storage.exists(variant_key(key, "card"))


@needs_s3
def test_approved_photos_offer_thumb_and_card_urls_and_old_ones_fall_back_to_full(client, db, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    t = upload(client, h, jpeg_with_gps(3000, 2000), purpose="listing_photo", content_type="image/jpeg",
               property_id=pid)
    photo = client.post(f"/v1/uploads/{t['upload_id']}/complete", headers=h, json={}).json()["photo"]
    assert photo["thumb_url"] is None and photo["card_url"] is None  # pending: nothing public
    assert scan_now() == {"clean": 1, "quarantined": 0, "failed": 0, "waiting": 0, "unavailable": 0}
    approved = client.post(f"/v1/admin/photos/{photo['id']}/approve", headers=world["admin"]["h"]).json()
    base = approved["url"].rsplit("/p/", 1)[0]
    assert approved["thumb_url"] == f"{base}/p/{photo['id']}-thumb.webp"
    assert approved["card_url"] == f"{base}/p/{photo['id']}-card.webp"
    slug = db.execute("SELECT slug FROM properties WHERE id = %s", (pid,)).fetchone()[0]

    def public_photos():
        detail = client.get(f"/v1/public/listings/{slug}").json()
        mine = [p for p in detail["photos"] if p["url"] == approved["url"]]
        assert len(mine) == 1
        return mine[0]

    assert public_photos()["thumb_url"] == approved["thumb_url"]
    assert public_photos()["card_url"] == approved["card_url"]
    mine = client.get(f"/v1/properties/{pid}/photos", headers=h).json()
    assert [p["thumb_url"] for p in mine if p["id"] == photo["id"]] == [approved["thumb_url"]]
    # A photo approved before the resized copies existed has no flag: clients get null and use the full photo.
    db.execute("UPDATE photos SET has_variants = false WHERE id = %s", (photo["id"],))
    assert public_photos()["thumb_url"] is None and public_photos()["card_url"] is None
    assert public_photos()["url"] == approved["url"]
    # Public photo objects carry only urls, label and size: no ids, no owner or uploader.
    assert set(public_photos()) == {"url", "thumb_url", "card_url", "label", "width", "height"}


def test_variants_never_enlarge_a_small_photo():
    small = process_image(jpeg_with_gps(200, 100))
    assert {n: v.width for n, v in make_variants(small).items()} == {"thumb": 200, "card": 200}


# --- 20 listing photos per property (Srini, 2026-12-11; migration 065_listing_photo_limit) ---------------
def _add_listing_photos(db, property_id, owner_id, n):
    for _ in range(n):
        db.execute("""INSERT INTO photos (property_id, label, status, width, height, uploaded_by)
                      VALUES (%s, 'room', 'approved', 10, 10, %s)""", (property_id, owner_id))


def test_database_refuses_the_21st_listing_photo(db, world, girls_pg):
    pid, owner = girls_pg["property"]["id"], world["owner"]["id"]
    _add_listing_photos(db, pid, owner, 19)
    db.execute("UPDATE photos SET status = 'rejected', rejection_reason = 'Blurry' WHERE id = "
               "(SELECT id FROM photos WHERE property_id = %s LIMIT 1)", (pid,))
    _add_listing_photos(db, pid, owner, 1)  # the 20th; a rejected photo still counts
    with pytest.raises(psycopg.errors.CheckViolation) as e:
        _add_listing_photos(db, pid, owner, 1)
    assert e.value.diag.constraint_name == "listing_photo_limit"
    # Changing a photo already there is fine; moving one in from another property is a new photo for this one.
    db.execute("UPDATE photos SET label = 'bathroom', sort_order = 3 WHERE property_id = %s", (pid,))
    other = db.execute(
        """INSERT INTO properties (operator_id, name, gender_policy, address, locality, city)
           SELECT operator_id, 'Second PG', gender_policy, 'Plot 3', locality, city FROM properties WHERE id = %s
           RETURNING id""", (pid,)).fetchone()[0]
    _add_listing_photos(db, other, owner, 1)
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("UPDATE photos SET property_id = %s WHERE property_id = %s", (pid, other))
    # Removing one makes room again.
    db.execute("DELETE FROM photos WHERE id = (SELECT id FROM photos WHERE property_id = %s LIMIT 1)", (pid,))
    _add_listing_photos(db, pid, owner, 1)


@needs_s3
def test_api_says_why_a_21st_listing_photo_is_refused(client, db, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    _add_listing_photos(db, pid, world["owner"]["id"], 19)
    t = upload(client, h, jpeg_with_gps(), purpose="listing_photo", content_type="image/jpeg", property_id=pid)
    _add_listing_photos(db, pid, world["owner"]["id"], 1)  # another device took the 20th place meanwhile
    r = client.post(f"/v1/uploads/{t['upload_id']}/complete", headers=h, json={"label": "room"})
    assert r.status_code == 409 and r.json()["code"] == "photo_limit_reached", r.text
    assert db.execute("SELECT status::text FROM uploads WHERE id = %s", (t["upload_id"],)).fetchone()[0] == "rejected"
    assert db.execute("SELECT count(*) FROM photos WHERE property_id = %s", (pid,)).fetchone()[0] == 20
    r = client.post("/v1/uploads", headers=h, json={"purpose": "listing_photo", "content_type": "image/jpeg",
                                                    "size_bytes": 1000, "property_id": pid})
    assert r.status_code == 409 and r.json()["code"] == "photo_limit_reached", r.text


@needs_s3
def test_a_property_already_over_20_photos_can_still_reorder_edit_approve_and_delete(client, db, world, girls_pg):
    """Properties that had more than 20 photos before migration 065 (Ashoka had 30 locally) keep working: the limit
    stops only new photos. Pending and rejected photos count toward the 20, like approved ones."""
    h, pid, owner = world["owner"]["h"], girls_pg["property"]["id"], world["owner"]["id"]
    t = upload(client, h, jpeg_with_gps(), purpose="listing_photo", content_type="image/jpeg", property_id=pid)
    r = client.post(f"/v1/uploads/{t['upload_id']}/complete", headers=h, json={"label": "room"})
    assert r.status_code in (200, 201), r.text
    pending = r.json()["photo"]["id"]
    db.execute("ALTER TABLE photos DISABLE TRIGGER listing_photo_limit")  # data from before the limit existed
    try:
        _add_listing_photos(db, pid, owner, 29)
    finally:
        db.execute("ALTER TABLE photos ENABLE TRIGGER listing_photo_limit")
    db.execute("UPDATE photos SET status = 'rejected', rejection_reason = 'Blurry' WHERE id = "
               "(SELECT id FROM photos WHERE property_id = %s AND id <> %s LIMIT 1)", (pid, pending))
    count = "SELECT count(*) FROM photos WHERE property_id = %s AND purpose = 'listing_photo'"
    assert db.execute(count, (pid,)).fetchone()[0] == 30

    # Reorder (make it the cover) and relabel.
    r = client.patch(f"/v1/photos/{pending}", headers=h, json={"sort_order": 0, "label": "building"})
    assert r.status_code == 200 and r.json()["sort_order"] == 0 and r.json()["label"] == "building", r.text
    # Approve the photo waiting for review (once the malware scan is clean).
    assert scan_now()["clean"] == 1
    r = client.post(f"/v1/admin/photos/{pending}/approve", headers=world["admin"]["h"])
    assert r.status_code == 200 and r.json()["status"] == "approved", r.text
    # Delete one.
    other = db.execute("SELECT id FROM photos WHERE property_id = %s AND id <> %s LIMIT 1",
                       (pid, pending)).fetchone()[0]
    assert client.delete(f"/v1/photos/{other}", headers=h).status_code == 200
    assert db.execute(count, (pid,)).fetchone()[0] == 29

    # Still over 20 (pending and rejected count too): no new photo until the owner is below 20.
    r = client.post("/v1/uploads", headers=h, json={"purpose": "listing_photo", "content_type": "image/jpeg",
                                                    "size_bytes": 1000, "property_id": pid})
    assert r.status_code == 409 and r.json()["code"] == "photo_limit_reached", r.text
    with pytest.raises(psycopg.errors.CheckViolation):
        _add_listing_photos(db, pid, owner, 1)
