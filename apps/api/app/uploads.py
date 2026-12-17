"""Uploads (docs/adr/0014).

1. create_upload(): checks the caller may upload for that purpose and target, records the upload and
   returns a presigned PUT into the PRIVATE bucket (Content-Type and Content-Length are signed).
2. The client PUTs the bytes directly to storage (the API never proxies files).
3. complete_upload(): re-checks size and real type (magic bytes), then
   - photos (listing, review): EXIF/GPS stripped, resized, WebP -> photos row, status 'pending';
   - CCTV photos and image documents: metadata stripped, re-encoded, kept private;
   - PDFs: kept as uploaded (private).
4. The worker scans every completed upload for malware (app/scanning.py). Until it is clean, nothing
   below serves it: no preview, no approval, no private-file link.
5. Moderators approve photos -> copied to the public MEDIA bucket (CDN). Rejected photos and their
   raw files are deleted. Unapproved photos never get a public URL.
6. Private files are read only via read_private_file(): access-checked, audit-logged, presigned GET
   valid for at most 5 minutes.
"""
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import psycopg

from app import permissions as perm
from app import photo_edits, resident_accounts, storage
from app.auth import CurrentUser, audit, authorize, load_property
from app.config import settings
from app.errors import ApiError
from app.photos import (
    VARIANTS,
    Edits,
    InvalidImage,
    make_master,
    make_variants,
    process_image,
    render,
    sniff,
    variant_key,
)

MB = 1024 * 1024
IMAGES = frozenset({"image/jpeg", "image/png", "image/webp"})
DOCS = frozenset({"application/pdf", "image/jpeg", "image/png"})


@dataclass(frozen=True)
class PurposeRule:
    content_types: frozenset[str]
    max_bytes: int
    permission: str      # who may upload it
    target: str          # 'property' | 'resident' | 'own_stay' (the uploader's current stay's property)
    photo: bool          # goes through the public-photo pipeline (moderation, CDN)
    read_permission: str | None = None  # who may read the private file (besides platform reviewers)
    any_listed_property: bool = False   # review photos: any listed PG, not one the uploader works for


PURPOSES: dict[str, PurposeRule] = {
    "listing_photo": PurposeRule(IMAGES, 15 * MB, perm.PROPERTIES_MANAGE, "property", photo=True),
    "review_photo": PurposeRule(IMAGES, 10 * MB, perm.REVIEWS_WRITE, "property", photo=True,
                                any_listed_property=True),
    "compliance_doc": PurposeRule(DOCS, 10 * MB, perm.COMPLIANCE_MANAGE, "property", photo=False,
                                  read_permission=perm.COMPLIANCE_RECORD),
    "cctv_photo": PurposeRule(frozenset({"image/jpeg", "image/png"}), 10 * MB, perm.COMPLIANCE_RECORD, "property",
                              photo=False, read_permission=perm.COMPLIANCE_RECORD),
    "id_document": PurposeRule(DOCS, 5 * MB, perm.RESIDENTS_MANAGE, "resident", photo=False,
                               read_permission=perm.RESIDENTS_READ),
    # Evidence for a deposit deduction at move-out (private; EXIF stripped like CCTV photos).
    "deduction_photo": PurposeRule(frozenset({"image/jpeg", "image/png"}), 10 * MB, perm.RESIDENTS_MANAGE,
                                   "property", photo=False, read_permission=perm.RESIDENTS_READ),
    # A bill or receipt behind a money-book entry (docs/adr/0032): private, EXIF stripped and re-encoded.
    "receipt_photo": PurposeRule(IMAGES, 10 * MB, perm.BOOK_WRITE, "property", photo=False,
                                 read_permission=perm.BOOK_READ),
    # The receipt behind an expense claim from staff or a warden (docs/adr/0032 §2): private, read by the
    # owner and wardens; EXIF stripped and re-encoded like a money-book receipt.
    "claim_photo": PurposeRule(IMAGES, 10 * MB, perm.EXPENSES_SUBMIT, "property", photo=False,
                               read_permission=perm.BOOK_READ),
    # A resident's photo of what is broken (docs/adr/0032 §4): private, EXIF stripped and re-encoded; read by the
    # owner and wardens, the staff member it is assigned to, and the resident who took it.
    "complaint_photo": PurposeRule(IMAGES, 10 * MB, perm.COMPLAINTS_RAISE, "own_stay", photo=False,
                                   read_permission=perm.RESIDENTS_READ),
    # A photo (or PDF scan) of the resident's signed consent form, "Consent given on paper" (migration 084): private,
    # EXIF stripped and re-encoded; read by the owner and wardens through GET /v1/files/{id} (audited).
    "consent_form": PurposeRule(DOCS, 10 * MB, perm.RESIDENTS_MANAGE, "property", photo=False,
                                read_permission=perm.RESIDENTS_READ),
}
ID_DOC_KINDS = ("passport", "voter_id", "driving_licence", "pan", "aadhaar_masked")


def current_stay_property(conn, user: CurrentUser) -> dict | None:
    """The property of the caller's current stay as a resident (ADR 0036 §8, app/resident_accounts.py)."""
    return conn.execute(
        """SELECT r.property_id, p.operator_id FROM stays s JOIN residents res ON res.id = s.resident_id
           JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id JOIN properties p ON p.id = r.property_id
           WHERE """ + resident_accounts.mine() + """ AND res.anonymized_at IS NULL AND s.move_out_date IS NULL
             AND s.move_in_date <= (now() AT TIME ZONE 'Asia/Kolkata')::date
           ORDER BY s.move_in_date DESC LIMIT 1""", (user.id,)).fetchone()


def _target_operator(conn, user: CurrentUser, rule: PurposeRule, property_id, resident_id) -> UUID | None:
    if rule.target == "property":
        if property_id is None:
            raise ApiError(422, "validation_failed", "property_id is required for this purpose")
        if rule.any_listed_property:  # reviews: any listed property
            row = conn.execute("SELECT operator_id FROM properties WHERE id = %s AND listed", (property_id,)).fetchone()
            if not row:
                raise ApiError(404, "property_not_found")
            return row["operator_id"]
        return load_property(conn, user, property_id)["operator_id"]
    if resident_id is None:
        raise ApiError(422, "validation_failed", "resident_id is required for this purpose")
    row = conn.execute("SELECT operator_id FROM residents WHERE id = %s AND anonymized_at IS NULL",
                       (resident_id,)).fetchone()
    if not row or row["operator_id"] not in user.operator_ids:
        raise ApiError(404, "not_found")
    return row["operator_id"]


def create_upload(conn: psycopg.Connection, user: CurrentUser, *, purpose: str, content_type: str, size_bytes: int,
                  property_id: UUID | None = None, resident_id: UUID | None = None,
                  doc_kind: str | None = None, x_operator_id: UUID | None = None) -> dict:
    rule = PURPOSES[purpose]
    user = authorize(user, rule.permission, x_operator_id)
    if content_type not in rule.content_types:
        raise ApiError(422, "upload_type_not_allowed")
    if size_bytes > rule.max_bytes:
        raise ApiError(422, "upload_too_large", f"Maximum is {rule.max_bytes // MB} MB for {purpose}")
    if purpose == "id_document":
        if doc_kind in ("aadhaar", "aadhaar_full"):
            raise ApiError(422, "aadhaar_not_masked")
        if doc_kind not in ID_DOC_KINDS:
            raise ApiError(422, "validation_failed", f"doc_kind must be one of {', '.join(ID_DOC_KINDS)}")
    elif doc_kind is not None:
        raise ApiError(422, "validation_failed", "doc_kind is only for id_document")
    if rule.target == "own_stay":  # complaint photos: where the resident lives now, never a chosen property
        home = current_stay_property(conn, user)
        if home is None:
            raise ApiError(409, "complaint_no_stay")
        property_id, resident_id, operator_id = home["property_id"], None, home["operator_id"]
    else:
        operator_id = _target_operator(conn, user, rule, property_id, resident_id)
    if purpose == "listing_photo":
        _check_photo_room(conn, property_id)

    key = storage.raw_upload_key()
    row = conn.execute(
        """INSERT INTO uploads (purpose, uploaded_by, operator_id, property_id, resident_id, doc_kind, content_type,
                                size_bytes, object_key)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id""",
        (purpose, user.id, operator_id, property_id, resident_id, doc_kind, content_type, size_bytes, key)).fetchone()
    expires_at = datetime.now(UTC) + timedelta(seconds=storage.PUT_EXPIRES_SECONDS)
    return {"upload_id": row["id"], "method": "PUT", "url": storage.presign_put(key, content_type, size_bytes),
            "headers": {"Content-Type": content_type, "Content-Length": str(size_bytes)},
            "expires_at": expires_at, "max_bytes": rule.max_bytes}


LISTING_PHOTO_LIMIT = 20  # per property; the database refuses the 21st (migration 065_listing_photo_limit)


def _check_photo_room(conn: psycopg.Connection, property_id: UUID | None) -> None:
    """A listing photo needs a free place among the property's 20 (any status: the owner removes rejected ones)."""
    n = conn.execute("SELECT count(*) AS n FROM photos WHERE property_id = %s AND purpose = 'listing_photo'",
                     (property_id,)).fetchone()["n"]
    if n >= LISTING_PHOTO_LIMIT:
        raise ApiError(409, "photo_limit_reached")


def _reject_upload(conn, upload: dict, code: str) -> None:
    storage.delete(upload["object_key"])
    conn.execute("UPDATE uploads SET status = 'rejected' WHERE id = %s", (upload["id"],))
    conn.commit()  # keep the rejection; the request then fails
    raise ApiError(422, code)


def complete_upload(conn: psycopg.Connection, user: CurrentUser, upload_id: UUID, *, label: str | None = None,
                    is_demo: bool = False) -> dict:
    upload = conn.execute("SELECT * FROM uploads WHERE id = %s AND uploaded_by = %s FOR UPDATE",
                          (upload_id, user.id)).fetchone()
    if not upload:
        raise ApiError(404, "upload_not_found")
    if upload["status"] != "pending_upload":
        raise ApiError(409, "upload_wrong_state")
    info = storage.head(upload["object_key"])
    if info is None:
        raise ApiError(409, "upload_incomplete", "The file has not been uploaded yet")
    if info.size != upload["size_bytes"]:
        _reject_upload(conn, upload, "upload_incomplete")
    actual = sniff(storage.get_bytes(upload["object_key"], max_bytes=16))
    if actual != upload["content_type"]:
        _reject_upload(conn, upload, "upload_type_not_allowed")

    purpose = str(upload["purpose"])
    photo = None
    if PURPOSES[purpose].photo:
        photo = _process_photo(conn, upload, purpose, label, is_demo)
        status, final_key = "processed", upload["object_key"]
    elif actual.startswith("image/"):
        # CCTV photos and photographed documents: strip location/EXIF, keep private.
        try:
            processed = process_image(storage.get_bytes(upload["object_key"]), max_edge=2400)
        except InvalidImage:
            _reject_upload(conn, upload, "upload_type_not_allowed")
        final_key = f"files/{upload['id']}.webp"
        storage.put_bytes(final_key, processed.data, processed.content_type)
        storage.delete(upload["object_key"])
        status = "processed"
    else:
        status, final_key = "uploaded", upload["object_key"]  # PDF, stored as is (private)
    row = conn.execute(
        """UPDATE uploads SET status = %s, object_key = %s, completed_at = now() WHERE id = %s
           RETURNING id, purpose::text AS purpose, status, scan_status, content_type, size_bytes, created_at,
                     completed_at""",
        (status, final_key, upload["id"])).fetchone()
    return {**row, "photo": photo}


def _process_photo(conn, upload: dict, purpose: str, label: str | None, is_demo: bool) -> dict:
    """Listing photos: a private master plus the 4:3 renders of the smart crop (app/photos.py). Review photos keep
    their own shape (no master: nothing for the author to edit). The raw upload, with its metadata, is deleted."""
    listing = purpose == "listing_photo"
    if listing:
        try:
            _check_photo_room(conn, upload["property_id"])
        except ApiError:
            storage.delete(upload["object_key"])
            conn.execute("UPDATE uploads SET status = 'rejected' WHERE id = %s", (upload["id"],))
            conn.commit()  # keep the rejection; the request then fails
            raise
    try:
        raw = storage.get_bytes(upload["object_key"])
        processed = make_master(raw) if listing else process_image(raw)
    except InvalidImage:
        _reject_upload(conn, upload, "upload_type_not_allowed")
    photo_id = uuid4()
    key = f"photos/{photo_id}.webp"
    master: dict = {}
    if listing:
        rendered = render(processed.data, Edits())
        photo_edits.put_renders(key, rendered)
        master_key = photo_edits.master_key_for(photo_id)
        storage.put_bytes(master_key, processed.data, processed.content_type)
        master = photo_edits.crop_columns(rendered.crop) | {
            "master_key": master_key, "master_width": processed.width, "master_height": processed.height,
            "quality_codes": rendered.quality, "crop_checked": False}
        shown = rendered.full
    else:
        storage.put_bytes(key, processed.data, processed.content_type)
        for name, copy in make_variants(processed).items():  # thumb and card widths, from the clean photo
            storage.put_bytes(variant_key(key, name), copy.data, copy.content_type)
        shown = processed
    storage.delete(upload["object_key"])  # the raw original (with its metadata) is gone
    try:
        return _insert_photo(conn, upload, photo_id, purpose, key, label, is_demo, shown, master)
    except psycopg.errors.CheckViolation as e:  # another upload took the 20th place meanwhile (migration 065)
        if e.diag.constraint_name != "listing_photo_limit":
            raise
        photo_edits.delete_files([(k, None) for k in (key, variant_key(key, "card"), variant_key(key, "thumb"),
                                                      master.get("master_key")) if k])
        raise ApiError(409, "photo_limit_reached") from e


def _insert_photo(conn, upload: dict, photo_id: UUID, purpose: str, key: str, label: str | None, is_demo: bool,
                  shown, master: dict) -> dict:
    return conn.execute(
        """INSERT INTO photos (id, property_id, purpose, upload_id, storage_key, label, width, height, is_demo,
                               uploaded_by, crop_x, crop_y, crop_w, crop_h, master_key, master_width, master_height,
                               quality_codes, crop_checked)
           VALUES (%(id)s, %(property_id)s, %(purpose)s, %(upload_id)s, %(key)s, %(label)s, %(width)s, %(height)s,
                   %(is_demo)s, %(uploaded_by)s, %(crop_x)s, %(crop_y)s, %(crop_w)s, %(crop_h)s, %(master_key)s,
                   %(master_width)s, %(master_height)s, %(quality_codes)s, %(crop_checked)s) RETURNING *""",
        {"crop_x": None, "crop_y": None, "crop_w": None, "crop_h": None, "master_key": None, "master_width": None,
         "master_height": None, "quality_codes": [], "crop_checked": True} | master | {
            "id": photo_id, "property_id": upload["property_id"], "purpose": purpose, "upload_id": upload["id"],
            "key": key, "label": label or "other", "width": shown.width, "height": shown.height, "is_demo": is_demo,
            "uploaded_by": upload["uploaded_by"]}).fetchone()


# --- moderation -------------------------------------------------------------------------------------
def approve_photo(conn: psycopg.Connection, reviewer: CurrentUser, photo_id: UUID) -> dict:
    photo = conn.execute("SELECT * FROM photos WHERE id = %s FOR UPDATE", (photo_id,)).fetchone()
    if not photo:
        raise ApiError(404, "photo_not_found")
    if photo["status"] == "approved" and photo["pending_key"]:  # an owner's re-edit replaces the public copy
        return photo_edits.approve_pending(conn, reviewer.id, photo)
    if photo["status"] != "pending":
        raise ApiError(409, "upload_wrong_state")
    if scan_status(conn, photo) != "clean":  # never published before the malware scan is clean
        raise ApiError(409, "file_scan_pending")
    media_key = f"p/{photo_id}.webp"
    storage.publish_to_media(photo["storage_key"], media_key)
    has_variants = True
    for name in VARIANTS:  # photos from before the resized copies existed have none
        if storage.exists(variant_key(photo["storage_key"], name)):
            storage.publish_to_media(variant_key(photo["storage_key"], name), variant_key(media_key, name))
        else:
            has_variants = False
    row = conn.execute(
        """UPDATE photos SET status = 'approved', media_key = %s, has_variants = %s, reviewed_by = %s,
                             reviewed_at = now()
           WHERE id = %s RETURNING *""", (media_key, has_variants, reviewer.id, photo_id)).fetchone()
    audit(conn, reviewer.id, "photo.approve", "photo", str(photo_id))
    return row


def scan_status(conn: psycopg.Connection, photo: dict) -> str:
    """A photo's malware-scan state (its upload's). Photos from before uploads existed count as clean."""
    if not photo.get("upload_id"):
        return "clean"
    return conn.execute("SELECT scan_status FROM uploads WHERE id = %s", (photo["upload_id"],)).fetchone()[
        "scan_status"]


def reject_photo(conn: psycopg.Connection, reviewer: CurrentUser, photo_id: UUID, reason: str,
                 files: list | None = None) -> dict:
    """`files`: when given (data erasure), the photo's objects are collected there for deletion after commit."""
    photo = conn.execute("SELECT * FROM photos WHERE id = %s FOR UPDATE", (photo_id,)).fetchone()
    if not photo:
        raise ApiError(404, "photo_not_found")
    if photo["status"] == "rejected":
        raise ApiError(409, "upload_wrong_state")
    if photo["status"] == "approved" and photo["pending_key"]:  # only the owner's re-edit is refused
        return photo_edits.reject_pending(conn, reviewer.id, photo, reason)
    if files is None:
        photo_edits.delete_photo_files(photo)  # renders, public copies and the private master
    else:
        files.extend(photo_edits.photo_files(photo))
    if photo["upload_id"]:
        conn.execute("UPDATE uploads SET status = 'rejected' WHERE id = %s", (photo["upload_id"],))
    row = conn.execute(
        """UPDATE photos SET status = 'rejected', rejection_reason = %s, storage_key = NULL, media_key = NULL,
                             master_key = NULL, pending_key = NULL, reviewed_by = %s, reviewed_at = now()
           WHERE id = %s RETURNING *""",
        (reason, reviewer.id, photo_id)).fetchone()
    audit(conn, reviewer.id, "photo.reject", "photo", str(photo_id), {"reason": reason})
    return row


def public_photo_url(photo: dict, variant: str | None = None) -> str | None:
    """CDN URL for an approved photo. Demo photos are never served in production (app-level guard,
    in addition to the database trigger that refuses to store them)."""
    if photo["status"] != "approved" or not photo["media_key"]:
        return None
    if photo["is_demo"] and settings.is_production:
        return None
    return storage.media_url(variant_key(photo["media_key"], variant) if variant else photo["media_key"])


def public_photo_urls(photo: dict) -> dict[str, str | None]:
    """The full URL and the resized ones (thumb 320 px, card 720 px wide) of an approved photo. A resized URL is
    None when that copy does not exist (photo approved before the copies were made): clients then use `url`."""
    url = public_photo_url(photo)
    sized = url is not None and bool(photo.get("has_variants"))
    return {"url": url,
            "thumb_url": public_photo_url(photo, "thumb") if sized else None,
            "card_url": public_photo_url(photo, "card") if sized else None}


# --- private files ----------------------------------------------------------------------------------
def read_private_file(conn: psycopg.Connection, user: CurrentUser, upload_id: UUID) -> dict:
    upload = conn.execute("SELECT * FROM uploads WHERE id = %s", (upload_id,)).fetchone()
    purpose = str(upload["purpose"]) if upload else ""
    if not upload or upload["status"] not in ("uploaded", "processed") or PURPOSES[purpose].photo:
        raise ApiError(404, "file_not_found")  # public photos are served by the CDN, not here
    rule = PURPOSES[purpose]
    allowed = False
    # The operator's people with the read permission; platform reviewers (TOTP) for everything but ID documents; the
    # finance/platform admins who check a UPI name against an owner's documents (ADR 0034), compliance documents only.
    for permission in (rule.read_permission, perm.FILES_REVIEW if purpose != "id_document" else None,
                       perm.UPI_IDS_CHECK if purpose == "compliance_doc" else None):
        if not permission:
            continue
        try:
            acting = authorize(user, permission)
        except ApiError:
            continue
        if acting.scope == perm.PLATFORM or upload["operator_id"] in acting.operator_ids:
            allowed = True
            break
    if not allowed and purpose == "complaint_photo":
        # The resident who took it, or the staff member the complaint is assigned to (never other staff).
        allowed = upload["uploaded_by"] == user.id or conn.execute(
            "SELECT 1 FROM complaints WHERE photo_upload_id = %s AND assignee_id = %s",
            (upload_id, user.id)).fetchone() is not None
    if not allowed:
        raise ApiError(404, "file_not_found")
    # Viewable only once the malware scan is clean (docs/adr/0026).
    if upload["scan_status"] == "quarantined":
        raise ApiError(410, "file_quarantined")
    if upload["scan_status"] == "failed":  # no verdict was possible: never usable (the reason is the error text)
        raise ApiError(422, "file_scan_failed")
    if upload["scan_status"] != "clean":
        raise ApiError(409, "file_scan_pending")
    audit(conn, user.id, "file.read", "upload", str(upload_id),
          {"purpose": purpose, "resident_id": str(upload["resident_id"] or ""), "client": user.client})
    ttl = settings.private_get_ttl_seconds
    return {"url": storage.presign_get(upload["object_key"], ttl), "content_type": upload["content_type"],
            "expires_at": datetime.now(UTC) + timedelta(seconds=ttl)}


def attach_check(conn: psycopg.Connection, upload_id: UUID, purpose: str, property_id: UUID) -> None:
    """Compliance documents / CCTV checks may only reference a completed upload of the right purpose
    for the same property, not already used elsewhere."""
    u = conn.execute("SELECT purpose::text AS purpose, status, property_id FROM uploads WHERE id = %s",
                     (upload_id,)).fetchone()
    if not u:
        raise ApiError(404, "upload_not_found")
    if u["purpose"] != purpose or u["property_id"] != property_id:
        raise ApiError(422, "upload_purpose_mismatch")
    if u["status"] not in ("uploaded", "processed"):
        raise ApiError(409, "upload_wrong_state")
    used = conn.execute("""SELECT 1 FROM compliance_documents WHERE upload_id = %(u)s
                           UNION ALL SELECT 1 FROM cctv_checks WHERE upload_id = %(u)s
                           UNION ALL SELECT 1 FROM ledger_entries WHERE evidence_upload_id = %(u)s
                           UNION ALL SELECT 1 FROM book_entries WHERE receipt_upload_id = %(u)s
                           UNION ALL SELECT 1 FROM expense_claims WHERE receipt_upload_id = %(u)s
                           UNION ALL SELECT 1 FROM residents WHERE consent_upload_id = %(u)s""",
                        {"u": upload_id}).fetchone()
    if used:
        raise ApiError(409, "conflict", "Upload already attached")


__all__ = ["PURPOSES", "approve_photo", "attach_check", "complete_upload", "create_upload",
           "public_photo_url", "public_photo_urls", "read_private_file", "reject_photo"]
