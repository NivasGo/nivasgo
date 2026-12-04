import csv
import io
from datetime import date, datetime
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.auth import CurrentUser, audit, load_property, require
from app.db import get_conn
from app.errors import ApiError
from app.idempotency import IdempotencyKey, Idempotent
from app.uploads import attach_check

router = APIRouter(tags=["compliance"])

DocType = Literal["police_registration", "trade_licence", "fssai", "fire_noc",
                  "building_approval", "labour_licence"]


class DocumentIn(BaseModel):
    doc_type: DocType
    doc_number: str
    issued_on: date
    expires_on: date | None = None
    upload_id: UUID = Field(description="A completed upload with purpose compliance_doc for this property")


class CctvCheckBody(BaseModel):
    cameras_total: int = Field(gt=0)
    cameras_working: int = Field(ge=0)
    upload_id: UUID = Field(description="A completed upload with purpose cctv_photo (photo of the DVR screen)")


class ComplianceDocument(BaseModel):
    id: UUID
    property_id: UUID
    doc_type: DocType
    doc_number: str
    issued_on: date
    expires_on: date | None
    upload_id: UUID | None = Field(description="Read the file via GET /v1/files/{upload_id}")
    verified_at: datetime | None
    rejected_at: datetime | None = None
    rejection_reason: str | None = Field(default=None, description="Why NivasGo rejected it (shown to the owner)")
    created_at: datetime


class CctvCheck(BaseModel):
    id: int
    property_id: UUID
    checked_at: datetime
    cameras_total: int
    cameras_working: int
    upload_id: UUID | None


class DocumentStatus(BaseModel):
    doc_type: DocType
    status: Literal["missing", "expired", "unverified", "expiring", "valid"]
    expires_on: date | None
    verified: bool
    rejection_reason: str | None = Field(
        description="The newest document of this type was rejected: why (upload a new one)")


class SafeStayBadge(BaseModel):
    property_id: UUID
    rules_version: str
    eligible: bool
    reasons: list[str] = Field(description="Why the badge is withheld, e.g. 'fire_noc:expired'")
    last_cctv_check: datetime | None


class LastCctvCheck(BaseModel):
    checked_at: datetime
    cameras_total: int
    cameras_working: int


class ComplianceStatus(BaseModel):
    documents: list[DocumentStatus]
    badge: SafeStayBadge | None
    last_cctv: LastCctvCheck | None = None


def _doc(row: dict) -> dict:
    return {k: row[k] for k in ComplianceDocument.model_fields} | {"doc_type": str(row["doc_type"])}


def _cctv(row: dict) -> dict:
    return {k: row[k] for k in CctvCheck.model_fields}


@router.post("/properties/{property_id}/compliance-documents", status_code=201, response_model=ComplianceDocument)
def add_document(property_id: UUID, body: DocumentIn, user: CurrentUser = Depends(require("compliance.manage")),
                 conn: psycopg.Connection = Depends(get_conn, scope="function")):
    load_property(conn, user, property_id)
    attach_check(conn, body.upload_id, "compliance_doc", property_id)
    return _doc(conn.execute(
        """INSERT INTO compliance_documents (property_id, doc_type, doc_number, issued_on, expires_on, upload_id)
           VALUES (%s, %s, %s, %s, %s, %s) RETURNING *""",
        (property_id, body.doc_type, body.doc_number, body.issued_on, body.expires_on, body.upload_id),
    ).fetchone())


@router.post("/admin/compliance-documents/{document_id}/verify", response_model=ComplianceDocument)
def verify_document(document_id: UUID, user: CurrentUser = Depends(require("compliance.verify")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Platform staff confirm they checked the original. Owners cannot self-verify."""
    row = conn.execute(
        """UPDATE compliance_documents SET verified_by = %s, verified_at = now()
           WHERE id = %s RETURNING *""", (user.id, document_id)).fetchone()
    if not row:
        raise ApiError(404, "document_not_found")
    audit(conn, user.id, "compliance.verify", "compliance_document", str(document_id))
    return _doc(row)


@router.post("/properties/{property_id}/cctv-checks", status_code=201, response_model=CctvCheck)
def add_cctv_check(property_id: UUID, body: CctvCheckBody, idempotency_key: IdempotencyKey = None,
                   user: CurrentUser = Depends(require("compliance.record")),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    load_property(conn, user, property_id)
    idem = Idempotent(conn, user, idempotency_key, "add_cctv_check", {"property_id": property_id, **body.model_dump()})
    if (done := idem.replay()) is not None:
        return done
    attach_check(conn, body.upload_id, "cctv_photo", property_id)
    return idem.save(_cctv(conn.execute(
        """INSERT INTO cctv_checks (property_id, cameras_total, cameras_working, upload_id)
           VALUES (%s, %s, %s, %s) RETURNING *""",
        (property_id, body.cameras_total, body.cameras_working, body.upload_id),
    ).fetchone()))


@router.get("/properties/{property_id}/compliance", response_model=ComplianceStatus)
def compliance(property_id: UUID, user: CurrentUser = Depends(require("compliance.read")),
               conn: psycopg.Connection = Depends(get_conn, scope="function")):
    load_property(conn, user, property_id)
    docs = conn.execute(
        """SELECT cs.doc_type::text AS doc_type, cs.status, cs.expires_on, cs.verified,
                  (SELECT d.rejection_reason FROM compliance_documents d
                   WHERE d.property_id = cs.property_id AND d.doc_type = cs.doc_type
                   ORDER BY d.created_at DESC LIMIT 1) AS rejection_reason
           FROM compliance_status cs WHERE cs.property_id = %s ORDER BY cs.doc_type""", (property_id,)).fetchall()
    badge = conn.execute("SELECT * FROM safe_stay_badge WHERE property_id = %s",
                         (property_id,)).fetchone()
    last_cctv = conn.execute(
        """SELECT checked_at, cameras_total, cameras_working FROM cctv_checks
           WHERE property_id = %s ORDER BY checked_at DESC LIMIT 1""", (property_id,)).fetchone()
    return {"documents": docs, "badge": badge, "last_cctv": last_cctv}


REGISTER_COLUMNS = [
    "room", "bed", "full_name", "gender", "phone", "id_type", "id_masked", "permanent_address",
    "occupation", "employer_or_institute", "emergency_contact_name", "emergency_contact_phone",
    "move_in_date", "police_verification",
]


@router.get(
    "/properties/{property_id}/exports/resident-register.csv",
    response_class=Response,
    responses={200: {"description": "CSV file (police register layout)",
                     "content": {"text/csv": {"schema": {"type": "string", "format": "binary"}}}}},
)
def resident_register(property_id: UUID, user: CurrentUser = Depends(require("residents.read")),
                      conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Current residents in a police-register layout. Every export is audit-logged.
    Confirm exact column order with the local police station's Form A before go-live."""
    prop = load_property(conn, user, property_id)
    rows = conn.execute(
        """SELECT r.label AS room, b.label AS bed, res.full_name, res.gender, res.phone,
                  res.id_type::text AS id_type, res.id_masked, res.permanent_address, res.occupation,
                  res.employer_or_institute, res.emergency_contact_name, res.emergency_contact_phone,
                  s.move_in_date, res.police_verification::text AS police_verification
           FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
           JOIN residents res ON res.id = s.resident_id
           WHERE r.property_id = %s AND s.move_out_date IS NULL ORDER BY r.label, b.label""",
        (property_id,),
    ).fetchall()
    audit(conn, user.id, "export.resident_register", "property", str(property_id),
          {"rows": len(rows)})
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=REGISTER_COLUMNS)
    writer.writeheader()
    writer.writerows(rows)
    filename = f"resident-register-{prop['name'].replace(' ', '_')}-{date.today()}.csv"
    return Response(buf.getvalue(), media_type="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="{filename}"'})
