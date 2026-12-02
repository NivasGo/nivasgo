"""Presigned uploads, the photo pipeline, photo moderation and access-checked private files."""
from datetime import datetime
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Header
from pydantic import BaseModel, Field

from app import uploads
from app.auth import ANY_OPERATOR_USER, CurrentUser, current_user, load_property, require
from app.db import get_conn
from app.errors import ApiError
from app.pagination import Page, PageParams, decode_cursor, make_page, page_params

router = APIRouter(tags=["uploads"])

Purpose = Literal["listing_photo", "compliance_doc", "id_document", "cctv_photo", "review_photo", "deduction_photo"]
PhotoLabel = Literal["room", "bathroom", "food", "building", "other"]


class UploadIn(BaseModel):
    purpose: Purpose
    content_type: str = Field(description="Allowed per purpose: images (JPEG/PNG/WebP) and/or PDF")
    size_bytes: int = Field(gt=0, description="Exact size; it is part of the upload signature")
    property_id: UUID | None = Field(default=None, description="listing_photo, review_photo, compliance_doc, "
                                     "cctv_photo, deduction_photo")
    resident_id: UUID | None = Field(default=None, description="id_document")
    doc_kind: str | None = Field(default=None, description="id_document only: passport, voter_id, "
                                 "driving_licence, pan or aadhaar_masked (UIDAI masked Aadhaar). Full "
                                 "Aadhaar images are refused.")


class UploadTicket(BaseModel):
    upload_id: UUID
    method: Literal["PUT"]
    url: str = Field(description="Presigned PUT; valid for 10 minutes")
    headers: dict[str, str] = Field(description="Send exactly these headers with the PUT")
    expires_at: datetime
    max_bytes: int


class CompleteIn(BaseModel):
    label: PhotoLabel | None = Field(default=None, description="Photos only")


class Photo(BaseModel):
    id: UUID
    property_id: UUID | None
    purpose: Literal["listing_photo", "review_photo"]
    label: PhotoLabel
    status: Literal["pending", "approved", "rejected"]
    rejection_reason: str | None
    width: int
    height: int
    is_demo: bool
    url: str | None = Field(description="Approved: public CDN URL. Pending: presigned preview (5 min) for the "
                            "owner/moderator. Rejected: null (file deleted).")
    created_at: datetime


class UploadResult(BaseModel):
    id: UUID
    purpose: Purpose
    status: Literal["uploaded", "processed"]
    content_type: str
    size_bytes: int
    created_at: datetime
    completed_at: datetime | None
    photo: Photo | None


class FileAccess(BaseModel):
    url: str = Field(description="Presigned GET, valid for at most 5 minutes")
    content_type: str
    expires_at: datetime


class RejectIn(BaseModel):
    reason: str = Field(min_length=5, description="Shown to the owner: always give the reason")


class PhotoPage(Page[Photo]):
    pass


def photo_out(p: dict, *, preview: bool) -> dict:
    from app import storage

    url = uploads.public_photo_url(p)
    if url is None and preview and p["status"] == "pending" and p["storage_key"]:
        url = storage.presign_get(p["storage_key"])
    return {**{k: p[k] for k in ("id", "property_id", "label", "status", "rejection_reason", "width", "height",
                                 "is_demo", "created_at")},
            "purpose": str(p["purpose"]), "label": str(p["label"]), "status": str(p["status"]), "url": url}


@router.post("/uploads", status_code=201, response_model=UploadTicket)
def create_upload(body: UploadIn, user: CurrentUser = Depends(current_user),
                  x_operator_id: UUID | None = Header(default=None),
                  conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Step 1: get a presigned PUT. Object keys are random ids (no personal data)."""
    return uploads.create_upload(conn, user, purpose=body.purpose, content_type=body.content_type,
                                 size_bytes=body.size_bytes, property_id=body.property_id,
                                 resident_id=body.resident_id, doc_kind=body.doc_kind, x_operator_id=x_operator_id)


@router.post("/uploads/{upload_id}/complete", response_model=UploadResult)
def complete_upload(upload_id: UUID, body: CompleteIn, user: CurrentUser = Depends(current_user),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Step 3, after the PUT: verifies size and real file type, then processes the file."""
    result = uploads.complete_upload(conn, user, upload_id, label=body.label)
    if result["photo"]:
        result["photo"] = photo_out(result["photo"], preview=True)
    return result


@router.get("/files/{upload_id}", response_model=FileAccess)
def read_file(upload_id: UUID, user: CurrentUser = Depends(current_user),
              conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Private files (compliance documents, ID documents, CCTV photos). Access-checked and
    audit-logged; returns a presigned GET valid for at most 5 minutes."""
    return uploads.read_private_file(conn, user, upload_id)


@router.get("/properties/{property_id}/photos", response_model=list[Photo])
def property_photos(property_id: UUID, user: CurrentUser = Depends(require(*ANY_OPERATOR_USER)),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """All listing photos of a property with their moderation status and reason."""
    load_property(conn, user, property_id)
    rows = conn.execute("""SELECT * FROM photos WHERE property_id = %s AND purpose = 'listing_photo'
                           ORDER BY sort_order, created_at""", (property_id,)).fetchall()
    return [photo_out(r, preview=True) for r in rows]


@router.get("/admin/photos", response_model=PhotoPage, tags=["admin"])
def photo_queue(status: Literal["pending", "approved", "rejected"] = "pending", page: PageParams = Depends(page_params),
                user: CurrentUser = Depends(require("moderator", "platform_admin")),
                conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Moderation queue, oldest first."""
    after = decode_cursor(page.cursor, scope="photo_queue")
    rows = conn.execute(
        """SELECT * FROM photos WHERE status = %(s)s
             AND (%(a_ts)s::timestamptz IS NULL OR (created_at, id) > (%(a_ts)s, %(a_id)s::uuid))
           ORDER BY created_at, id LIMIT %(n)s""",
        {"s": status, "a_ts": after[0] if after else None, "a_id": after[1] if after else None,
         "n": page.limit + 1}).fetchall()
    result = make_page(rows, page.limit, scope="photo_queue", key=lambda r: [r["created_at"].isoformat(), str(r["id"])])
    result["items"] = [photo_out(r, preview=True) for r in result["items"]]
    return result


@router.post("/admin/photos/{photo_id}/approve", response_model=Photo, tags=["admin"])
def approve_photo(photo_id: UUID, user: CurrentUser = Depends(require("moderator", "platform_admin")),
                  conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Publishes the processed WebP to the public media bucket (CDN)."""
    return photo_out(uploads.approve_photo(conn, user, photo_id), preview=False)


@router.post("/admin/photos/{photo_id}/reject", response_model=Photo, tags=["admin"])
def reject_photo(photo_id: UUID, body: RejectIn, user: CurrentUser = Depends(require("moderator", "platform_admin")),
                 conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Rejects with a reason and deletes the photo files."""
    if not body.reason.strip():
        raise ApiError(422, "validation_failed")
    return photo_out(uploads.reject_photo(conn, user, photo_id, body.reason), preview=False)
