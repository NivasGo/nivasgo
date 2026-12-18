"""Complaints and maintenance (docs/adr/0032 §4, §6, §7; migration 052).

Residents (`complaints.raise`, own records): a person whose verified mobile is a resident's phone on a current
stay raises a complaint (category, description, optional photo) and follows its timeline; within 7 days of it
being resolved they may reopen it. Owners and wardens (`complaints.manage` with `residents.read`) see every
complaint of their operator, raise one for a resident, assign, update with a note and close. Staff
(`complaints.manage` only) see the complaints assigned to them with the room and bed, never the resident's
name, and may move them to In progress or Resolved. Every change is a complaint_events row and audit_log;
the resident is told by push and email, the owner and wardens when a complaint is raised (never SMS).
"""
from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field, field_validator

from app import book, resident_accounts
from app.auth import CurrentUser, active_operator, audit, load_property, load_stay, require
from app.config import settings
from app.db import get_conn
from app.errors import ApiError
from app.languages import message_language
from app.notifications.service import notify
from app.pagination import Page, PageParams, decode_cursor, make_page, page_params
from app.permissions import RESIDENTS_READ

router = APIRouter(prefix="/complaints", tags=["owner"])
me_router = APIRouter(prefix="/me/complaints", tags=["users"])

Category = Literal["water", "electricity", "plumbing", "furniture", "cleaning", "food", "internet", "safety", "other"]
Status = Literal["open", "assigned", "in_progress", "resolved", "closed", "reopened"]
OPEN = ("open", "assigned", "in_progress", "reopened")
REOPEN_DAYS = 7

# The book entry's note (an English record, like a typed note); the screens show the category in the reader's
# language from the complaint itself.
CATEGORY_WORDS = {"water": "Water", "electricity": "Electricity", "plumbing": "Plumbing", "furniture": "Furniture",
                  "cleaning": "Cleaning", "food": "Food", "internet": "Internet", "safety": "Safety",
                  "other": "Other"}

STATUS_WORDS = {
    "en": {"open": "Open", "assigned": "Assigned", "in_progress": "In progress", "resolved": "Resolved",
           "closed": "Closed", "reopened": "Reopened"},
    "te": {"open": "తెరిచి ఉంది", "assigned": "అప్పగించారు", "in_progress": "పని జరుగుతోంది",
           "resolved": "పరిష్కరించారు", "closed": "ముగిసింది", "reopened": "మళ్లీ తెరిచారు"},
    "hi": {"open": "खुली है", "assigned": "सौंपी गई", "in_progress": "काम जारी है", "resolved": "सुलझ गई",
           "closed": "बंद", "reopened": "फिर से खोली गई"},
}


def _clean(v: str) -> str:
    return " ".join(v.split())


# --- models ---------------------------------------------------------------------------------------------------

class ComplaintEvent(BaseModel):
    status: Status
    note: str | None
    by_role: Literal["resident", "owner", "warden", "staff", "system"]
    by_name: str | None = Field(description="Owners and wardens see who; residents and staff see the role only")
    at: datetime


class RepairCost(BaseModel):
    ref: str = Field(description="The money-book entry (MB- reference)")
    amount_paise: int
    entry_date: date
    vendor: str | None
    reversed: bool


class ComplaintPerson(BaseModel):
    id: UUID
    name: str | None
    role: Literal["owner", "warden", "staff"]


class Complaint(BaseModel):
    id: UUID
    ref: str = Field(description="CP- reference")
    property_id: UUID
    property_name: str
    room: str
    bed: str
    resident_first_name: str | None = Field(description="Owners and wardens only; never for staff")
    category: Category
    description: str
    status: Status
    assignee: ComplaintPerson | None
    has_photo: bool
    photo_upload_id: UUID | None = Field(description="Open with GET /v1/files/{id} (private, checked, audited)")
    created_at: datetime
    resolved_at: datetime | None
    open_days: int = Field(description="Whole days since it was raised (0 = today)")
    can_reopen: bool = Field(description="Residents: resolved or closed less than 7 days ago")
    events: list[ComplaintEvent] = []
    repair_costs: list[RepairCost] = Field(default=[], description="Owners and wardens: money-book expenses")


class ComplaintPage(Page[Complaint]):
    open_count: int = Field(description="Open complaints in scope (any page)")


class MyComplaints(BaseModel):
    items: list[Complaint]
    can_raise: bool = Field(description="You have a current stay")
    property_name: str | None = Field(description="Where a new complaint goes")


class ComplaintIn(BaseModel):
    category: Category
    description: str = Field(min_length=5, max_length=1000)
    photo_upload_id: UUID | None = None

    @field_validator("description")
    @classmethod
    def trimmed(cls, v: str) -> str:
        v = v.strip()
        if len(v) < 5:
            raise ValueError("Write at least 5 characters")
        return v


class ComplaintForResidentIn(ComplaintIn):
    stay_id: UUID


class AssignIn(BaseModel):
    assignee_id: UUID
    note: str | None = Field(default=None, max_length=500)


class UpdateIn(BaseModel):
    status: Literal["in_progress", "resolved", "closed"]
    note: str | None = Field(default=None, max_length=500)


class RepairCostIn(BaseModel):
    amount_paise: int = Field(gt=0, le=10_000_000_000)
    method: Literal["cash", "upi", "bank", "card"]
    vendor: str | None = Field(default=None, max_length=80)
    entry_date: date | None = Field(default=None, description="IST day; today when left out; never in the future")


class ReopenIn(BaseModel):
    note: str = Field(min_length=5, max_length=500, description="What is still wrong")


# --- reading ----------------------------------------------------------------------------------------------------

_SELECT = """
    SELECT c.*, p.name AS property_name, p.operator_id, r.label AS room, b.label AS bed,
           split_part(res.full_name, ' ', 1) AS first_name, res.id AS resident_id,
           u.name AS assignee_name,
           (SELECT g.role::text FROM role_grants g
            WHERE g.user_id = c.assignee_id AND g.operator_id = p.operator_id AND g.revoked_at IS NULL
              AND g.role IN ('owner', 'warden', 'staff')
            ORDER BY array_position(ARRAY['owner', 'warden', 'staff'], g.role::text) LIMIT 1) AS assignee_role,
           (now() AT TIME ZONE 'Asia/Kolkata')::date - (c.created_at AT TIME ZONE 'Asia/Kolkata')::date AS open_days
    FROM complaints c JOIN properties p ON p.id = c.property_id JOIN stays s ON s.id = c.stay_id
    JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id JOIN residents res ON res.id = s.resident_id
    LEFT JOIN users u ON u.id = c.assignee_id"""


def _full(user: CurrentUser, operator_id: UUID) -> bool:
    """Owners and wardens (resident data allowed); staff are not."""
    return user.can(RESIDENTS_READ, operator_id=operator_id)


def _events(conn: psycopg.Connection, complaint_id: UUID, names: bool) -> list[dict]:
    rows = conn.execute(
        """SELECT e.status, e.note, e.by_role, e.at, u.name AS by_name FROM complaint_events e
           LEFT JOIN users u ON u.id = e.by_user WHERE e.complaint_id = %s ORDER BY e.at, e.id""",
        (complaint_id,)).fetchall()
    return [{**r, "by_name": r["by_name"] if names and r["by_role"] != "resident" else None} for r in rows]


def _out(conn, row: dict, *, view: Literal["full", "staff", "resident"], events: bool = False) -> dict:
    assignee = None
    if row["assignee_id"]:
        assignee = {"id": row["assignee_id"], "role": row["assignee_role"] or "staff",
                    "name": row["assignee_name"] if view != "resident" else None}
    reopenable = (row["status"] in ("resolved", "closed") and row["resolved_at"] is not None
                  and row["resolved_at"] > datetime.now(row["resolved_at"].tzinfo) - timedelta(days=REOPEN_DAYS))
    return {**row, "assignee": assignee, "has_photo": row["photo_upload_id"] is not None,
            "photo_upload_id": row["photo_upload_id"],
            "resident_first_name": row["first_name"] if view == "full" else None,
            "can_reopen": view == "resident" and reopenable,
            "events": _events(conn, row["id"], names=view == "full") if events else [],
            "repair_costs": _repair_costs(conn, row["id"]) if events and view == "full" else []}


def _repair_costs(conn, complaint_id: UUID) -> list[dict]:
    return conn.execute(
        """SELECT e.ref, e.amount_paise, e.entry_date, e.vendor,
                  EXISTS (SELECT 1 FROM book_entries r WHERE r.reverses_id = e.id) AS reversed
           FROM book_entries e WHERE e.complaint_id = %s AND e.kind = 'entry' ORDER BY e.created_at""",
        (complaint_id,)).fetchall()


def _load(conn: psycopg.Connection, user: CurrentUser, complaint_id: UUID) -> dict:
    row = conn.execute(_SELECT + " WHERE c.id = %s", (complaint_id,)).fetchone()
    if row is None or row["operator_id"] not in user.operator_ids:
        raise ApiError(404, "complaint_not_found")
    if not _full(user, row["operator_id"]) and row["assignee_id"] != user.id:
        raise ApiError(404, "complaint_not_found")  # staff: only their own
    return row


def _role(user: CurrentUser, operator_id: UUID) -> str:
    """For the timeline: what the person is at this operator (owner > warden > staff)."""
    roles = {g.role for g in user.grants if g.operator_id == operator_id}
    return next(r for r in ("owner", "warden", "staff") if r in roles)


def _event(conn, complaint_id: UUID, status: str, user_id, by_role: str, note: str | None) -> None:
    conn.execute("""INSERT INTO complaint_events (complaint_id, status, note, by_user, by_role)
                    VALUES (%s, %s, %s, %s, %s)""", (complaint_id, status, note, user_id, by_role))


# --- messages (§7): push + email, never SMS ---------------------------------------------------------------------

def _tell_team(conn, row: dict) -> None:
    """A new complaint: the operator's owners and wardens, in their language."""
    people = conn.execute(
        """SELECT DISTINCT u.id, u.language, u.email, u.email_verified_at FROM role_grants g
           JOIN users u ON u.id = g.user_id
           WHERE g.operator_id = %s AND g.role IN ('owner', 'warden') AND g.revoked_at IS NULL AND u.active""",
        (row["operator_id"],)).fetchall()
    link = f"{settings.web_base_url}/owner/complaints/{row['id']}"
    for p in people:
        lang = message_language(p["language"])
        variables = {"ref": row["ref"], "property": row["property_name"], "room": row["room"], "link": link}
        if p["email"] and p["email_verified_at"]:
            notify(conn, event_key="complaint.raised", channels=["email_ses"], language=lang, variables=variables,
                   to_email=p["email"], user_id=p["id"], dedupe_key=f"complaint.raised:{row['id']}:{p['id']}:email")
        notify(conn, event_key="complaint.raised", channels=["push_expo"], language=lang,
               variables={"link": link}, user_id=p["id"],
               dedupe_key=f"complaint.raised:{row['id']}:{p['id']}:push")


def _tell_resident(conn, row: dict, status: str, event_no: int) -> None:
    """A change the resident should know about: to their account (ADR 0036 §8: invite-linked or verified mobile)."""
    who = resident_accounts.account_of(conn, row["resident_id"])
    if not who:
        return
    lang = message_language(who["language"])
    link = f"{settings.web_base_url}/complaints/{row['id']}"
    variables = {"ref": row["ref"], "status": STATUS_WORDS[lang][status], "link": link}
    key = f"complaint.updated:{row['id']}:{event_no}"
    if who["email"] and who["email_verified_at"]:
        notify(conn, event_key="complaint.updated", channels=["email_ses"], language=lang, variables=variables,
               to_email=who["email"], user_id=who["id"], dedupe_key=f"{key}:email")
    notify(conn, event_key="complaint.updated", channels=["push_expo"], language=lang, variables={"link": link},
           user_id=who["id"], dedupe_key=f"{key}:push")


def _event_count(conn, complaint_id: UUID) -> int:
    return conn.execute("SELECT count(*) AS n FROM complaint_events WHERE complaint_id = %s",
                        (complaint_id,)).fetchone()["n"]


def _check_photo(conn, user: CurrentUser, upload_id: UUID | None, property_id: UUID) -> None:
    if upload_id is None:
        return
    u = conn.execute("""SELECT purpose::text AS purpose, status, property_id, uploaded_by FROM uploads
                        WHERE id = %s""", (upload_id,)).fetchone()
    if not u or u["uploaded_by"] != user.id:
        raise ApiError(404, "upload_not_found")
    if u["purpose"] != "complaint_photo" or u["property_id"] != property_id:
        raise ApiError(422, "upload_purpose_mismatch")
    if u["status"] not in ("uploaded", "processed"):
        raise ApiError(409, "upload_wrong_state")


def _create(conn, user: CurrentUser, stay: dict, body: ComplaintIn, via: str, by_role: str) -> dict:
    _check_photo(conn, user, body.photo_upload_id, stay["property_id"])
    cid = conn.execute(
        """INSERT INTO complaints (property_id, stay_id, category, description, photo_upload_id, raised_by, raised_via)
           VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING id""",
        (stay["property_id"], stay["id"], body.category, body.description, body.photo_upload_id, user.id,
         via)).fetchone()["id"]
    _event(conn, cid, "open", user.id, by_role, None)
    audit(conn, user.id, "complaint.raise", "complaint", str(cid),
          {"property_id": str(stay["property_id"]), "category": body.category, "via": via})
    row = conn.execute(_SELECT + " WHERE c.id = %s", (cid,)).fetchone()
    _tell_team(conn, row)
    return row


# --- resident ---------------------------------------------------------------------------------------------------

def _current_stay(conn, user: CurrentUser) -> dict | None:
    """The caller's current stay as a resident (ADR 0036 §8, app/resident_accounts.py)."""
    return conn.execute(
        """SELECT s.id, r.property_id, p.name AS property_name FROM stays s
           JOIN residents res ON res.id = s.resident_id JOIN beds b ON b.id = s.bed_id
           JOIN rooms r ON r.id = b.room_id JOIN properties p ON p.id = r.property_id
           WHERE """ + resident_accounts.mine() + """ AND res.anonymized_at IS NULL AND s.move_out_date IS NULL
             AND s.move_in_date <= (now() AT TIME ZONE 'Asia/Kolkata')::date
           ORDER BY s.move_in_date DESC LIMIT 1""", (user.id,)).fetchone()


_MINE = " WHERE " + resident_accounts.mine() + " AND res.anonymized_at IS NULL"


@me_router.get("", response_model=MyComplaints)
def my_complaints(user: CurrentUser = Depends(require("complaints.raise")),
                  conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Your complaints (newest first, the last 50) and whether you can raise one now."""
    rows = conn.execute(_SELECT + _MINE + " ORDER BY c.created_at DESC LIMIT 50", (user.id,)).fetchall()
    stay = _current_stay(conn, user)
    return {"items": [_out(conn, r, view="resident") for r in rows], "can_raise": stay is not None,
            "property_name": stay["property_name"] if stay else None}


@me_router.get("/{complaint_id}", response_model=Complaint)
def my_complaint(complaint_id: UUID, user: CurrentUser = Depends(require("complaints.raise")),
                 conn: psycopg.Connection = Depends(get_conn, scope="function")):
    row = conn.execute(_SELECT + _MINE + " AND c.id = %s", (user.id, complaint_id)).fetchone()
    if not row:
        raise ApiError(404, "complaint_not_found")
    return _out(conn, row, view="resident", events=True)


@me_router.post("", response_model=Complaint, status_code=201)
def raise_complaint(body: ComplaintIn, user: CurrentUser = Depends(require("complaints.raise")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Raise a complaint about your current place to live. The owner and wardens are told."""
    stay = _current_stay(conn, user)
    if not stay:
        raise ApiError(409, "complaint_no_stay")
    row = _create(conn, user, stay, body, "resident", "resident")
    return _out(conn, row, view="resident", events=True)


@me_router.post("/{complaint_id}/reopen", response_model=Complaint)
def reopen_complaint(complaint_id: UUID, body: ReopenIn, user: CurrentUser = Depends(require("complaints.raise")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Not fixed after all: within 7 days of it being resolved."""
    row = conn.execute(_SELECT + _MINE + " AND c.id = %s FOR UPDATE OF c", (user.id, complaint_id)).fetchone()
    if not row:
        raise ApiError(404, "complaint_not_found")
    if not _out(conn, row, view="resident")["can_reopen"]:
        raise ApiError(409, "complaint_not_reopenable")
    conn.execute("""UPDATE complaints SET status = 'reopened', closed_at = NULL, resolved_at = NULL
                    WHERE id = %s""", (complaint_id,))
    _event(conn, complaint_id, "reopened", user.id, "resident", body.note.strip())
    audit(conn, user.id, "complaint.reopen", "complaint", str(complaint_id))
    fresh = conn.execute(_SELECT + " WHERE c.id = %s", (complaint_id,)).fetchone()
    _tell_team(conn, fresh)
    return _out(conn, fresh, view="resident", events=True)


# --- owner, warden, staff ----------------------------------------------------------------------------------------

@router.get("", response_model=ComplaintPage)
def list_complaints(state: Literal["open", "done"] = "open", property_id: UUID | None = None,
                    page: PageParams = Depends(page_params), user: CurrentUser = Depends(require("complaints.manage")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Open complaints oldest first (how long each has been open), or resolved and closed ones newest first.
    Staff see only those assigned to them, with the room and no names."""
    op = active_operator(user)
    if property_id is not None:
        load_property(conn, user, property_id)
    full = _full(user, op)
    after = decode_cursor(page.cursor, scope=f"complaints_{state}")
    base = ["p.operator_id = %(op)s", "(%(prop)s::uuid IS NULL OR c.property_id = %(prop)s)",
            "(%(full)s OR c.assignee_id = %(me)s)"]
    if state == "open":
        where = base + ["c.status IN ('open', 'assigned', 'in_progress', 'reopened')",
                        "(%(a0)s::timestamptz IS NULL OR (c.created_at, c.id) > (%(a0)s::timestamptz, %(a1)s::uuid))"]
        order = "c.created_at, c.id"
    else:
        where = base + ["c.status IN ('resolved', 'closed')",
                        "(%(a0)s::timestamptz IS NULL OR (c.created_at, c.id) < (%(a0)s::timestamptz, %(a1)s::uuid))"]
        order = "c.created_at DESC, c.id DESC"
    args = {"op": op, "prop": property_id, "full": full, "me": user.id, "a0": after[0] if after else None,
            "a1": after[1] if after else None, "n": page.limit + 1}
    rows = conn.execute(f"{_SELECT} WHERE {' AND '.join(where)} ORDER BY {order} LIMIT %(n)s",  # noqa: S608
                        args).fetchall()
    result = make_page(rows, page.limit, scope=f"complaints_{state}",
                       key=lambda r: [r["created_at"].isoformat(), str(r["id"])])
    result["items"] = [_out(conn, r, view="full" if full else "staff") for r in result["items"]]
    result["open_count"] = conn.execute(
        f"""SELECT count(*) AS n FROM complaints c JOIN properties p ON p.id = c.property_id
            WHERE {' AND '.join(base)} AND c.status IN ('open', 'assigned', 'in_progress', 'reopened')""",  # noqa: S608
        args).fetchone()["n"]
    return result


@router.get("/{complaint_id}", response_model=Complaint)
def get_complaint(complaint_id: UUID, user: CurrentUser = Depends(require("complaints.manage")),
                  conn: psycopg.Connection = Depends(get_conn, scope="function")):
    row = _load(conn, user, complaint_id)
    return _out(conn, row, view="full" if _full(user, row["operator_id"]) else "staff", events=True)


@router.post("", response_model=Complaint, status_code=201)
def raise_complaint_for_resident(body: ComplaintForResidentIn, user: CurrentUser = Depends(require("residents.manage")),
                                 conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """An owner or warden writes down a complaint a resident made in person or by phone."""
    stay = load_stay(conn, user, body.stay_id)
    if stay["move_out_date"] is not None:
        raise ApiError(409, "complaint_no_stay")
    if body.photo_upload_id is not None:
        raise ApiError(422, "upload_purpose_mismatch")  # photos come from the resident's own phone
    row = _create(conn, user, {"id": stay["id"], "property_id": stay["property_id"]}, body, "owner",
                  _role(user, stay["operator_id"]))
    return _out(conn, row, view="full", events=True)


@router.post("/{complaint_id}/assign", response_model=Complaint)
def assign_complaint(complaint_id: UUID, body: AssignIn, user: CurrentUser = Depends(require("complaints.manage")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    row = _load(conn, user, complaint_id)
    if not _full(user, row["operator_id"]):
        raise ApiError(403, "forbidden")
    if row["status"] not in OPEN:
        raise ApiError(409, "complaint_closed")
    ok = conn.execute("""SELECT 1 FROM role_grants WHERE user_id = %s AND operator_id = %s AND revoked_at IS NULL
                         AND role IN ('owner', 'warden', 'staff')""", (body.assignee_id, row["operator_id"])).fetchone()
    if not ok:
        raise ApiError(422, "complaint_assignee_invalid")
    status = "assigned" if row["status"] in ("open", "reopened", "assigned") else row["status"]
    conn.execute("UPDATE complaints SET assignee_id = %s, status = %s WHERE id = %s",
                 (body.assignee_id, status, complaint_id))
    note = body.note.strip() if body.note and body.note.strip() else None
    _event(conn, complaint_id, status, user.id, _role(user, row["operator_id"]), note)
    audit(conn, user.id, "complaint.assign", "complaint", str(complaint_id), {"status": status})
    fresh = _load(conn, user, complaint_id)
    _tell_resident(conn, fresh, status, _event_count(conn, complaint_id))
    return _out(conn, fresh, view="full", events=True)


@router.post("/{complaint_id}/update", response_model=Complaint)
def update_complaint(complaint_id: UUID, body: UpdateIn, user: CurrentUser = Depends(require("complaints.manage")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """In progress or Resolved (anyone it is assigned to, owners, wardens) or Closed (owners and wardens),
    with an optional note the resident sees."""
    row = _load(conn, user, complaint_id)
    full = _full(user, row["operator_id"])
    if body.status == "closed" and not full:
        raise ApiError(403, "forbidden")
    allowed = {"in_progress": OPEN, "resolved": OPEN, "closed": (*OPEN, "resolved")}[body.status]
    if row["status"] not in allowed:
        raise ApiError(409, "complaint_closed")
    if body.status == "in_progress" and row["assignee_id"] is None:
        conn.execute("UPDATE complaints SET assignee_id = %s WHERE id = %s", (user.id, complaint_id))
    conn.execute(
        """UPDATE complaints SET status = %(s)s,
               resolved_at = CASE WHEN %(s)s IN ('resolved', 'closed') THEN coalesce(resolved_at, now()) END,
               closed_at = CASE WHEN %(s)s = 'closed' THEN now() END
           WHERE id = %(id)s""", {"s": body.status, "id": complaint_id})
    note = body.note.strip() if body.note and body.note.strip() else None
    _event(conn, complaint_id, body.status, user.id, _role(user, row["operator_id"]), note)
    audit(conn, user.id, "complaint.update", "complaint", str(complaint_id), {"status": body.status})
    fresh = _load(conn, user, complaint_id)
    _tell_resident(conn, fresh, body.status, _event_count(conn, complaint_id))
    return _out(conn, fresh, view="full" if full else "staff", events=True)


@router.post("/{complaint_id}/repair-cost", response_model=Complaint, status_code=201)
def record_repair_cost(complaint_id: UUID, body: RepairCostIn, user: CurrentUser = Depends(require("book.write")),
                       conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """What fixing it cost: an expense in Income & expenses (category Repairs) that carries this complaint's
    reference. Corrections are reversals in the book, as for any entry."""
    row = _load(conn, user, complaint_id)
    today = book.today_ist()
    day = body.entry_date or today
    if day > today:
        raise ApiError(422, "book_date_in_future")
    repairs = conn.execute("SELECT id FROM book_categories WHERE operator_id IS NULL AND key = 'repairs'").fetchone()
    entry = conn.execute(
        """INSERT INTO book_entries (operator_id, property_id, direction, amount_paise, method, category_id,
                                     entry_date, vendor, note, complaint_id, created_by)
           VALUES (%s, %s, 'out', %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id, ref""",
        (row["operator_id"], row["property_id"], body.amount_paise, body.method, repairs["id"], day,
         (body.vendor or "").strip() or None, f"{row['ref']}: {CATEGORY_WORDS[row['category']]}", complaint_id,
         user.id)).fetchone()
    audit(conn, user.id, "book.entry_add", "book_entry", str(entry["id"]),
          {"ref": entry["ref"], "direction": "out", "amount_paise": body.amount_paise,
           "complaint_id": str(complaint_id)})
    return _out(conn, _load(conn, user, complaint_id), view="full", events=True)
