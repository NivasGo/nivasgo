"""Authority access (phase 9, docs/adr/0023): police and officials, read-only, jurisdiction-scoped.

authority_user (TOTP-verified, 30-minute idle timeout, via require()):
- Compliance for the hostels in their organisation's jurisdiction: documents, CCTV checks, the badge and
  bed totals. No resident information, ever, on these views. A watermarked PDF of the list.
- Requests for resident data: a legal reference, a purpose, one hostel register or one named person, and
  24 or 72 hours of access. Two different NivasGo platform admins approve (enforced in the database); the
  data is then readable (and exportable as a watermarked PDF) until the window ends. Read-only.
- Another organisation's request, or a hostel outside the jurisdiction, is a 404.

platform_admin: organisations and their localities, the approval queue (approve / reject / revoke).
Officers get their role through POST /role-grants (authority_user + authority_org_id).

Public: GET /transparency-reports, monthly counts with no personal data.

Every view, export and decision is written to audit_log.
"""
from datetime import date, datetime
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app import authority as au
from app import permissions as perm
from app.auth import CurrentUser, audit, require
from app.db import get_conn
from app.errors import ApiError
from app.languages import Language
from app.listings import PropertyKind
from app.pagination import Page, PageParams, decode_cursor, make_page, page_params
from app.security import ratelimit

router = APIRouter(prefix="/authority", tags=["authority"])
admin_router = APIRouter(prefix="/admin", tags=["admin"])
public_router = APIRouter(tags=["public"])


OrgKind = Literal["police", "municipal", "other"]
Purpose = Literal["missing_person", "investigation", "safety_inspection"]
Scope = Literal["person", "register"]
Status = Literal["requested", "approved", "rejected", "revoked", "expired"]
DocState = Literal["missing", "expired", "unverified", "expiring", "valid"]


# --- models -----------------------------------------------------------------------------------------

class LocalityRef(BaseModel):
    id: UUID
    name: str
    name_te: str | None


class AuthorityOrg(BaseModel):
    id: UUID
    name: str
    kind: OrgKind
    jurisdiction: str = Field(description="Display name of the area, e.g. 'Madhapur Zone'")
    city_slug: str | None
    active: bool
    localities: list[LocalityRef]


class AuthorityOverview(BaseModel):
    org: AuthorityOrg
    hostels: int
    police_registration_on_file: int
    cctv_problem: int = Field(description="Never checked, check overdue (7 days) or cameras not working")
    fire_noc_expired: int = Field(description="Fire NOC missing or expired")
    note: str = Field(description="No resident information is shown on these views")


class DocumentState(BaseModel):
    status: DocState
    expires_on: date | None


class CctvState(BaseModel):
    checked_at: datetime | None
    cameras_total: int | None
    cameras_working: int | None
    overdue: bool = Field(description="Never checked, or last check more than 7 days ago")


class AuthorityProperty(BaseModel):
    id: UUID
    name: str
    locality: str
    address: str
    gender_policy: Literal["boys", "girls", "coed"]
    kind: PropertyKind
    operator: str = Field(description="The business running the hostel")
    operator_phone: str = Field(description="The business contact number the operator registered")
    beds_total: int
    beds_occupied: int = Field(description="A total only: no resident information")
    police_registration: DocumentState
    fire_noc: DocumentState
    cctv: CctvState
    badge: Literal["active", "pending", "none"]
    badge_reasons: list[str]


class AuthorityPropertyPage(Page[AuthorityProperty]):
    pass


class RequestIn(BaseModel):
    scope: Scope
    property_id: UUID | None = Field(default=None, description="Required for 'register'; narrows 'person'")
    person_name: str | None = Field(default=None, min_length=3, max_length=120,
                                    description="'person' only: the full name as the hostel would have it")
    person_phone: str | None = Field(default=None, pattern=r"^\+91[6-9]\d{9}$", description="'person' only")
    purpose: Purpose
    legal_reference: str = Field(min_length=5, max_length=300,
                                 description="FIR / notice / case number and the provision relied on")
    access_hours: Literal[24, 72] = 72
    confidential: bool = Field(default=False, description="Don't tell the hostel owner (a reason is required)")
    confidential_reason: str | None = Field(default=None, max_length=300)
    follows_request_id: UUID | None = Field(
        default=None, description="An earlier request of your organisation this one narrows (e.g. several people "
                                  "matched the name; this one adds the mobile or the hostel)")


class AuthorityRequest(BaseModel):
    id: UUID
    reference: str = Field(description="REQ-<number>")
    scope: Scope
    property_id: UUID | None
    property: str | None
    locality: str | None
    person_name: str | None
    person_phone: str | None
    purpose: Purpose
    legal_reference: str
    access_hours: int
    confidential: bool
    status: Status
    approvals: int = Field(description="0, 1 or 2 (two are needed)")
    requested_at: datetime
    approved_at: datetime | None
    access_expires_at: datetime | None
    access_open: bool = Field(description="Approved and the window has not ended")
    closed_at: datetime | None
    close_reason: str | None = Field(description="Why it was rejected or revoked")
    follows_request_id: UUID | None
    follows_reference: str | None = Field(description="REQ-<number> of the request this one narrows")


class AuthorityRequestPage(Page[AuthorityRequest]):
    pass


class Approval(BaseModel):
    approver: str
    note: str | None
    approved_at: datetime


class AdminAuthorityRequest(AuthorityRequest):
    org: str
    org_kind: OrgKind
    requested_by: str = Field(description="The officer's name")
    confidential_reason: str | None
    approvers: list[Approval]
    current_matches: int | None = Field(
        description="People the request covers right now (number only); waiting and open requests")
    current_match_hostels: int | None = Field(description="Hostels those people stay in (number only)")


class AdminAuthorityRequestPage(Page[AdminAuthorityRequest]):
    pass


class AuthorityResidentRow(BaseModel):
    """Only the fields the request's purpose allows are present (see RequestResidents.fields). A safety
    inspection gets name, gender, room, bed, move-in date and police verification; never phone, address,
    ID, work or emergency contacts."""

    property: str
    locality: str
    room: str
    bed: str
    full_name: str
    gender: str
    move_in_date: date
    police_verification: str
    phone: str | None = None
    id_type: str | None = None
    id_masked: str | None = None
    permanent_address: str | None = None
    occupation: str | None = None
    employer_or_institute: str | None = None
    emergency_contact_name: str | None = None
    emergency_contact_phone: str | None = None
    move_out_date: date | None = None


ResidentField = Literal["full_name", "gender", "phone", "id_type", "id_masked", "permanent_address", "occupation",
                        "employer_or_institute", "emergency_contact_name", "emergency_contact_phone", "room", "bed",
                        "move_in_date", "move_out_date", "police_verification"]


class RequestResidents(BaseModel):
    request: AuthorityRequest
    residents: list[AuthorityResidentRow]
    matches: int = Field(description="Distinct people covered (0: nobody matches; the read is still recorded)")
    fields: list[ResidentField] = Field(description="The fields this request's purpose allows, in display order")
    notice: str = Field(description="Read-only, logged, for the stated purpose only")


class OrgIn(BaseModel):
    name: str = Field(min_length=3, max_length=120)
    kind: OrgKind
    jurisdiction: str = Field(min_length=3, max_length=120)
    city_slug: str
    locality_ids: list[UUID] = Field(min_length=1, max_length=200)


class LocalitiesIn(BaseModel):
    locality_ids: list[UUID] = Field(min_length=1, max_length=200)


class AdminAuthorityOrg(AuthorityOrg):
    officers: int = Field(description="People with an active authority_user grant for this organisation")
    created_at: datetime


class ApproveIn(BaseModel):
    note: str | None = Field(default=None, max_length=500)


class ReasonIn(BaseModel):
    reason: str = Field(min_length=5, max_length=300, description="Shown to the officer")


class TransparencyReport(BaseModel):
    month: date
    published_at: datetime
    data: au.TransparencyData


# --- helpers ----------------------------------------------------------------------------------------

def _org_id(user: CurrentUser) -> UUID:
    if user.scope != perm.AUTHORITY or len(user.org_ids) != 1:  # one organisation per officer (docs/adr/0023)
        raise ApiError(403, "forbidden")
    return next(iter(user.org_ids))


def _active_org(conn: psycopg.Connection, user: CurrentUser) -> dict:
    org = au.load_org(conn, _org_id(user))
    if not org["active"]:
        raise ApiError(403, "authority_org_inactive")
    return org


def _request_out(row: dict) -> dict:
    return row | {"reference": au.reference(row["number"]),
                  "follows_reference": au.reference(row["follows_number"]) if row.get("follows_number") else None}


# --- authority users ---------------------------------------------------------------------------------

@router.get("/overview", response_model=AuthorityOverview)
def authority_overview(user: CurrentUser = Depends(require("authority.read")),
                       conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Your organisation, its localities and the compliance totals for the hostels there."""
    org = _active_org(conn, user)
    counts = au.overview_counts(conn, org["id"])
    audit(conn, user.id, "authority.overview_view", "authority_org", str(org["id"]))
    return {"org": org, **counts, "note": au.NO_RESIDENT_DATA_NOTE}


@router.get("/properties", response_model=AuthorityPropertyPage)
def authority_properties(gender_policy: Literal["boys", "girls", "coed"] | None = None,
                         page: PageParams = Depends(page_params),
                         user: CurrentUser = Depends(require("authority.read")),
                         conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Hostels in your jurisdiction with their compliance (no resident information; occupancy as totals)."""
    org = _active_org(conn, user)
    scope = f"authority_properties:{gender_policy or 'all'}"
    after = decode_cursor(page.cursor, scope=scope)
    rows = au.compliance_rows(conn, org["id"], gender_policy=gender_policy, after=after, limit=page.limit + 1)
    audit(conn, user.id, "authority.properties_view", "authority_org", str(org["id"]),
          {"rows": min(len(rows), page.limit), "gender_policy": gender_policy})
    return make_page(rows, page.limit, scope=scope, key=lambda r: [r["name"], str(r["id"])])


@router.get("/properties/export.pdf", response_class=Response,
            responses={200: {"description": "Watermarked PDF of the compliance list",
                             "content": {"application/pdf": {"schema": {"type": "string", "format": "binary"}}}}})
def export_authority_properties(language: Language = "en",
                                gender_policy: Literal["boys", "girls", "coed"] | None = None,
                                user: CurrentUser = Depends(require("authority.read")),
                                conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The compliance list as a PDF, watermarked with your organisation, your name, the time and the export
    id (also in the X-Export-Id header). Recorded and audited."""
    org = _active_org(conn, user)
    ratelimit.hit(conn, "authority_export", str(user.id), au.EXPORTS_PER_HOUR)
    rows = au.compliance_rows(conn, org["id"], gender_policy=gender_policy, after=None, limit=5000)
    return au.compliance_pdf(conn, user, org, rows, language)


@router.post("/requests", status_code=201, response_model=AuthorityRequest)
def create_authority_request(body: RequestIn, user: CurrentUser = Depends(require("authority.request")),
                             conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Ask for resident data: one hostel's register or one named person, with a legal reference. Nothing is
    shown until two NivasGo officers approve; access then lasts 24 or 72 hours, read-only."""
    org = _active_org(conn, user)
    ratelimit.hit(conn, "authority_request", str(user.id), au.REQUESTS_PER_DAY)
    row = au.create_request(conn, user, org, body.model_dump())
    return _request_out(row)


@router.get("/requests", response_model=AuthorityRequestPage)
def list_authority_requests(page: PageParams = Depends(page_params),
                            user: CurrentUser = Depends(require("authority.request")),
                            conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Your organisation's requests, newest first."""
    org = _active_org(conn, user)
    after = decode_cursor(page.cursor, scope="authority_requests")
    rows = au.request_rows(conn, org_id=org["id"], after=after, limit=page.limit + 1)
    return make_page([_request_out(r) for r in rows], page.limit, scope="authority_requests",
                     key=lambda r: [r["requested_at"].isoformat(), str(r["id"])])


@router.get("/requests/{request_id}", response_model=AuthorityRequest)
def get_authority_request(request_id: UUID, user: CurrentUser = Depends(require("authority.request")),
                          conn: psycopg.Connection = Depends(get_conn, scope="function")):
    org = _active_org(conn, user)
    return _request_out(au.load_request(conn, request_id, org_id=org["id"]))


@router.get("/requests/{request_id}/residents", response_model=RequestResidents,
            response_model_exclude_unset=True)
def request_residents(request_id: UUID, user: CurrentUser = Depends(require("authority.residents")),
                      conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The resident data the approved request covers, while its window is open (else 409
    authority_access_closed), with only the fields its purpose allows. A request about one named person
    shows rows only when exactly one person matches: with more, 409 too_many_matches carries `counts`
    (matches, hostels) and nothing else; narrow it with a new request (follows_request_id) adding the mobile
    or the hostel. Every read is audited with the request; the hostel owner is told unless the request is
    confidential."""
    org = _active_org(conn, user)
    req = au.load_request(conn, request_id, org_id=org["id"])
    ratelimit.hit(conn, "authority_residents_view", str(user.id), au.VIEWS_PER_HOUR)
    shown = au.disclose(conn, user, req, via="view")
    return {"request": _request_out(req), "residents": shown["rows"], "matches": shown["matches"],
            "fields": shown["fields"], "notice": au.READ_ONLY_NOTICE}


@router.get("/requests/{request_id}/residents.pdf", response_class=Response,
            responses={200: {"description": "Watermarked PDF of the residents the request covers",
                             "content": {"application/pdf": {"schema": {"type": "string", "format": "binary"}}}}})
def export_request_residents(request_id: UUID, language: Language = "en",
                             user: CurrentUser = Depends(require("authority.residents")),
                             conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The same data as a PDF, watermarked with REQ-number, organisation, officer, time and export id (also in
    X-Export-Id). Only while the window is open. Recorded (sha256) and audited."""
    org = _active_org(conn, user)
    req = au.load_request(conn, request_id, org_id=org["id"])
    ratelimit.hit(conn, "authority_export", str(user.id), au.EXPORTS_PER_HOUR)
    shown = au.disclose(conn, user, req, via="export")
    return au.residents_pdf(conn, user, org, req, shown, language)


# --- platform admins ---------------------------------------------------------------------------------

@admin_router.get("/localities", response_model=list[LocalityRef])
def admin_localities(city: str, user: CurrentUser = Depends(require("authority.admin")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """A city's localities with their ids, for drawing an organisation's jurisdiction."""
    return conn.execute("SELECT id, name, name_te FROM localities WHERE city_slug = %s ORDER BY name",
                        (city,)).fetchall()


@admin_router.get("/authority-orgs", response_model=list[AdminAuthorityOrg])
def list_authority_orgs(user: CurrentUser = Depends(require("authority.admin")),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    return au.org_rows(conn)


@admin_router.post("/authority-orgs", status_code=201, response_model=AdminAuthorityOrg)
def create_authority_org(body: OrgIn, user: CurrentUser = Depends(require("authority.admin")),
                         conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """A police station, municipal body or other authority, with the localities it covers. Every other
    platform admin is emailed and it is audited. Officers are then given authority_user for it through
    POST /role-grants (verified government email + a verification note)."""
    return au.create_org(conn, user, body.model_dump())


@admin_router.put("/authority-orgs/{org_id}/localities", response_model=AdminAuthorityOrg)
def set_authority_localities(org_id: UUID, body: LocalitiesIn, user: CurrentUser = Depends(require("authority.admin")),
                             conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Replace the localities an organisation covers (audited with what was added and removed)."""
    return au.set_localities(conn, user, org_id, body.locality_ids)


@admin_router.get("/authority-requests", response_model=AdminAuthorityRequestPage)
def authority_request_queue(state: Literal["waiting", "open", "closed"] = "waiting",
                            page: PageParams = Depends(page_params),
                            user: CurrentUser = Depends(require("authority.admin")),
                            conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Waiting for approval (oldest first), open (access running) or closed (newest first)."""
    scope = f"authority_queue:{state}"
    after = decode_cursor(page.cursor, scope=scope)
    rows = au.admin_request_rows(conn, state=state, after=after, limit=page.limit + 1)
    audit(conn, user.id, "authority.queue_view", "authority_request", None,
          {"state": state, "rows": min(len(rows), page.limit)})
    return make_page([_request_out(r) for r in rows], page.limit, scope=scope,
                     key=lambda r: [r["requested_at"].isoformat(), str(r["id"])])


@admin_router.post("/authority-requests/{request_id}/approve", response_model=AdminAuthorityRequest)
def approve_authority_request(request_id: UUID, body: ApproveIn,
                              user: CurrentUser = Depends(require("authority.approve")),
                              conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """One of the two approvals. The second (by a different admin, never the requester) opens the window.
    409 authority_already_approved_by_you / authority_request_closed; 403 authority_approver_is_requester."""
    au.approve(conn, user, request_id, body.note)
    return _request_out(au.admin_request(conn, request_id))


@admin_router.post("/authority-requests/{request_id}/reject", response_model=AdminAuthorityRequest)
def reject_authority_request(request_id: UUID, body: ReasonIn, user: CurrentUser = Depends(require("authority.admin")),
                             conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Refuse a waiting request, with a reason the officer sees."""
    au.close(conn, user, request_id, "rejected", body.reason)
    return _request_out(au.admin_request(conn, request_id))


@admin_router.post("/authority-requests/{request_id}/revoke", response_model=AdminAuthorityRequest)
def revoke_authority_request(request_id: UUID, body: ReasonIn, user: CurrentUser = Depends(require("authority.admin")),
                             conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """End an approved request's access early, with a reason the officer sees."""
    au.close(conn, user, request_id, "revoked", body.reason)
    return _request_out(au.admin_request(conn, request_id))


# --- public -----------------------------------------------------------------------------------------

@public_router.get("/transparency-reports", response_model=list[TransparencyReport])
def transparency_reports(limit: int = Query(default=24, ge=1, le=120),
                         conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Monthly counts of authority requests and what was disclosed, newest first. No personal data and no
    case details. Published on the 1st for the month before."""
    return conn.execute("SELECT month, published_at, data FROM transparency_reports ORDER BY month DESC LIMIT %s",
                        (limit,)).fetchall()

