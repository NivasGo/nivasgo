"""Owner photo edits (docs/design/proposals/2026-12-09-photo-editor/PLAN.md): the 4:3 render, smart crop, quality
codes, the edits API (scoping, audit, re-edit -> review with the old copy still public), the private master and its
deletion with the photo and on data erasure. Storage tests need MinIO (S3_ENDPOINT_URL)."""
import random
from io import BytesIO

import httpx2
import psycopg
import pytest
from PIL import Image, ImageFilter, ImageStat
from psycopg.rows import dict_row

from app import photo_edits, privacy, storage
from app.config import settings
from app.photos import Crop, Edits, make_master, master_size, quality, render, smart_crop, variant_key, working_size
from tests.conftest import TEST_DSN, make_user, scan_now
from tests.test_uploads import GPS_IFD, jpeg_with_gps, upload

needs_s3 = pytest.mark.skipif(not settings.s3_endpoint_url, reason="S3_ENDPOINT_URL not set (start MinIO)")


@pytest.fixture(scope="module", autouse=True)
def buckets():
    if settings.s3_endpoint_url:
        storage.ensure_bucket()


def noise(size, seed=1) -> Image.Image:
    """Sharp, detailed content: random pixels (high edge energy and Laplacian variance)."""
    rng = random.Random(seed)
    im = Image.new("RGB", size)
    im.putdata([(rng.randrange(60, 220),) * 3 for _ in range(size[0] * size[1])])
    return im


def webp(im: Image.Image) -> bytes:
    out = BytesIO()
    im.save(out, "WEBP", quality=95)
    return out.getvalue()


def pixels(data: bytes) -> Image.Image:
    return Image.open(BytesIO(data)).convert("RGB")


def halves(size=(800, 600)) -> Image.Image:
    """Left half red, right half blue."""
    im = Image.new("RGB", size, (0, 0, 255))
    im.paste((255, 0, 0), (0, 0, size[0] // 2, size[1]))
    return im


def is_red(px) -> bool:
    return px[0] > 200 and px[2] < 70


def is_blue(px) -> bool:
    return px[2] > 200 and px[0] < 70


# --- render ---------------------------------------------------------------------------------------------
def test_render_outputs_exactly_4_by_3_in_three_sizes_for_any_shape_and_edit():
    for size in [(2400, 1800), (2400, 1600), (1600, 2400), (900, 900), (3000, 400), (500, 380)]:
        master = webp(noise((size[0] // 4, size[1] // 4)).resize(size))
        for edits in (Edits(), Edits(rotation=90), Edits(straighten=-7.5, brightness=20, auto_fix=True),
                      Edits(crop=Crop(0.1, 0.1, 0.5, 0.5))):
            out = render(master, edits)
            for copy in (out.full, out.card, out.thumb):
                assert copy.width * 3 == copy.height * 4, (size, edits, copy.width, copy.height)
                assert pixels(copy.data).size == (copy.width, copy.height)
    big = render(webp(noise((600, 450)).resize((2400, 1800))))
    assert [(c.width, c.height) for c in (big.full, big.card, big.thumb)] == [(1600, 1200), (720, 540), (320, 240)]
    small = render(webp(noise((400, 300))))
    assert small.full.width == 400 and small.thumb.width == 320  # never enlarged past the photo itself


def test_render_outputs_carry_no_metadata():
    master = make_master(jpeg_with_gps(3000, 2000, orientation=6)).data
    out = render(master, Edits(rotation=90, brightness=10))
    for copy in (out.full, out.card, out.thumb):
        with Image.open(BytesIO(copy.data)) as im:
            assert im.format == "WEBP" and len(im.getexif()) == 0
            assert not im.getexif().get_ifd(GPS_IFD) and "exif" not in im.info and "xmp" not in im.info
        assert b"EXIF" not in copy.data[:200] and b"XMP" not in copy.data


def test_rotation_turns_clockwise_and_happens_before_the_crop():
    master = webp(halves())
    top = Crop(0, 0, 1, 0.5625)  # in the ROTATED 600x800 image: the top 450 rows
    bottom = Crop(0, 0.4375, 1, 0.5625)
    cw = render(master, Edits(rotation=90, crop=top))
    assert is_red(pixels(cw.full.data).getpixel((cw.full.width // 2, cw.full.height // 2)))  # left half is now up
    assert is_blue(pixels(render(master, Edits(rotation=90, crop=bottom)).full.data).getpixel((200, 200)))
    assert is_blue(pixels(render(master, Edits(rotation=270, crop=top)).full.data).getpixel((200, 200)))
    assert is_blue(pixels(render(master, Edits(rotation=180, crop=Crop(0, 0, 0.5, 0.5))).full.data).getpixel((50, 50)))
    left = render(master, Edits(crop=Crop(0, 0, 0.5, 0.5)))
    right = render(master, Edits(crop=Crop(0.5, 0, 0.5, 0.5)))
    assert is_red(pixels(left.full.data).getpixel((50, 50))) and is_blue(pixels(right.full.data).getpixel((50, 50)))


def test_straighten_has_no_empty_corners_and_changes_the_working_size():
    assert working_size(800, 600) == (800, 600) and working_size(800, 600, 90) == (600, 800)
    w, h = working_size(800, 600, 0, 10)
    assert w < 800 and h < 600 and abs(w / h - 4 / 3) < 0.01
    flat = Image.new("RGB", (800, 600), (200, 120, 40))
    out = pixels(render(webp(flat), Edits(straighten=10)).full.data)
    for corner in ((0, 0), (out.width - 1, 0), (0, out.height - 1), (out.width - 1, out.height - 1)):
        assert max(abs(a - b) for a, b in zip(out.getpixel(corner), (200, 120, 40), strict=True)) < 40  # not black
    tilted = pixels(render(webp(halves()), Edits(straighten=10, crop=Crop(0, 0, 1, 1))).full.data)
    assert tilted.tobytes() != pixels(render(webp(halves()), Edits(crop=Crop(0, 0, 1, 1))).full.data).tobytes()


def test_brightness_and_contrast_and_auto_fix():
    grey = Image.new("RGB", (800, 600), (128, 128, 128))
    mean = lambda e: ImageStat.Stat(pixels(render(webp(grey), e).full.data).convert("L")).mean[0]  # noqa: E731
    assert mean(Edits(brightness=40)) > mean(Edits()) + 30 and mean(Edits(brightness=-40)) < mean(Edits()) - 30
    two = Image.new("RGB", (800, 600), (100, 100, 100))
    two.paste((150, 150, 150), (400, 0, 800, 600))
    spread = lambda e: (lambda g: g.getpixel((700, 300))[0] - g.getpixel((100, 300))[0])(  # noqa: E731
        pixels(render(webp(two), e).full.data))
    assert spread(Edits(contrast=40)) > spread(Edits()) + 15
    assert spread(Edits(auto_fix=True)) > spread(Edits()) + 100  # stretched to the full range


def test_edits_are_applied_in_order_crop_before_tone():
    """Auto-fix works on the cropped piece: a dull left half is stretched when it is the whole crop."""
    gradient = Image.new("RGB", (800, 600))
    gradient.putdata([(90 + (i % 800) * 20 // 400,) * 3 if (i % 800) < 400 else (((i % 800) - 400) * 255 // 400,) * 3
                      for i in range(800 * 600)])
    master = webp(gradient)
    dull = render(master, Edits(auto_fix=True, crop=Crop(0, 0, 0.5, 0.5))).full.data
    lo, hi = pixels(dull).convert("L").getextrema()
    assert hi - lo > 150
    whole = pixels(render(master, Edits(auto_fix=True, crop=Crop(0, 0, 1, 1))).full.data).convert("L")
    left = whole.crop((0, 0, whole.width // 2, whole.height)).getextrema()
    assert left[1] - left[0] < 60  # tone computed on the whole image leaves the dull half dull


# --- smart crop and quality -----------------------------------------------------------------------------
def test_smart_crop_picks_the_detailed_window_of_a_tall_photo():
    tall = Image.new("RGB", (1200, 2400), (128, 128, 128))
    tall.paste(noise((1200, 900)), (0, 1300))   # detail low in the frame
    crop = smart_crop(webp(tall))
    assert crop.x == 0 and crop.w == 1 and abs(crop.h * 2400 - 900) < 3 and crop.y > 0.45
    assert crop.y + crop.h <= 1.0001
    assert smart_crop(webp(tall)) == crop  # deterministic
    plain = smart_crop(webp(noise((300, 600)).resize((1200, 2400))))
    assert 0.2 < plain.y < 0.32  # no detail difference: the middle, a little high
    wide = Image.new("RGB", (3200, 800), (128, 128, 128))
    wide.paste(noise((1000, 800)), (2000, 0))
    wc = smart_crop(webp(wide))
    assert wc.y == 0 and wc.h == 1 and wc.x > 0.5 and abs(wc.w * 3200 - 800 * 4 / 3) < 3
    assert smart_crop(webp(Image.new("RGB", (800, 600)))) == Crop(0, 0, 1, 1)


def test_quality_codes_small_dark_and_blurry_only_warn():
    sharp_big = webp(noise((600, 450)).resize((2400, 1800), Image.Resampling.NEAREST))
    assert quality(sharp_big) == []
    assert quality(webp(noise((800, 600)))) == ["small"]            # < 1200 px wide after the crop
    dark = noise((1600, 1200)).point(lambda v: v * 0.3)
    assert "dark" in quality(webp(dark)) and "dark" not in quality(sharp_big)
    assert "dark" not in quality(webp(dark), edits=Edits(brightness=50, auto_fix=True))  # judged after the edits
    blurry = noise((1600, 1200)).filter(ImageFilter.GaussianBlur(12))
    assert "blurry" in quality(webp(blurry)) and "blurry" not in quality(sharp_big)
    narrow_crop = quality(sharp_big, Crop(0, 0, 0.4, 0.4))          # 960 px wide: small
    assert "small" in narrow_crop
    assert render(webp(dark)).quality == quality(webp(dark))        # render reports the same codes


def test_master_size_keeps_the_4_3_crop_wide_enough():
    # A 20:9 phone portrait keeps its full width: its 4:3 crop is 1836 wide, not 1080 ("small") as when the long
    # side was capped at 2400.
    assert master_size(1836, 4080) == (1836, 4080)
    assert master_size(4000, 3000) == (2400, 1800)
    assert master_size(3000, 4000) == (2400, 3200)
    assert master_size(20000, 1000) == (4800, 240)  # the long side is capped too
    assert master_size(900, 600) == (900, 600)  # never enlarged
    tall = make_master(jpeg_with_gps(1836, 4080))
    assert (tall.width, tall.height) == (1836, 4080)
    assert "small" not in quality(tall.data)


# --- API ------------------------------------------------------------------------------------------------
def upload_listing_photo(client, h, pid, data=None):
    data = data or jpeg_with_gps(3000, 4000)  # a portrait phone photo
    t = upload(client, h, data, purpose="listing_photo", content_type="image/jpeg", property_id=pid)
    return client.post(f"/v1/uploads/{t['upload_id']}/complete", headers=h, json={"label": "room"}).json()["photo"]


def approve(client, world, photo_id):
    assert scan_now()["clean"] >= 0
    r = client.post(f"/v1/admin/photos/{photo_id}/approve", headers=world["admin"]["h"])
    assert r.status_code == 200, r.text
    return r.json()


def db_photo(db, photo_id):
    with db.cursor(row_factory=dict_row) as cur:
        return cur.execute("SELECT * FROM photos WHERE id = %s", (photo_id,)).fetchone()


def media_get(url):
    internal = f"{settings.s3_endpoint_url}/{settings.s3_media_bucket}"
    return httpx2.get(url.replace(settings.media_public_base_url, internal))


@needs_s3
def test_upload_keeps_a_clean_private_master_and_renders_the_smart_crop(client, db, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    photo = upload_listing_photo(client, h, pid)
    row = db_photo(db, photo["id"])
    assert row["master_key"] == f"masters/{photo['id']}.webp"  # no personal data in the key
    with Image.open(BytesIO(storage.get_bytes(row["master_key"]))) as master:
        assert master.format == "WEBP" and master.size == (2400, 3200)  # the 4:3 crop is 2400 wide
        assert len(master.getexif()) == 0  # EXIF and GPS gone, orientation applied
    assert (row["master_width"], row["master_height"]) == (2400, 3200)
    assert (photo["width"], photo["height"]) == (1600, 1200)
    with Image.open(BytesIO(storage.get_bytes(row["storage_key"]))) as full:
        assert full.size == (1600, 1200) and len(full.getexif()) == 0
    edit = photo["edit"]
    assert edit["has_master"] and edit["crop_checked"] is False and edit["edit_version"] == 0
    assert edit["crop"]["w"] == 1 and abs(edit["crop"]["h"] - 0.5625) < 0.001  # the 4:3 window of a portrait photo
    assert set(edit["quality"]) <= {"small", "dark", "blurry"}
    own = client.get(f"/v1/properties/{pid}/photos", headers=h).json()[0]
    assert own["edit"]["has_master"] is True


@needs_s3
def test_edit_a_waiting_photo_renders_in_place_checks_the_crop_and_is_audited(client, db, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    photo = upload_listing_photo(client, h, pid, jpeg_with_gps(2400, 1800))
    before = storage.get_bytes(db_photo(db, photo["id"])["storage_key"])
    ww, wh = working_size(2400, 1800, 90, 2.5)  # the crop is a 4:3 window of the rotated, straightened photo
    crop = {"x": 0, "y": 0, "w": 0.6, "h": round(0.6 * ww / wh * 0.75, 6)}
    body = {"edits": {"crop": crop, "rotation": 90, "straighten": 2.5,
                      "brightness": 10, "contrast": -5, "auto_fix": True}}
    r = client.patch(f"/v1/photos/{photo['id']}", headers=h, json=body)
    assert r.status_code == 200, r.text
    edit = r.json()["edit"]
    assert edit["rotation"] == 90 and edit["straighten"] == 2.5 and edit["brightness"] == 10 and edit["auto_fix"]
    assert edit["edit_version"] == 1 and edit["crop_checked"] is True and edit["pending"] is False
    assert storage.get_bytes(db_photo(db, photo["id"])["storage_key"]) != before
    action = db.execute("SELECT detail FROM audit_log WHERE action = 'photo.edit' AND entity_id = %s",
                        (photo["id"],)).fetchone()
    assert action and action[0] == {"edit_version": 1, "sent_to_review": False}
    # "Looks good" on a fresh upload
    other = upload_listing_photo(client, h, pid)
    assert other["edit"]["crop_checked"] is False
    r = client.post(f"/v1/photos/{other['id']}/crop-checked", headers=h)
    assert r.status_code == 200 and r.json()["edit"]["crop_checked"] is True
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'photo.crop_checked'").fetchone()[0] == 1
    # a crop that is not 4:3 (a wide strip), and out-of-range values, are refused
    square = {"edits": {"crop": {"x": 0, "y": 0, "w": 1, "h": 0.5}}}
    bad = client.patch(f"/v1/photos/{photo['id']}", headers=h, json=square)
    assert bad.status_code == 422 and bad.json()["code"] == "photo_crop_invalid"
    for edits in ({"rotation": 45}, {"straighten": 11}, {"brightness": 60}, {"contrast": -51},
                  {"crop": {"x": 0.8, "y": 0, "w": 0.5, "h": 0.5}}):
        assert client.patch(f"/v1/photos/{photo['id']}", headers=h, json={"edits": edits}).status_code in (422,)
    master = client.get(f"/v1/photos/{photo['id']}/master", headers=h).json()
    assert master["width"] == 2400 and httpx2.get(master["url"]).status_code == 200 and master["expires_in"] == 300
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'photo.master_read'").fetchone()[0] == 1


@needs_s3
def test_another_operator_gets_404_for_every_photo_edit_route(client, db, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    photo = upload_listing_photo(client, h, pid)
    theirs = world["other_owner"]["h"]
    for call in (lambda: client.patch(f"/v1/photos/{photo['id']}", headers=theirs, json={"edits": {"rotation": 90}}),
                 lambda: client.post(f"/v1/photos/{photo['id']}/crop-checked", headers=theirs),
                 lambda: client.get(f"/v1/photos/{photo['id']}/master", headers=theirs),
                 lambda: client.delete(f"/v1/photos/{photo['id']}", headers=theirs)):
        r = call()
        assert r.status_code == 404 and r.json()["code"] == "photo_not_found"
    assert db_photo(db, photo["id"])["edit_version"] == 0 and storage.exists(f"masters/{photo['id']}.webp")
    staff = world["staff"]["h"]  # a role without properties.manage cannot edit either
    assert client.patch(f"/v1/photos/{photo['id']}", headers=staff, json={"edits": {"rotation": 90}}).status_code == 403


@needs_s3
def test_re_editing_an_approved_photo_goes_to_review_while_the_old_copy_stays_public(client, db, world, girls_pg):
    h, pid, admin = world["owner"]["h"], girls_pg["property"]["id"], world["admin"]["h"]
    photo = upload_listing_photo(client, h, pid)
    scan_now()
    live = approve(client, world, photo["id"])
    old_url, old_bytes = live["url"], media_get(live["url"]).content
    r = client.patch(f"/v1/photos/{photo['id']}", headers=h, json={"edits": {"brightness": 30, "rotation": 180}})
    assert r.status_code == 200 and r.json()["status"] == "approved" and r.json()["edit"]["pending"] is True
    assert r.json()["edit"]["pending_url"] and "nivasgo-media" not in r.json()["edit"]["pending_url"]
    assert media_get(old_url).content == old_bytes  # the old copy is still public, unchanged
    row = db_photo(db, photo["id"])
    assert row["status"] == "approved" and row["pending_key"] and row["media_key"] == f"p/{photo['id']}.webp"
    queue = client.get("/v1/admin/photos", headers=admin).json()["items"]
    assert [p["id"] for p in queue] == [photo["id"]]  # before (url) and after (edit.pending_url)
    assert queue[0]["url"] == old_url and queue[0]["edit"]["pending_url"]
    # the moderator's read of waiting previews is audited (ids only); an owner cannot read the queue at all
    seen = db.execute("SELECT actor_id, detail FROM audit_log WHERE action = 'photo.queue_view' "
                      "ORDER BY id DESC LIMIT 1").fetchone()
    assert seen[1]["photo_ids"] == [photo["id"]] and seen[1]["reedits"] == 1
    assert client.get("/v1/admin/photos", headers=h).status_code == 403
    assert db.execute("SELECT detail FROM audit_log WHERE action = 'photo.edit' ORDER BY id DESC LIMIT 1"
                      ).fetchone()[0]["sent_to_review"] is True
    # a second save replaces the version that was waiting (one pending render at a time)
    first_pending = row["pending_key"]
    client.patch(f"/v1/photos/{photo['id']}", headers=h, json={"edits": {"brightness": -30}})
    assert not storage.exists(first_pending) and db_photo(db, photo["id"])["pending_key"] != first_pending

    # refused: the old photo stays, the owner sees the reason
    refused = client.post(f"/v1/admin/photos/{photo['id']}/reject", headers=admin, json={"reason": "Too dark to see"})
    assert refused.status_code == 200 and refused.json()["status"] == "approved"
    row = db_photo(db, photo["id"])
    assert row["pending_key"] is None and row["edit_rejection_reason"] == "Too dark to see"
    assert media_get(old_url).content == old_bytes
    own = client.get(f"/v1/properties/{pid}/photos", headers=h).json()[0]
    assert own["edit"]["rejection_reason"] == "Too dark to see" and own["edit"]["pending"] is False
    assert client.get("/v1/admin/photos", headers=admin).json()["items"] == []

    # approved: the new copy replaces the old one
    client.patch(f"/v1/photos/{photo['id']}", headers=h, json={"edits": {"brightness": 25}})
    pending_key = db_photo(db, photo["id"])["pending_key"]
    done = client.post(f"/v1/admin/photos/{photo['id']}/approve", headers=admin).json()
    assert done["url"] != old_url and done["edit"]["pending"] is False and media_get(done["url"]).status_code == 200
    assert media_get(old_url).status_code in (403, 404)
    row = db_photo(db, photo["id"])
    assert row["storage_key"] == pending_key and row["pending_key"] is None and row["has_variants"] is True
    assert (row["width"], row["height"]) == (1600, 1200)
    assert done["thumb_url"] and media_get(done["thumb_url"]).status_code == 200


@needs_s3
def test_database_refuses_bad_edit_values(db, world, girls_pg):
    pid, uid = girls_pg["property"]["id"], world["owner"]["id"]
    row = db.execute("""INSERT INTO photos (property_id, label, width, height, uploaded_by)
                        VALUES (%s, 'room', 1600, 1200, %s) RETURNING id""", (pid, uid)).fetchone()[0]
    for sql in ("rotation = 45", "straighten = 10.5", "brightness = 51", "contrast = -51", "edit_version = -1",
                "crop_x = 0.2, crop_y = 0.2, crop_w = 0.2",          # all four or none
                "crop_x = 0.5, crop_y = 0, crop_w = 0.6, crop_h = 0.5",  # runs past the edge
                "crop_x = -0.1, crop_y = 0, crop_w = 0.5, crop_h = 0.5",
                "crop_x = 0, crop_y = 0, crop_w = 0, crop_h = 0.5",
                "quality_codes = ARRAY['sharp']",
                "pending_key = 'photos/x.webp'"):                       # needs an approved photo with a master
        with pytest.raises(psycopg.errors.CheckViolation):
            db.execute(f"UPDATE photos SET {sql} WHERE id = %s", (row,))  # noqa: S608
    db.execute("""UPDATE photos SET rotation = 270, straighten = -10, brightness = 50, contrast = -50,
                         crop_x = 0, crop_y = 0.25, crop_w = 1, crop_h = 0.75 WHERE id = %s""", (row,))


@needs_s3
def test_deleting_a_photo_deletes_every_object_including_the_master(client, db, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    photo = upload_listing_photo(client, h, pid)
    scan_now()
    live = approve(client, world, photo["id"])
    client.patch(f"/v1/photos/{photo['id']}", headers=h, json={"edits": {"brightness": 20}})  # a waiting version too
    row = db_photo(db, photo["id"])
    private = [row["storage_key"], row["master_key"], row["pending_key"]]
    private += [variant_key(k, v) for k in (row["storage_key"], row["pending_key"]) for v in ("thumb", "card")]
    public = [row["media_key"], f"p/{photo['id']}-thumb.webp", f"p/{photo['id']}-card.webp"]
    media = storage.media_bucket()
    assert all(storage.exists(k) for k in private) and all(storage.exists(k, bucket=media) for k in public)
    assert client.delete(f"/v1/photos/{photo['id']}", headers=h).status_code == 200
    assert not any(storage.exists(k) for k in private)
    assert not any(storage.exists(k, bucket=media) for k in public)
    assert media_get(live["url"]).status_code in (403, 404)


@needs_s3
def test_rejecting_a_photo_deletes_its_master(client, db, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    photo = upload_listing_photo(client, h, pid)
    key = db_photo(db, photo["id"])["master_key"]
    assert storage.exists(key)
    r = client.post(f"/v1/admin/photos/{photo['id']}/reject", headers=world["admin"]["h"],
                    json={"reason": "Not a room"})
    assert r.status_code == 200 and not storage.exists(key)
    row = db_photo(db, photo["id"])
    assert row["master_key"] is None and row["storage_key"] is None


def seed_master(db, property_id, uploader_id) -> tuple[str, str]:
    """A listing photo with a master object in MinIO, uploaded by `uploader_id`. Returns (photo id, master key)."""
    photo_id = db.execute(
        """INSERT INTO photos (property_id, label, width, height, uploaded_by) VALUES (%s, 'room', 1600, 1200, %s)
           RETURNING id""", (property_id, uploader_id)).fetchone()[0]
    key = f"masters/{photo_id}.webp"
    storage.put_bytes(key, webp(noise((40, 30))), "image/webp")
    db.execute("UPDATE photos SET master_key = %s, master_width = 40, master_height = 30 WHERE id = %s",
               (key, photo_id))
    return str(photo_id), key


def erase(db, user_id, admin_id) -> dict:
    """As the admin route does: erase, commit, then delete the collected files."""
    files: list = []
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as conn:
        counts = privacy.erase_user(conn, user_id, admin_id, files=files)
        conn.commit()
    photo_edits.delete_files(files)
    return counts


@needs_s3
def test_erasing_the_sole_owner_deletes_every_master_on_their_properties(client, db, world, girls_pg):
    pid = girls_pg["property"]["id"]
    mine = upload_listing_photo(client, world["owner"]["h"], pid)
    scan_now()
    approve(client, world, mine["id"])
    client.patch(f"/v1/photos/{mine['id']}", headers=world["owner"]["h"], json={"edits": {"brightness": 15}})
    row = db_photo(db, mine["id"])
    warden_photo, warden_master = seed_master(db, pid, world["warden"]["id"])  # uploaded by the warden
    gone = [row["master_key"], row["pending_key"], warden_master]
    assert all(storage.exists(k) for k in gone)
    db.execute("UPDATE role_grants SET revoked_at = now() WHERE user_id = %s", (world["owner"]["id"],))  # the flow
    counts = erase(db, world["owner"]["id"], world["admin"]["id"])
    assert counts["photo_masters"] == 2
    assert not any(storage.exists(k) for k in gone)
    after = db_photo(db, mine["id"])
    assert after["master_key"] is None and after["pending_key"] is None and after["status"] == "approved"
    assert after["uploaded_by"] is None
    assert storage.exists(after["storage_key"])  # the approved render is the property's listing, not the master
    assert db_photo(db, warden_photo)["master_key"] is None
    assert db.execute("SELECT detail FROM audit_log WHERE action = 'user.erase'").fetchone()[0]["photo_masters"] == 2


@needs_s3
def test_erasing_a_warden_keeps_listing_masters_and_clears_only_the_uploader_link(client, db, world, girls_pg):
    pid = girls_pg["property"]["id"]
    photo_id, master = seed_master(db, pid, world["warden"]["id"])
    db.execute("UPDATE role_grants SET revoked_at = now() WHERE user_id = %s", (world["warden"]["id"],))
    counts = erase(db, world["warden"]["id"], world["admin"]["id"])
    assert counts["photo_masters"] == 0
    row = db_photo(db, photo_id)
    assert storage.exists(master) and row["master_key"] == master  # the owner can still re-crop it
    assert row["uploaded_by"] is None                                # the personal link is gone


@needs_s3
def test_erasing_an_owner_keeps_masters_while_a_co_owner_is_active(client, db, world, girls_pg):
    pid = girls_pg["property"]["id"]
    make_user(db, "+919000200077", "Co-owner", [("owner", world["operator_id"])])
    _, warden_master = seed_master(db, pid, world["warden"]["id"])
    own_photo, own_master = seed_master(db, pid, world["owner"]["id"])
    db.execute("UPDATE role_grants SET revoked_at = now() WHERE user_id = %s", (world["owner"]["id"],))
    counts = erase(db, world["owner"]["id"], world["admin"]["id"])
    assert counts["photo_masters"] == 0                 # the co-owner still runs this operator's listings
    assert storage.exists(warden_master) and storage.exists(own_master)
    assert db_photo(db, own_photo)["uploaded_by"] is None


@needs_s3
def test_erasing_an_owner_leaves_other_operators_masters_alone(client, db, world, girls_pg):
    other_pg = client.post("/v1/properties", headers=world["other_owner"]["h"], json={
        "name": "Other Hostel", "gender_policy": "boys", "address": "Plot 1, Madhapur", "locality": "Madhapur",
        "city": "Hyderabad", "food_included": False}).json()
    _, theirs = seed_master(db, other_pg["id"], world["other_owner"]["id"])
    _, their_warden = seed_master(db, other_pg["id"], world["warden"]["id"])  # same uploader id, other operator
    _, mine = seed_master(db, girls_pg["property"]["id"], world["staff"]["id"])
    db.execute("UPDATE role_grants SET revoked_at = now() WHERE user_id = %s", (world["owner"]["id"],))
    counts = erase(db, world["owner"]["id"], world["admin"]["id"])
    assert counts["photo_masters"] == 1 and not storage.exists(mine)
    assert storage.exists(theirs) and storage.exists(their_warden)


@needs_s3
def test_erasure_deletes_files_only_after_it_commits(client, db, world, girls_pg):
    photo_id, master = seed_master(db, girls_pg["property"]["id"], world["warden"]["id"])
    db.execute("UPDATE role_grants SET revoked_at = now() WHERE user_id = %s", (world["owner"]["id"],))
    files: list = []
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as conn:
        privacy.erase_user(conn, world["owner"]["id"], world["admin"]["id"], files=files)
        assert (master, None) in files and storage.exists(master)  # collected, not yet deleted
        conn.rollback()                                             # e.g. a later step fails
    assert storage.exists(master) and db_photo(db, photo_id)["master_key"] == master  # nothing half-done


@needs_s3
def test_admin_erasure_route_deletes_masters_after_commit(client, db, world, girls_pg):
    _, master = seed_master(db, girls_pg["property"]["id"], world["warden"]["id"])
    db.execute("UPDATE role_grants SET revoked_at = now() WHERE user_id = %s", (world["owner"]["id"],))
    req = db.execute("INSERT INTO data_requests (user_id, kind) VALUES (%s, 'erasure') RETURNING id",
                     (world["owner"]["id"],)).fetchone()[0]
    r = client.post(f"/v1/admin/data-requests/{req}/close", headers=world["admin"]["h"], json={"action": "erase"})
    assert r.status_code == 200, r.text
    assert not storage.exists(master)


@needs_s3
def test_a_missing_master_file_means_not_editable_never_a_500(client, db, world, girls_pg):
    h = world["owner"]["h"]
    photo = upload_listing_photo(client, h, girls_pg["property"]["id"])
    storage.delete(db_photo(db, photo["id"])["master_key"])  # the file is gone; the column still names it
    assert client.get(f"/v1/photos/{photo['id']}/master", headers=h).json()["code"] == "photo_not_editable"
    r = client.patch(f"/v1/photos/{photo['id']}", headers=h, json={"edits": {"brightness": 10}})
    assert r.status_code == 409 and r.json()["code"] == "photo_not_editable"
    r = client.patch(f"/v1/photos/{photo['id']}", headers=h, json={"label": "room"})
    assert r.status_code == 200 and r.json()["edit"]["has_master"] is False


@needs_s3
def test_review_photos_keep_their_own_shape_and_have_no_master(client, db, world, girls_pg):
    tenant = make_user(db, "+919000300055", "Priya", [("tenant", None)])
    pid = girls_pg["property"]["id"]
    t = upload(client, tenant["h"], jpeg_with_gps(1600, 1200), purpose="review_photo", content_type="image/jpeg",
               property_id=pid)
    photo = client.post(f"/v1/uploads/{t['upload_id']}/complete", headers=tenant["h"], json={}).json()["photo"]
    assert photo["edit"] is None  # review photos have no master and keep their own shape
    assert db_photo(db, photo["id"])["master_key"] is None
