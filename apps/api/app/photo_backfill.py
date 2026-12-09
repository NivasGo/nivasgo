"""Backfill of listing photos from before the editor (docs/design/proposals/2026-12-09-photo-editor/PLAN.md item 9).

A listing photo with no master (approved or waiting for review; rejected ones are skipped) gets one from its current
full private image (`masters/<photo id>.webp`, docs bucket, never public), the smart 4:3 crop rendered at full, card
and thumb (app/photos.py: metadata stripped), `crop_checked = false` and its quality codes. Owners then see
"Check crops". Approved photos are re-published WITHOUT a new review (Srini, 2026-12-09: an automatic crop, no
content change); photos approved before the resized copies (#165, `has_variants = false`) get them here too.

Order, as in `photo_edits.approve_pending`: the new renders go to NEW keys (and, for an approved photo, to new public
keys), the row switches in a committed transaction, and only then are the old files deleted. A tenant never sees a
broken image, and a stop at any point leaves the row on a complete set of files: the photo still has no master, so the
next run simply does it again from the untouched old image.

Batches walk the photo id with a cursor (never OFFSET). Done photos drop out of the query, so a second run changes
nothing and a stopped run resumes where it was. A photo that fails (its file is missing, it does not decode) is
logged by code and skipped; it is tried again on the next run. Demo photos go through the same pipeline.
"""
import logging
from collections.abc import Callable
from uuid import UUID, uuid4

import psycopg

from app import photo_edits, storage
from app.auth import audit
from app.photos import VARIANTS, InvalidImage, make_master, render, variant_key

log = logging.getLogger("app.photo_backfill")
BATCH = 50
WORKER_BATCH = 5  # per worker pass (a minute apart), so a pass never delays OTPs by more than a few seconds

CANDIDATES = """purpose = 'listing_photo' AND master_key IS NULL AND storage_key IS NOT NULL
                AND status IN ('pending', 'approved')"""


def remaining(conn: psycopg.Connection) -> int:
    return conn.execute(f"SELECT count(*) AS n FROM photos WHERE {CANDIDATES}").fetchone()["n"]  # noqa: S608


def _keys(key: str) -> list[str]:
    return [key, *(variant_key(key, v) for v in VARIANTS)]


def backfill_photo(conn: psycopg.Connection, photo_id: UUID) -> str:
    """One photo in its own transaction. Returns 'done', 'published' (an approved photo, re-published), 'gone' (done
    by someone else, deleted or rejected meanwhile) or a skip code."""
    new_private: list[str] = []
    new_media: list[str] = []
    try:
        photo = conn.execute(f"SELECT * FROM photos WHERE id = %s AND {CANDIDATES} FOR UPDATE SKIP LOCKED",  # noqa: S608
                             (photo_id,)).fetchone()
        if not photo:
            conn.rollback()
            return "gone"
        if not storage.exists(photo["storage_key"]):
            conn.rollback()
            return "source_missing"
        master = make_master(storage.get_bytes(photo["storage_key"]))  # re-cleaned: metadata stripped, WebP
        rendered = render(master.data)
        approved = photo["status"] == "approved"

        master_key = photo_edits.master_key_for(photo["id"])
        storage.put_bytes(master_key, master.data, master.content_type)
        key = f"photos/{uuid4()}.webp"
        new_private = _keys(key)
        photo_edits.put_renders(key, rendered)
        media_key = photo["media_key"]
        if approved:
            media_key = f"p/{uuid4()}.webp"
            new_media = _keys(media_key)
            storage.publish_to_media(key, media_key)
            for name in VARIANTS:
                storage.publish_to_media(variant_key(key, name), variant_key(media_key, name))
        conn.execute(
            """UPDATE photos SET storage_key = %(key)s, media_key = %(media_key)s,
                      has_variants = CASE WHEN %(approved)s THEN true ELSE has_variants END,
                      width = %(width)s, height = %(height)s,
                      crop_x = %(crop_x)s, crop_y = %(crop_y)s, crop_w = %(crop_w)s, crop_h = %(crop_h)s,
                      master_key = %(master_key)s, master_width = %(mw)s, master_height = %(mh)s,
                      quality_codes = %(quality)s, crop_checked = false
               WHERE id = %(id)s""",
            photo_edits.crop_columns(rendered.crop) | {
                "key": key, "media_key": media_key, "approved": approved, "width": rendered.full.width,
                "height": rendered.full.height, "master_key": master_key, "mw": master.width, "mh": master.height,
                "quality": rendered.quality, "id": photo["id"]})
        audit(conn, None, "photo.backfill", "photo", str(photo["id"]),
              {"republished": approved, "quality": rendered.quality})
        conn.commit()
    except InvalidImage:
        conn.rollback()
        _discard(new_private, new_media)
        return "not_an_image"
    except psycopg.OperationalError:
        raise  # the database is gone: the caller stops; the next run resumes
    except Exception as e:  # noqa: BLE001 - one bad photo never stops the rest
        conn.rollback()
        _discard(new_private, new_media)
        return f"failed_{type(e).__name__}"
    # The row now points at the new files: the old ones can go (a failure here only leaves an orphan, logged).
    old = [(k, None) for k in _keys(photo["storage_key"])]
    if approved and photo["media_key"]:
        old += [(k, storage.media_bucket()) for k in _keys(photo["media_key"])]
    photo_edits.delete_files(old)
    return "published" if approved else "done"


def _discard(private: list[str], media: list[str]) -> None:
    """Files written for a photo whose row was not switched: nothing points at them."""
    photo_edits.delete_files([(k, None) for k in private] + [(k, storage.media_bucket()) for k in media])


def run(conn: psycopg.Connection, *, batch: int = BATCH, max_photos: int | None = None,
        stop: Callable[[], bool] | None = None, skip: set[UUID] | None = None) -> dict[str, int]:
    """Backfills photos in id order, `batch` at a time, until none are left, `max_photos` were tried or `stop()`
    says so. Each photo commits on its own. Returns counts by outcome (codes only, never personal data).
    `skip`: ids not to try; photos that fail are added to it (the worker keeps it, so a photo whose file is gone
    does not hold up the others or log every pass)."""
    skip = set() if skip is None else skip
    counts: dict[str, int] = {}
    after: UUID | None = None
    tried = 0
    conn.commit()  # whatever the caller had open is not ours to hold during long renders
    while True:
        limit = batch if max_photos is None else min(batch, max_photos - tried)
        if limit <= 0:
            break
        ids = [r["id"] for r in conn.execute(
            f"""SELECT id FROM photos WHERE {CANDIDATES} AND (%(after)s::uuid IS NULL OR id > %(after)s::uuid)
                  AND NOT (id = ANY(%(skip)s::uuid[]))
                ORDER BY id LIMIT %(n)s""", {"after": after, "n": limit, "skip": list(skip)}).fetchall()]  # noqa: S608
        conn.commit()
        if not ids:
            break
        for photo_id in ids:
            if stop and stop():
                return _report(counts)
            outcome = backfill_photo(conn, photo_id)
            counts[outcome] = counts.get(outcome, 0) + 1
            if outcome not in ("done", "published", "gone"):
                skip.add(photo_id)
            tried += 1
            after = photo_id
    return _report(counts)


def _report(counts: dict[str, int]) -> dict[str, int]:
    skipped = {k: n for k, n in counts.items() if k not in ("done", "published", "gone")}
    if skipped:
        log.warning("photo backfill skipped photos: %s", skipped)
    if counts.get("done") or counts.get("published"):
        log.info("photo backfill: %s", counts)
    return counts


_worker_skip: set[UUID] = set()  # photos that failed in this worker process; a restart tries them again


def worker_pass(conn: psycopg.Connection) -> dict[str, int]:
    """The worker's periodic slice: a few photos per pass until none are left (then one cheap query a pass)."""
    return run(conn, max_photos=WORKER_BATCH, skip=_worker_skip)
