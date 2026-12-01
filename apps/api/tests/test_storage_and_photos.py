"""Storage (S3 API: MinIO locally, R2 in production) and the photo pipeline.

The presigned round-trip needs a running S3 endpoint (S3_ENDPOINT_URL). docker compose and CI
both provide MinIO; without one, those tests are skipped with a clear reason."""
from io import BytesIO

import httpx2
import psycopg
import pytest
from PIL import Image
from psycopg.rows import dict_row

from app import storage
from app.config import settings
from app.photos import InvalidImage, ingest_photo, process_image

needs_s3 = pytest.mark.skipif(not settings.s3_endpoint_url, reason="S3_ENDPOINT_URL not set (start MinIO)")

GPS_IFD = 0x8825
ORIENTATION = 0x0112


def jpeg_with_gps(width=3000, height=2000, orientation=1) -> bytes:
    im = Image.new("RGB", (width, height), (15, 92, 85))
    exif = Image.Exif()
    exif[0x010F] = "PhoneMaker"          # Make
    exif[ORIENTATION] = orientation
    gps = exif.get_ifd(GPS_IFD)
    gps[1], gps[2] = "N", (17.0, 26.0, 24.3)   # Gachibowli-ish
    gps[3], gps[4] = "E", (78.0, 20.0, 56.1)
    out = BytesIO()
    im.save(out, "JPEG", exif=exif)
    return out.getvalue()


def test_fixture_really_has_gps():
    with Image.open(BytesIO(jpeg_with_gps())) as im:
        assert im.getexif().get_ifd(GPS_IFD)


def test_process_image_strips_all_metadata_and_resizes():
    p = process_image(jpeg_with_gps())
    with Image.open(BytesIO(p.data)) as im:
        assert im.format == "JPEG"
        assert len(im.getexif()) == 0
        assert not im.getexif().get_ifd(GPS_IFD)
        assert (im.width, im.height) == (p.width, p.height) == (1600, 1067)


def test_process_image_applies_orientation_before_stripping():
    p = process_image(jpeg_with_gps(width=1200, height=800, orientation=6))  # rotated 90°
    assert (p.width, p.height) == (800, 1200)


def test_process_image_rejects_non_images():
    with pytest.raises(InvalidImage):
        process_image(b"%PDF-1.7 not an image")


@needs_s3
def test_presigned_upload_and_read_back():
    storage.ensure_bucket()
    key = storage.raw_upload_key()
    body = b"nivasgo presigned smoke test"
    put = httpx2.put(storage.presign_put(key, "text/plain"), content=body,
                     headers={"Content-Type": "text/plain"})
    assert put.status_code == 200, put.text
    got = httpx2.get(storage.presign_get(key))
    assert got.status_code == 200 and got.content == body
    storage.delete(key)
    assert not storage.exists(key)


@needs_s3
def test_ingest_photo_pipeline(client, world, db):
    storage.ensure_bucket()
    prop = client.post("/v1/properties", headers=world["owner"]["h"], json={
        "name": "Photo PG", "gender_policy": "girls", "address": "x", "locality": "Kondapur",
        "city": "Hyderabad"}).json()
    raw_key = storage.raw_upload_key()
    assert httpx2.put(storage.presign_put(raw_key, "image/jpeg"), content=jpeg_with_gps(),
                      headers={"Content-Type": "image/jpeg"}).status_code == 200

    with psycopg.connect(settings.database_url) as conn:
        conn.row_factory = dict_row
        row = ingest_photo(conn, property_id=prop["id"], raw_key=raw_key, label="room",
                           uploaded_by=world["owner"]["id"])
    assert row["status"] == "pending" and row["is_demo"] is False
    assert (row["width"], row["height"]) == (1600, 1067)
    assert not storage.exists(raw_key), "raw original must be deleted after processing"
    with Image.open(BytesIO(storage.get_bytes(row["storage_key"]))) as im:
        assert len(im.getexif()) == 0
    storage.delete(row["storage_key"])


def test_demo_photos_blocked_in_production(client, world, db):
    prop = client.post("/v1/properties", headers=world["owner"]["h"], json={
        "name": "Demo PG", "gender_policy": "boys", "address": "x", "locality": "Ameerpet",
        "city": "Hyderabad"}).json()
    insert = """INSERT INTO property_photos (property_id, storage_key, label, width, height, is_demo, uploaded_by)
                VALUES (%s, %s, 'room', 10, 10, true, %s)"""
    db.execute(insert, (prop["id"], "k1", world["owner"]["id"]))  # fine outside production
    db.execute("SELECT set_config('nivasgo.environment', 'production', false)")
    try:
        with pytest.raises(psycopg.errors.CheckViolation):
            db.execute(insert, (prop["id"], "k2", world["owner"]["id"]))
    finally:
        db.execute("SELECT set_config('nivasgo.environment', '', false)")


def test_rejected_photo_needs_a_reason(client, world, db):
    prop = client.post("/v1/properties", headers=world["owner"]["h"], json={
        "name": "Reason PG", "gender_policy": "boys", "address": "x", "locality": "Ameerpet",
        "city": "Hyderabad"}).json()
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("""INSERT INTO property_photos (property_id, storage_key, label, width, height, status, uploaded_by)
                      VALUES (%s, 'k3', 'room', 10, 10, 'rejected', %s)""", (prop["id"], world["owner"]["id"]))
