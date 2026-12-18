"""Staff and expense claims (docs/adr/0032 §2, §6, §7).

`staff.manage` (owner): the people on the payroll per property, their salary and advances (money-book entries in
the salaries category tagged with the person), advances outstanding per person. `expenses.submit` (owner, warden,
staff): an expense paid out of pocket, with a receipt photo, waiting for the owner; the submitter sees their own
claims and the reason when one is rejected. `expenses.approve` (owner): approve (writes the book entry) or reject
with a reason. Property data loads through `load_property` (404 for another operator); every change is audit-logged.
A staff member's phone is returned only to the owner (staff.manage) and never logged.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app import book
from app.auth import CurrentUser, active_operator, audit, load_property, require
from app.config import settings
from app.db import get_conn
from app.errors import ApiError
from app.idempotency import IdempotencyKey, Idempotent
from app.languages import message_language
from app.money import rupees
from app.notifications import notify
from app.pagination import Page, PageParams, decode_cursor, make_page, page_params
from app.routers.book import MAX_PAISE, Method, _check_date, _insert_entry
from app.uploads import attach_check

router = APIRouter(tags=["staff"])

Job = Literal["cook", "cleaner", "warden", "security", "other"]
StaffKind = Literal["salary", "advance"]
ClaimStatus = Literal["submitted", "approved", "rejected"]


# --- models -------------------------------------------------------------------------------------------------

class SalaryPosting(BaseModel):
    """Post salary as a bill each month (migration 060): a bill to pay on `day_of_month`, never paid on its own."""
    on: bool
    day_of_month: int = Field(description="29-31 mean the month's last day when it is shorter")
    method: Method
    next_due: date | None = Field(description="The day the next bill is posted, while on")


class StaffMember(BaseModel):
    id: UUID
    property_id: UUID
    property: str
    name: str
    job: Job
    salary_paise: int
    joined_on: date
    phone: str | None = Field(description="Shown only to the owner")
    active: bool
    advances_outstanding_paise: int = Field(description="Advances given minus what salaries recovered")
    last_salary_on: date | None
    user_id: UUID | None = Field(description="The warden or staff login linked to this person (Team), if any")
    login_name: str | None = Field(description="That login's name, shown only to the owner")
    salary_posting: SalaryPosting | None = Field(description="Null until the owner first turns it on")


class StaffLogin(BaseModel):
    """A warden or staff login of the operator (Team) that a staff member can be linked to."""
    user_id: UUID
    name: str | None
    role: Literal["warden", "staff"]


class StaffIn(BaseModel):
    property_id: UUID
    name: str = Field(min_length=2, max_length=80)
    job: Job
    salary_paise: int = Field(ge=0, le=MAX_PAISE)
    joined_on: date
    phone: str | None = Field(default=None, pattern=r"^\+91[6-9][0-9]{9}$")
    user_id: UUID | None = Field(default=None, description="A warden or staff login of this operator, or none")


class StaffUpdateIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    job: Job
    salary_paise: int = Field(ge=0, le=MAX_PAISE)
    phone: str | None = Field(default=None, pattern=r"^\+91[6-9][0-9]{9}$")
    active: bool
    user_id: UUID | None = Field(default=None, description="Sent: link this warden or staff login (null: none). "
                                                           "Left out: the link stays as it is")


class SalaryPostingIn(BaseModel):
    on: bool
    day_of_month: int = Field(default=1, ge=1, le=31, description="29-31 mean the month's last day when shorter")
    method: Method = Field(default="cash", description="How the salary is usually paid (the bill's default)")


class StaffPayment(BaseModel):
    id: UUID
    ref: str
    kind: StaffKind
    entry_date: date
    amount_paise: int
    recovered_paise: int
    method: str
    note: str | None
    reversed: bool


class StaffDetail(StaffMember):
    payments: list[StaffPayment]


class StaffPayIn(BaseModel):
    kind: StaffKind
    amount_paise: int = Field(gt=0, le=MAX_PAISE, description="What was handed over (salary: after any recovery)")
    recovered_paise: int = Field(default=0, ge=0, le=MAX_PAISE,
                                 description="Salary only: the part of an advance held back from this salary")
    method: Method = "cash"
    entry_date: date | None = None
    note: str | None = Field(default=None, max_length=300)


class ClaimCategory(BaseModel):
    id: UUID
    key: str | None
    name: str | None


class ClaimIn(BaseModel):
    property_id: UUID
    amount_paise: int = Field(gt=0, le=MAX_PAISE)
    category_id: UUID
    spent_on: date | None = None
    vendor: str | None = Field(default=None, max_length=80)
    note: str | None = Field(default=None, max_length=300)
    receipt_upload_id: UUID | None = None


class ExpenseClaim(BaseModel):
    id: UUID
    ref: str
    property_id: UUID
    property: str
    submitted_by: str | None
    mine: bool
    amount_paise: int
    category_id: UUID
    category_key: str | None
    category_name: str | None
    spent_on: date
    vendor: str | None
    note: str | None
    receipt_upload_id: UUID | None
    status: ClaimStatus
    reason: str | None
    decided_by: str | None
    decided_at: datetime | None
    entry_ref: str | None
    created_at: datetime


class ExpenseClaimPage(Page[ExpenseClaim]):
    pass


class ClaimApproveIn(BaseModel):
    method: Method = Field(default="cash", description="How the owner paid the person back")


class ClaimRejectIn(BaseModel):
    reason: str = Field(min_length=5, max_length=300)


# --- staff ------------------------------------------------------------------------------------------------------

_STAFF = """SELECT m.id, m.property_id, p.name AS property, m.name, m.job, m.salary_paise, m.joined_on, m.phone,
                   m.active, a.outstanding_paise AS advances_outstanding_paise,
                   (SELECT max(e.entry_date) FROM book_entries e WHERE e.staff_member_id = m.id
                      AND e.staff_kind = 'salary' AND e.kind = 'entry'
                      AND NOT EXISTS (SELECT 1 FROM book_entries r WHERE r.reverses_id = e.id)) AS last_salary_on,
                   m.user_id, lu.name AS login_name, m.operator_id,
                   sr.id AS posting_id, sr.active AS posting_on, sr.day_of_month AS posting_day,
                   sr.method AS posting_method, sr.starts_on AS posting_starts_on
            FROM staff_members m JOIN properties p ON p.id = m.property_id
            JOIN staff_advances a ON a.staff_member_id = m.id
            LEFT JOIN users lu ON lu.id = m.user_id
            LEFT JOIN book_recurring sr ON sr.staff_member_id = m.id"""


def _with_posting(row: dict) -> dict:
    """The salary posting as the API shows it, with the day the next bill is posted while it is on."""
    posting = None
    if row["posting_id"] is not None:
        next_due = None
        if row["posting_on"]:
            item = {"frequency": "monthly", "day_of_month": row["posting_day"], "starts_on": row["posting_starts_on"]}
            today = book.today_ist()
            next_due = next((today + timedelta(days=n) for n in range(0, 62)
                             if book.falls_on(item, today + timedelta(days=n))), None)
        posting = {"on": row["posting_on"], "day_of_month": row["posting_day"], "method": row["posting_method"],
                   "next_due": next_due}
    return {**row, "salary_posting": posting}


def _staff(conn: psycopg.Connection, user: CurrentUser, staff_member_id: UUID) -> dict:
    row = conn.execute(f"{_STAFF} WHERE m.id = %s", (staff_member_id,)).fetchone()
    if not row:
        raise ApiError(404, "staff_member_not_found")
    load_property(conn, user, row["property_id"])  # another operator's: 404
    return _with_posting(row)


def _check_login(conn: psycopg.Connection, operator_id: UUID, user_id: UUID | None) -> None:
    """Only a user with an active warden or staff grant for this operator (the database checks it too, 055)."""
    if user_id is None:
        return
    ok = conn.execute("""SELECT 1 FROM role_grants WHERE user_id = %s AND operator_id = %s AND revoked_at IS NULL
                         AND role IN ('warden', 'staff')""", (user_id, operator_id)).fetchone()
    if not ok:
        raise ApiError(422, "staff_login_invalid")


@router.get("/staff/logins", response_model=list[StaffLogin])
def list_staff_logins(user: CurrentUser = Depends(require("staff.manage")),
                      conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The operator's warden and staff logins (Team), to link a staff member to the person who logs in."""
    return conn.execute(
        """SELECT DISTINCT ON (u.id) u.id AS user_id, u.name, g.role::text AS role
           FROM role_grants g JOIN users u ON u.id = g.user_id
           WHERE g.operator_id = %s AND g.revoked_at IS NULL AND g.role IN ('warden', 'staff')
           ORDER BY u.id, array_position(ARRAY['warden', 'staff'], g.role::text)""",
        (active_operator(user),)).fetchall()


@router.get("/staff", response_model=list[StaffMember])
def list_staff(property_id: UUID | None = None, user: CurrentUser = Depends(require("staff.manage")),
               conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The people on the payroll (active first), with advances outstanding; one property or all of them."""
    if property_id is not None:
        load_property(conn, user, property_id)
    return [_with_posting(r) for r in conn.execute(
        f"""{_STAFF} WHERE m.operator_id = %s AND (%s::uuid IS NULL OR m.property_id = %s)
            ORDER BY m.active DESC, p.name, m.name""",
        (active_operator(user), property_id, property_id)).fetchall()]


@router.post("/staff", response_model=StaffMember, status_code=201)
def add_staff_member(body: StaffIn, user: CurrentUser = Depends(require("staff.manage")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    prop = load_property(conn, user, body.property_id)
    _check_login(conn, prop["operator_id"], body.user_id)
    row = conn.execute(
        """INSERT INTO staff_members (operator_id, property_id, name, job, salary_paise, joined_on, phone, user_id,
                                      created_by)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id""",
        (prop["operator_id"], prop["id"], body.name.strip(), body.job, body.salary_paise, body.joined_on, body.phone,
         body.user_id, user.id)).fetchone()
    audit(conn, user.id, "staff.add", "staff_member", str(row["id"]),
          {"job": body.job, "login_user_id": str(body.user_id) if body.user_id else None})
    return _staff(conn, user, row["id"])


@router.put("/staff/{staff_member_id}", response_model=StaffMember)
def update_staff_member(staff_member_id: UUID, body: StaffUpdateIn,
                        user: CurrentUser = Depends(require("staff.manage")),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Change the salary, job, phone or linked login, or mark the person as left (inactive). History stays."""
    member = _staff(conn, user, staff_member_id)
    link = "user_id" in body.model_fields_set
    login = body.user_id if link else member["user_id"]
    if link and login != member["user_id"]:
        _check_login(conn, member["operator_id"], login)
    conn.execute(
        """UPDATE staff_members SET name = %s, job = %s, salary_paise = %s, phone = %s, active = %s, user_id = %s
           WHERE id = %s""",
        (body.name.strip(), body.job, body.salary_paise, body.phone, body.active, login, staff_member_id))
    detail = {"job": body.job, "salary_paise": body.salary_paise, "active": body.active}
    if login != member["user_id"]:
        detail["login_user_id"] = str(login) if login else None
    audit(conn, user.id, "staff.update", "staff_member", str(staff_member_id), detail)
    if member["posting_id"] is not None and member["posting_on"]:
        # The posting follows the salary, and pauses when the person leaves or has no salary. Bills already posted
        # keep their amount.
        keep = body.active and body.salary_paise > 0
        conn.execute("""UPDATE book_recurring SET amount_paise = %s, vendor = %s, active = %s, updated_at = now()
                        WHERE id = %s""",
                     (body.salary_paise if keep else max(member["salary_paise"], 1), body.name.strip(), keep,
                      member["posting_id"]))
        if not keep:
            audit(conn, user.id, "staff.salary_posting", "staff_member", str(staff_member_id),
                  {"on": False, "why": "left" if not body.active else "no_salary"})
    return _staff(conn, user, staff_member_id)


@router.put("/staff/{staff_member_id}/salary-posting", response_model=StaffMember)
def set_salary_posting(staff_member_id: UUID, body: SalaryPostingIn,
                       user: CurrentUser = Depends(require("staff.manage")),
                       conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Post salary as a bill each month (off by default). On the day of the month the worker posts the monthly
    salary as a bill to pay; it is never paid on its own. Paying the bill writes the salary entry tagged with the
    person, dated the day it is paid. Turning it off stops new bills; bills already posted stay."""
    member = _staff(conn, user, staff_member_id)
    if body.on and (not member["active"] or member["salary_paise"] <= 0):
        raise ApiError(422, "staff_salary_missing")
    today = book.today_ist()
    if member["posting_id"] is None:
        if not body.on:
            return member
        salaries = conn.execute("SELECT id FROM book_categories WHERE operator_id IS NULL AND key = 'salaries'"
                                ).fetchone()["id"]
        conn.execute(
            """INSERT INTO book_recurring (operator_id, property_id, category_id, amount_paise, method, vendor,
                                           frequency, day_of_month, starts_on, staff_member_id, created_by)
               VALUES (%s, %s, %s, %s, %s, %s, 'monthly', %s, %s, %s, %s)""",
            (member["operator_id"], member["property_id"], salaries, member["salary_paise"], body.method,
             member["name"], body.day_of_month, today, staff_member_id, user.id))
    else:
        # Turned on again: it starts from today, so the days it was off are not posted afterwards.
        conn.execute(
            """UPDATE book_recurring SET active = %s, day_of_month = %s, method = %s, amount_paise = %s, vendor = %s,
                   starts_on = CASE WHEN %s AND NOT active THEN %s ELSE starts_on END, updated_at = now()
               WHERE id = %s""",
            (body.on, body.day_of_month, body.method, max(member["salary_paise"], 1), member["name"], body.on, today,
             member["posting_id"]))
    audit(conn, user.id, "staff.salary_posting", "staff_member", str(staff_member_id),
          {"on": body.on, "day_of_month": body.day_of_month, "method": body.method})
    return _staff(conn, user, staff_member_id)


@router.get("/staff/{staff_member_id}", response_model=StaffDetail)
def get_staff_member(staff_member_id: UUID, user: CurrentUser = Depends(require("staff.manage")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """One person with every salary and advance paid (reversed ones marked)."""
    row = _staff(conn, user, staff_member_id)
    payments = conn.execute(
        """SELECT e.id, e.ref, e.staff_kind AS kind, e.entry_date, e.amount_paise, e.recovered_paise, e.method,
                  e.note, EXISTS (SELECT 1 FROM book_entries r WHERE r.reverses_id = e.id) AS reversed
           FROM book_entries e WHERE e.staff_member_id = %s AND e.kind = 'entry'
           ORDER BY e.entry_date DESC, e.created_at DESC""", (staff_member_id,)).fetchall()
    return {**row, "payments": payments}


@router.post("/staff/{staff_member_id}/payments", response_model=StaffPayment, status_code=201)
def pay_staff_member(staff_member_id: UUID, body: StaffPayIn, user: CurrentUser = Depends(require("staff.manage")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Salary or an advance: an expense in the book (category salaries) tagged with the person. A salary may hold
    back part of an outstanding advance (`recovered_paise`, never more than is outstanding)."""
    member = _staff(conn, user, staff_member_id)
    if body.kind == "advance" and body.recovered_paise:
        raise ApiError(422, "validation_failed")
    if body.recovered_paise > member["advances_outstanding_paise"]:
        raise ApiError(422, "staff_recovery_too_large")
    prop = load_property(conn, user, member["property_id"])
    salaries = conn.execute("SELECT id FROM book_categories WHERE operator_id IS NULL AND key = 'salaries'"
                            ).fetchone()["id"]
    row = _insert_entry(conn, user, prop, direction="out", amount_paise=body.amount_paise, method=body.method,
                        category_id=salaries, entry_date=_check_date(body.entry_date), vendor=member["name"],
                        note=body.note, receipt_upload_id=None, staff_member_id=staff_member_id,
                        staff_kind=body.kind, recovered_paise=body.recovered_paise)
    audit(conn, user.id, f"staff.{body.kind}", "staff_member", str(staff_member_id),
          {"ref": row["ref"], "amount_paise": body.amount_paise, "recovered_paise": body.recovered_paise})
    return conn.execute(
        """SELECT id, ref, staff_kind AS kind, entry_date, amount_paise, recovered_paise, method, note,
                  false AS reversed FROM book_entries WHERE id = %s""", (row["id"],)).fetchone()


# --- expense claims ---------------------------------------------------------------------------------------------

_CLAIM = """SELECT c.id, c.ref, c.operator_id, c.property_id, p.name AS property, su.name AS submitted_by,
                   c.submitted_by = %(me)s AS mine, c.amount_paise, c.category_id, bc.key AS category_key,
                   bc.name AS category_name, c.spent_on, c.vendor, c.note, c.receipt_upload_id, c.status, c.reason,
                   du.name AS decided_by, c.decided_at, e.ref AS entry_ref, c.created_at
            FROM expense_claims c JOIN properties p ON p.id = c.property_id
            JOIN book_categories bc ON bc.id = c.category_id
            LEFT JOIN users su ON su.id = c.submitted_by LEFT JOIN users du ON du.id = c.decided_by
            LEFT JOIN book_entries e ON e.claim_id = c.id AND e.kind = 'entry'"""


def _claim(conn: psycopg.Connection, user: CurrentUser, claim_id: UUID) -> dict:
    row = conn.execute(f"{_CLAIM} WHERE c.id = %(id)s", {"me": user.id, "id": claim_id}).fetchone()
    if not row:
        raise ApiError(404, "expense_claim_not_found")
    load_property(conn, user, row["property_id"])  # another operator's: 404
    if not row["mine"] and not user.can("expenses.approve", operator_id=row["operator_id"]):
        raise ApiError(404, "expense_claim_not_found")  # someone else's claim: only the owner sees it
    return row


@router.get("/expense-claims/categories", response_model=list[ClaimCategory])
def list_claim_categories(user: CurrentUser = Depends(require("expenses.submit")),
                          conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Expense categories a claim can use (built-in and the owner's own, not hidden)."""
    return conn.execute(
        """SELECT id, key, name FROM book_categories WHERE direction = 'out' AND NOT hidden
             AND (operator_id IS NULL OR operator_id = %s) ORDER BY operator_id IS NOT NULL, sort, name""",
        (active_operator(user),)).fetchall()


@router.get("/expense-claims", response_model=ExpenseClaimPage)
def list_expense_claims(status: ClaimStatus | Literal["all"] = "all", property_id: UUID | None = None,
                        page: PageParams = Depends(page_params),
                        user: CurrentUser = Depends(require("expenses.submit")),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The owner sees every claim of the operator (one property, or all of them with the property on each row);
    staff and wardens see their own. Waiting ones first, then newest first; cursor pagination."""
    if property_id is not None:
        load_property(conn, user, property_id)
    everyone = user.can("expenses.approve", operator_id=active_operator(user))
    after = decode_cursor(page.cursor, scope="expense_claims")
    if after is not None and (len(after) != 3 or after[0] not in (0, 1)):
        raise ApiError(422, "validation_failed", "Invalid cursor")
    rows = conn.execute(
        f"""{_CLAIM} WHERE c.operator_id = %(op)s AND (%(everyone)s OR c.submitted_by = %(me)s)
              AND (%(status)s::text = 'all' OR c.status = %(status)s)
              AND (%(prop)s::uuid IS NULL OR c.property_id = %(prop)s)
              AND (%(r)s::int IS NULL OR (c.status <> 'submitted')::int > %(r)s
                   OR ((c.status <> 'submitted')::int = %(r)s
                       AND (c.created_at, c.id) < (%(t)s::timestamptz, %(i)s::uuid)))
            ORDER BY (c.status <> 'submitted')::int, c.created_at DESC, c.id DESC LIMIT %(n)s""",
        {"me": user.id, "op": active_operator(user), "everyone": everyone, "status": status, "prop": property_id,
         "r": after[0] if after else None, "t": after[1] if after else None, "i": after[2] if after else None,
         "n": page.limit + 1}).fetchall()
    return make_page(rows, page.limit, scope="expense_claims",
                     key=lambda r: [int(r["status"] != "submitted"), r["created_at"].isoformat(), str(r["id"])])


@router.post("/expense-claims", response_model=ExpenseClaim, status_code=201)
def submit_expense_claim(body: ClaimIn, idempotency_key: IdempotencyKey = None,
                         user: CurrentUser = Depends(require("expenses.submit")),
                         conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """An expense paid out of pocket, for the owner to approve. Nothing reaches the book until then. Send an
    Idempotency-Key from the phone's offline queue (the receipt upload id is not part of the request match)."""
    prop = load_property(conn, user, body.property_id)
    idem = Idempotent(conn, user, idempotency_key, "submit_expense_claim",
                      body.model_dump(exclude={"receipt_upload_id"}))
    if (done := idem.replay()) is not None:
        return done
    cat = conn.execute(
        """SELECT id FROM book_categories WHERE id = %s AND direction = 'out' AND NOT hidden
             AND (operator_id IS NULL OR operator_id = %s)""", (body.category_id, prop["operator_id"])).fetchone()
    if not cat:
        raise ApiError(422, "book_category_mismatch")
    if body.receipt_upload_id is not None:
        attach_check(conn, body.receipt_upload_id, "claim_photo", prop["id"])
    row = conn.execute(
        """INSERT INTO expense_claims (operator_id, property_id, submitted_by, amount_paise, category_id, spent_on,
                                       vendor, note, receipt_upload_id)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id, ref""",
        (prop["operator_id"], prop["id"], user.id, body.amount_paise, body.category_id, _check_date(body.spent_on),
         (body.vendor or "").strip() or None, (body.note or "").strip() or None, body.receipt_upload_id)).fetchone()
    audit(conn, user.id, "expense_claim.submit", "expense_claim", str(row["id"]),
          {"ref": row["ref"], "amount_paise": body.amount_paise})
    _tell_owner(conn, prop, row["ref"], body.amount_paise)
    return idem.save(ExpenseClaim.model_validate(_claim(conn, user, row["id"])).model_dump(mode="json"))


@router.post("/expense-claims/{claim_id}/approve", response_model=ExpenseClaim)
def approve_expense_claim(claim_id: UUID, body: ClaimApproveIn,
                          user: CurrentUser = Depends(require("expenses.approve")),
                          conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Approve: the expense goes into the book (MB- entry pointing at the claim) on the day it was spent."""
    claim = _claim(conn, user, claim_id)
    if claim["status"] != "submitted":
        raise ApiError(409, "expense_claim_decided")
    prop = load_property(conn, user, claim["property_id"])
    conn.execute("UPDATE expense_claims SET status = 'approved', decided_by = %s, decided_at = now() WHERE id = %s",
                 (user.id, claim_id))
    row = _insert_entry(conn, user, prop, direction="out", amount_paise=claim["amount_paise"], method=body.method,
                        category_id=claim["category_id"], entry_date=claim["spent_on"], vendor=claim["vendor"],
                        note=claim["note"], receipt_upload_id=None, claim_id=claim_id)
    audit(conn, user.id, "expense_claim.approve", "expense_claim", str(claim_id), {"entry_ref": row["ref"]})
    _tell_submitter(conn, claim_id, approved=True)
    return _claim(conn, user, claim_id)


@router.post("/expense-claims/{claim_id}/reject", response_model=ExpenseClaim)
def reject_expense_claim(claim_id: UUID, body: ClaimRejectIn, user: CurrentUser = Depends(require("expenses.approve")),
                         conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Reject with a reason (at least 5 characters) that the person who submitted it sees."""
    claim = _claim(conn, user, claim_id)
    if claim["status"] != "submitted":
        raise ApiError(409, "expense_claim_decided")
    conn.execute(
        """UPDATE expense_claims SET status = 'rejected', reason = %s, decided_by = %s, decided_at = now()
           WHERE id = %s""", (body.reason.strip(), user.id, claim_id))
    audit(conn, user.id, "expense_claim.reject", "expense_claim", str(claim_id), {})
    _tell_submitter(conn, claim_id, approved=False)
    return _claim(conn, user, claim_id)


# --- messages (docs/adr/0032 §7): push, and email when the address is verified; never SMS ------------------------

def _send(conn: psycopg.Connection, who: dict, event: str, variables: dict, dedupe: str) -> None:
    lang = message_language(who["language"])
    if who["email"] and who["email_verified_at"]:
        notify(conn, event_key=event, channels=["email_ses"], language=lang, variables=variables,
               to_email=who["email"], user_id=who["id"], dedupe_key=f"{dedupe}:email")
    notify(conn, event_key=event, channels=["push_expo"], language=lang, variables={"link": variables["link"]},
           user_id=who["id"], dedupe_key=f"{dedupe}:push")


def _tell_owner(conn: psycopg.Connection, prop: dict, ref: str, amount_paise: int) -> None:
    who = book._owner_contact(conn, prop["operator_id"])
    if who:
        _send(conn, who, "expense.claim_submitted",
              {"ref": ref, "amount": rupees(amount_paise), "property": prop["name"],
               "link": f"{settings.web_base_url}/owner/book/claims"}, f"expense.claim_submitted:{ref}")


def _tell_submitter(conn: psycopg.Connection, claim_id: UUID, *, approved: bool) -> None:
    c = conn.execute(
        """SELECT c.ref, c.amount_paise, c.reason, u.id, u.language, u.email, u.email_verified_at FROM expense_claims c
           JOIN users u ON u.id = c.submitted_by WHERE c.id = %s AND u.active""", (claim_id,)).fetchone()
    if not c:
        return
    event = "expense.claim_approved" if approved else "expense.claim_rejected"
    variables = {"ref": c["ref"], "amount": rupees(c["amount_paise"]), "link": f"{settings.web_base_url}/owner"}
    if not approved:
        variables["reason"] = c["reason"]
    _send(conn, c, event, variables, f"{event}:{c['ref']}")
