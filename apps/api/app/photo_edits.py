"""Owner edits of listing photos (docs/design/proposals/2026-12-09-photo-editor/PLAN.md).

The edits are parameters; the server renders them from the private master (`masters/<photo id>.webp`, docs bucket,
never public). The edit columns on `photos` hold the latest saved edits. Saving on a photo still waiting for review
re-renders it in place; saving on an approved photo renders a NEW version into `pending_key` and the old public copy
stays live until a moderator approves it (`approve_pending`) or rejects it (`reject_pending`, with a reason).

The master is deleted with the photo, when the photo is rejected, and in the data-erasure flow (`erase_masters`).
A master whose file is missing counts as no master: the photo is not editable (409 photo_not_editable), never a 500."""
from io import BytesIO
from typing import Literal
from uuid import UUID, uuid4

import psycopg
from PIL import Image
from pydantic import BaseModel, Field

from app import ops, storage
from app.auth import audit
from app.errors import ApiError
from app.photos import VARIANTS, Crop, Edits, Rendered, crop_is_43, render, variant_key, working_size

QualityCode = Literal["small", "dark", "blurry"]


class CropFractions(BaseModel):
    """A 4:3 window as fractions (0..1) of the working image: the master after rotation and straightening."""
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    w: float = Field(gt=0, le=1)
    h: float = Field(gt=0, le=1)


class PhotoEditState(BaseModel):
    """The photo's current edits and checks, for the editors' previews."""
    has_master: bool = Field(description="False for photos from before the editor (no master yet): not editable")
    master_width: int | None
    master_height: int | None
    crop: CropFractions | None
    rotation: Literal[0, 90, 180, 270]
    straighten: float
    brightness: int
    contrast: int
    auto_fix: bool
    edit_version: int
    crop_checked: bool = Field(description="False while the crop is the automatic one and the owner has not "
                               "confirmed it (\"Looks good\" or an edit)")
    quality: list[QualityCode] = Field(description="Warnings only: small, dark, blurry. Never blocks.")
    pending: bool = Field(description="A re-edit of an approved photo is waiting for review; url stays the old one")
    pending_url: str | None = Field(description="Presigned preview (5 min) of the version waiting for review, for "
                                    "the owner and moderators")
    rejection_reason: str | None = Field(description="Why the last re-edit was rejected (the old photo stays)")


def edit_state(photo: dict, *, preview: bool, master_present: bool | None = None) -> PhotoEditState:
    """`master_present`: whether the master file was checked to exist (single-photo responses); lists pass None and
    trust the column, and the editor's master read (409 when the file is gone) settles it."""
    has_crop = photo.get("crop_x") is not None
    return PhotoEditState(
        has_master=bool(photo.get("master_key")) if master_present is None else master_present,
        master_width=photo.get("master_width"),
        master_height=photo.get("master_height"),
        crop=CropFractions(x=float(photo["crop_x"]), y=float(photo["crop_y"]), w=float(photo["crop_w"]),
                           h=float(photo["crop_h"])) if has_crop else None,
        rotation=photo["rotation"], straighten=float(photo["straighten"]), brightness=photo["brightness"],
        contrast=photo["contrast"], auto_fix=photo["auto_fix"], edit_version=photo["edit_version"],
        crop_checked=photo["crop_checked"], quality=list(photo["quality_codes"] or []),
        pending=bool(photo.get("pending_key")),
        pending_url=storage.presign_get(photo["pending_key"]) if preview and photo.get("pending_key") else None,
        rejection_reason=photo.get("edit_rejection_reason"))


# --- files ------------------------------------------------------------------------------------------
def _with_variants(key: str | None) -> list[str]:
    return [key, *(variant_key(key, v) for v in VARIANTS)] if key else []


# (key, bucket): bucket None is the private docs bucket.
StoredFile = tuple[str, str | None]


def photo_files(photo: dict) -> list[StoredFile]:
    """Every object of a photo: private renders, public renders, the private master and a pending render."""
    media = storage.media_bucket()
    private = _with_variants(photo.get("storage_key")) + _with_variants(photo.get("pending_key"))
    if photo.get("master_key"):
        private.append(photo["master_key"])
    return [(k, None) for k in private] + [(k, media) for k in _with_variants(photo.get("media_key"))]


def delete_files(files: list[StoredFile]) -> int:
    """Deletes objects; one that fails is logged (code only) and skipped, so the rest still go. Returns failures.
    The erasure flow calls this only AFTER its transaction commits: a rollback never leaves rows pointing at
    deleted files."""
    failed = 0
    for key, bucket in files:
        try:
            storage.delete(key, bucket=bucket)
        except Exception:  # noqa: BLE001 - storage outage: the row no longer points here; ops are told
            failed += 1
    if failed:
        ops.ops_event("storage_delete_failed", count=failed)
    return failed


def delete_photo_files(photo: dict) -> None:
    for key, bucket in photo_files(photo):
        storage.delete(key, bucket=bucket)


def master_available(photo: dict) -> bool:
    """True when the photo has a master AND its file is there (it can go missing; never trust the column alone)."""
    return bool(photo.get("master_key")) and storage.exists(photo["master_key"])


def master_key_for(photo_id: UUID) -> str:
    return f"masters/{photo_id}.webp"        # random photo id: no personal data in the key


def put_renders(key: str, rendered: Rendered) -> None:
    storage.put_bytes(key, rendered.full.data, rendered.full.content_type)
    storage.put_bytes(variant_key(key, "card"), rendered.card.data, rendered.card.content_type)
    storage.put_bytes(variant_key(key, "thumb"), rendered.thumb.data, rendered.thumb.content_type)


def crop_columns(crop: Crop) -> dict:
    return {"crop_x": round(crop.x, 6), "crop_y": round(crop.y, 6), "crop_w": round(crop.w, 6),
            "crop_h": round(crop.h, 6)}


# --- saving edits -----------------------------------------------------------------------------------
class EditsIn(BaseModel):
    crop: CropFractions | None = None
    rotation: Literal[0, 90, 180, 270] = 0
    straighten: float = Field(default=0, ge=-10, le=10)
    brightness: int = Field(default=0, ge=-50, le=50)
    contrast: int = Field(default=0, ge=-50, le=50)
    auto_fix: bool = False

    def to_edits(self) -> Edits:
        return Edits(crop=Crop(self.crop.x, self.crop.y, self.crop.w, self.crop.h) if self.crop else None,
                     rotation=self.rotation, straighten=self.straighten, brightness=self.brightness,
                     contrast=self.contrast, auto_fix=self.auto_fix)


def save_edits(conn: psycopg.Connection, actor_id: UUID, photo: dict, body: EditsIn) -> None:
    """Re-renders from the master. Pending photo: in place. Approved photo: a new version waits for review."""
    if photo["status"] == "rejected" or not master_available(photo):
        raise ApiError(409, "photo_not_editable")
    edits = body.to_edits()
    if edits.crop:
        size = working_size(photo["master_width"], photo["master_height"], edits.rotation, edits.straighten)
        if edits.crop.x + edits.crop.w > 1.0001 or edits.crop.y + edits.crop.h > 1.0001 \
                or not crop_is_43(edits.crop, size):
            raise ApiError(422, "photo_crop_invalid")
    rendered = render(storage.get_bytes(photo["master_key"]), edits)
    pending = photo["status"] == "approved"
    if pending:
        for key in _with_variants(photo["pending_key"]):  # an earlier version still waiting is replaced
            storage.delete(key)
        key = f"photos/{uuid4()}.webp"
    else:
        key = photo["storage_key"]
    put_renders(key, rendered)
    conn.execute(
        """UPDATE photos SET crop_x = %(crop_x)s, crop_y = %(crop_y)s, crop_w = %(crop_w)s, crop_h = %(crop_h)s,
                  rotation = %(rotation)s, straighten = %(straighten)s, brightness = %(brightness)s,
                  contrast = %(contrast)s, auto_fix = %(auto_fix)s, edit_version = edit_version + 1,
                  edited_at = now(), crop_checked = true, quality_codes = %(quality)s,
                  pending_key = %(pending_key)s, edit_rejection_reason = NULL,
                  width = CASE WHEN %(pending)s THEN width ELSE %(width)s END,
                  height = CASE WHEN %(pending)s THEN height ELSE %(height)s END
           WHERE id = %(id)s""",
        crop_columns(rendered.crop) | {
            "rotation": edits.rotation, "straighten": edits.straighten, "brightness": edits.brightness,
            "contrast": edits.contrast, "auto_fix": edits.auto_fix, "quality": rendered.quality,
            "pending_key": key if pending else None, "pending": pending, "width": rendered.full.width,
            "height": rendered.full.height, "id": photo["id"]})
    audit(conn, actor_id, "photo.edit", "photo", str(photo["id"]),
          {"edit_version": photo["edit_version"] + 1, "sent_to_review": pending})


def confirm_crop(conn: psycopg.Connection, actor_id: UUID, photo: dict) -> None:
    """"Looks good": the owner accepts the automatic crop as it is."""
    conn.execute("UPDATE photos SET crop_checked = true WHERE id = %s", (photo["id"],))
    audit(conn, actor_id, "photo.crop_checked", "photo", str(photo["id"]))


# --- moderation of a re-edit ------------------------------------------------------------------------
def approve_pending(conn: psycopg.Connection, reviewer_id: UUID, photo: dict) -> dict:
    """The waiting version replaces the public one. Order: publish the new copies, switch the row, then delete the
    old files, so the listing never has a moment without a photo."""
    new_media = f"p/{uuid4()}.webp"
    storage.publish_to_media(photo["pending_key"], new_media)
    for name in VARIANTS:
        storage.publish_to_media(variant_key(photo["pending_key"], name), variant_key(new_media, name))
    with Image.open(BytesIO(storage.get_bytes(photo["pending_key"]))) as im:
        width, height = im.size
    row = conn.execute(
        """UPDATE photos SET storage_key = pending_key, media_key = %s, pending_key = NULL, has_variants = true,
                  width = %s, height = %s, reviewed_by = %s, reviewed_at = now(), edit_rejection_reason = NULL
           WHERE id = %s RETURNING *""", (new_media, width, height, reviewer_id, photo["id"])).fetchone()
    old_private, old_media = photo["storage_key"], photo["media_key"]
    for key in _with_variants(old_private):
        storage.delete(key)
    for key in _with_variants(old_media):
        storage.delete(key, bucket=storage.media_bucket())
    audit(conn, reviewer_id, "photo.approve", "photo", str(photo["id"]), {"edit_version": photo["edit_version"]})
    return row


def reject_pending(conn: psycopg.Connection, reviewer_id: UUID, photo: dict, reason: str) -> dict:
    """The re-edit is refused; the old photo stays public. The owner sees the reason."""
    for key in _with_variants(photo["pending_key"]):
        storage.delete(key)
    row = conn.execute(
        """UPDATE photos SET pending_key = NULL, edit_rejection_reason = %s, reviewed_by = %s, reviewed_at = now()
           WHERE id = %s RETURNING *""", (reason, reviewer_id, photo["id"])).fetchone()
    audit(conn, reviewer_id, "photo.edit_reject", "photo", str(photo["id"]), {"reason": reason})
    return row


# --- erasure ----------------------------------------------------------------------------------------
def erase_masters(conn: psycopg.Connection, user_id: UUID, files: list[StoredFile]) -> int:
    """Data erasure. Listing photos belong to the property, not to whoever uploaded them: erasing a warden or staff
    member only removes the personal link (`uploaded_by` cleared) and their masters stay, so the owner can still
    re-crop. Erasing the SOLE owner of an operator (an owner grant, revoked or not, and nobody else with an active
    owner grant) clears the private masters and any render waiting for review on all its properties; a co-owner's
    masters stay. Approved public renders stay: they are the listing.

    Nothing is deleted here: the files go into `files`, which the caller deletes only after its transaction
    commits (`delete_files`). Returns the number of photos whose master or pending render was cleared."""
    conn.execute("UPDATE photos SET uploaded_by = NULL WHERE uploaded_by = %s AND purpose = 'listing_photo'",
                 (user_id,))
    rows = conn.execute(
        """SELECT ph.id, ph.master_key, ph.pending_key FROM photos ph JOIN properties p ON p.id = ph.property_id
           WHERE ph.purpose = 'listing_photo' AND (ph.master_key IS NOT NULL OR ph.pending_key IS NOT NULL)
             AND p.operator_id IN (SELECT operator_id FROM role_grants
                                   WHERE user_id = %(u)s AND role = 'owner' AND operator_id IS NOT NULL)
             AND NOT EXISTS (SELECT 1 FROM role_grants g
                             WHERE g.operator_id = p.operator_id AND g.role = 'owner'
                               AND g.revoked_at IS NULL AND g.user_id <> %(u)s)""",
        {"u": user_id}).fetchall()
    for photo in rows:
        if photo["master_key"]:
            files.append((photo["master_key"], None))
        files.extend((k, None) for k in _with_variants(photo["pending_key"]))
        conn.execute("""UPDATE photos SET master_key = NULL, master_width = NULL, master_height = NULL,
                               pending_key = NULL WHERE id = %s""", (photo["id"],))
    return len(rows)
