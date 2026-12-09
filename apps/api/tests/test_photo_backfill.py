"""Backfill of listing photos from before the editor (app/photo_backfill.py, PLAN.md item 9): a private master, the
smart 4:3 crop and its sizes, approved photos re-published without review while staying reachable, idempotent,
resumable, audited; and the owner Today count behind "We fitted your photos". Needs MinIO (S3_ENDPOINT_URL)."""
from io import BytesIO

import psycopg
import pytest
from PIL import Image
from psycopg.rows import dict_row

from app import photo_backfill, photo_edits, storage
from app.photos import VARIANTS, variant_key
from tests.conftest import TEST_DSN
from tests.test_photo_edits import db_photo, media_get, needs_s3, noise, webp

pytestmark = needs_s3


@pytest.fixture(scope="module", autouse=True)
def buckets():
    storage.ensure_bucket()


def old_photo(db, property_id, *, status="approved", size=(1200, 1600), is_demo=False, variants=False) -> str:
    """A listing photo as stored before the editor: one private image in its own shape (portrait by default), no
    master; an approved one also public (without card/thumb when approved before #165)."""
    photo_id = str(db.execute(
        """INSERT INTO photos (property_id, label, width, height, status, is_demo, rejection_reason)
           VALUES (%s, 'room', %s, %s, %s, %s, %s) RETURNING id""",
        (property_id, size[0], size[1], status, is_demo,
         "Blurry photo" if status == "rejected" else None)).fetchone()[0])
    key = f"photos/{photo_id}.webp"
    storage.put_bytes(key, webp(noise((size[0] // 4, size[1] // 4)).resize(size)), "image/webp")
    media_key = None
    if status == "approved":
        media_key = f"p/{photo_id}.webp"
        storage.publish_to_media(key, media_key)
        if variants:
            for name in VARIANTS:
                storage.put_bytes(variant_key(key, name), webp(noise((80, 60))), "image/webp")
                storage.publish_to_media(variant_key(key, name), variant_key(media_key, name))
    db.execute("UPDATE photos SET storage_key = %s, media_key = %s, has_variants = %s WHERE id = %s",
               (key if status != "rejected" else None, media_key, variants, photo_id))
    return photo_id


def run(**kw) -> dict:
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as conn:
        return photo_backfill.run(conn, **kw)


def size_of(key, bucket=None) -> tuple[int, int]:
    data = storage.internal().get_object(Bucket=bucket or storage.private_bucket(), Key=key)["Body"].read()
    with Image.open(BytesIO(data)) as im:
        return im.size


def audits(db, photo_id) -> list[dict]:
    return [r[0] for r in db.execute("SELECT detail FROM audit_log WHERE action = 'photo.backfill' AND entity_id = %s "
                                     "AND actor_id IS NULL", (photo_id,)).fetchall()]


def test_approved_photo_gets_master_43_sizes_and_stays_public_throughout(client, db, world, girls_pg, monkeypatch):
    pid = girls_pg["property"]["id"]
    photo_id = old_photo(db, pid, variants=False)  # approved before #165: no card/thumb
    before = db_photo(db, photo_id)
    old_url = storage.media_url(before["media_key"])
    assert media_get(old_url).status_code == 200

    seen = []
    real_delete = photo_edits.delete_files

    def check_then_delete(files):  # the moment the old files go: the switched row is committed and its files live
        with psycopg.connect(TEST_DSN, row_factory=dict_row) as other:
            row = other.execute("SELECT media_key, has_variants FROM photos WHERE id = %s", (photo_id,)).fetchone()
        seen.append(row["media_key"])
        assert row["media_key"] != before["media_key"] and row["has_variants"]
        for key in [row["media_key"], *(variant_key(row["media_key"], v) for v in VARIANTS)]:
            assert media_get(storage.media_url(key)).status_code == 200
        return real_delete(files)

    monkeypatch.setattr(photo_edits, "delete_files", check_then_delete)
    assert run() == {"published": 1}
    assert seen, "old files deleted only after the switch"

    row = db_photo(db, photo_id)
    assert row["master_key"] == f"masters/{photo_id}.webp"
    assert (row["master_width"], row["master_height"]) == (1200, 1600)
    assert not storage.exists(row["master_key"], bucket=storage.media_bucket())  # the master is never public
    assert row["crop_checked"] is False and row["crop_h"] is not None and row["quality_codes"] == []
    assert row["has_variants"] is True and row["status"] == "approved" and row["reviewed_by"] is None  # no new review
    assert (row["width"], row["height"]) == (1200, 900)
    assert size_of(row["media_key"], storage.media_bucket()) == (1200, 900)               # 4:3
    assert size_of(variant_key(row["media_key"], "card"), storage.media_bucket()) == (720, 540)
    assert size_of(variant_key(row["media_key"], "thumb"), storage.media_bucket()) == (320, 240)
    assert media_get(old_url).status_code in (403, 404)                                   # old public copy gone
    assert not storage.exists(before["storage_key"])
    owner_view = client.get(f"/v1/properties/{pid}/photos", headers=world["owner"]["h"]).json()[0]
    assert owner_view["thumb_url"] and owner_view["edit"]["has_master"] and not owner_view["edit"]["crop_checked"]
    assert audits(db, photo_id) == [{"republished": True, "quality": []}]


def test_pending_photo_stays_private_and_rejected_is_skipped(db, world, girls_pg):
    pid = girls_pg["property"]["id"]
    pending = old_photo(db, pid, status="pending", size=(1600, 900))
    rejected = old_photo(db, pid, status="rejected")
    assert run() == {"done": 1}
    row = db_photo(db, pending)
    assert row["status"] == "pending" and row["media_key"] is None and row["master_key"]
    assert (row["width"], row["height"]) == (1200, 900) and storage.exists(variant_key(row["storage_key"], "thumb"))
    assert not storage.exists(row["storage_key"], bucket=storage.media_bucket())
    gone = db_photo(db, rejected)
    assert gone["master_key"] is None and gone["status"] == "rejected" and audits(db, rejected) == []
    assert len(audits(db, pending)) == 1 and audits(db, pending)[0]["republished"] is False


def test_second_run_changes_nothing(db, world, girls_pg):
    pid = girls_pg["property"]["id"]
    ids = [old_photo(db, pid), old_photo(db, pid, status="pending"), old_photo(db, pid, is_demo=True)]
    assert run() == {"published": 2, "done": 1}
    snapshot = [db_photo(db, i) for i in ids]
    assert run() == {}
    assert [db_photo(db, i) for i in ids] == snapshot
    assert all(len(audits(db, i)) == 1 for i in ids)
    assert db_photo(db, ids[2])["is_demo"] and db_photo(db, ids[2])["master_key"]  # demo photos: same pipeline


def test_resumes_after_a_stop_mid_batch(db, world, girls_pg):
    pid = girls_pg["property"]["id"]
    ids = [old_photo(db, pid) for _ in range(3)]
    tried = []
    first = run(batch=50, stop=lambda: (tried.append(1), len(tried) > 1)[1])  # stops after the first photo
    assert first == {"published": 1}
    assert sum(db_photo(db, i)["master_key"] is not None for i in ids) == 1
    assert run(batch=2) == {"published": 2}
    assert all(db_photo(db, i)["master_key"] for i in ids) and all(len(audits(db, i)) == 1 for i in ids)


def test_a_failure_mid_photo_leaves_the_old_photo_live_and_the_next_run_finishes(db, world, girls_pg, monkeypatch):
    pid = girls_pg["property"]["id"]
    photo_id = old_photo(db, pid, variants=True)
    before = db_photo(db, photo_id)
    real = storage.publish_to_media
    calls = []

    def fail_second(src, dst, *a, **kw):
        calls.append(dst)
        if len(calls) == 2:
            raise RuntimeError("storage outage")
        return real(src, dst, *a, **kw)

    monkeypatch.setattr(storage, "publish_to_media", fail_second)
    assert run() == {"failed_RuntimeError": 1}
    assert db_photo(db, photo_id) == before                                   # the row did not move
    assert media_get(storage.media_url(before["media_key"])).status_code == 200
    assert not storage.exists(calls[0], bucket=storage.media_bucket())       # the half-published copy is removed
    monkeypatch.setattr(storage, "publish_to_media", real)
    assert run() == {"published": 1} and db_photo(db, photo_id)["master_key"]


def test_a_missing_source_file_is_skipped_without_a_crash(db, world, girls_pg, caplog):
    pid = girls_pg["property"]["id"]
    lost, fine = old_photo(db, pid), old_photo(db, pid)
    storage.delete(db_photo(db, lost)["storage_key"])
    skip: set = set()
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as conn:
        assert photo_backfill.run(conn, skip=skip) == {"source_missing": 1, "published": 1}
        assert photo_backfill.run(conn, skip=skip) == {}  # the worker does not retry it every pass
    assert db_photo(db, lost)["master_key"] is None and db_photo(db, fine)["master_key"]
    assert "source_missing" in caplog.text and lost not in caplog.text  # logged by code only


def test_today_counts_unchecked_crops_for_the_callers_operator_only(client, db, world, girls_pg):
    pid = girls_pg["property"]["id"]
    h, other = world["owner"]["h"], world["other_owner"]["h"]
    other_pid = client.post("/v1/properties", headers=other, json={
        "name": "Other Hostel", "gender_policy": "boys", "address": "1 Main Road", "locality": "Ameerpet",
        "city": "Hyderabad", "food_included": False}).json()["id"]
    ids = [old_photo(db, pid), old_photo(db, pid, status="pending")]
    old_photo(db, other_pid)
    today = lambda hh, p=None: client.get("/v1/owner/today", headers=hh,  # noqa: E731
                                          params={"property_id": p} if p else {})
    assert today(h, pid).json()["photos_to_check"] == 0  # no automatic crops yet
    run()
    assert today(h, pid).json()["photos_to_check"] == 2
    assert today(h).json()["photos_to_check"] == 2
    assert today(other, pid).status_code == 404                     # another operator's property
    assert today(other).json()["photos_to_check"] == 1              # only its own photo
    client.post(f"/v1/photos/{ids[0]}/crop-checked", headers=h)
    assert today(h, pid).json()["photos_to_check"] == 1
    staff = today(world["staff"]["h"], pid)
    assert staff.status_code == 403 or staff.json().get("photos_to_check") is None
