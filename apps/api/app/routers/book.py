"""Income & expenses: the owner's money book (docs/adr/0032 §1, §6).

`book.read` (owner, warden): rows, balances, deposits held, bills, cash counts. `book.write` (owner, warden): add
income or an expense, count the cash, pay or skip a bill. `book.reverse` (owner): undo an entry with a reason.
`book.manage` (owner): categories, recurring expenses, opening balances. Reports and downloads: `reports.read`
(owner). Property data loads through `load_property` (404 for another operator); all-properties views use the
active operator. Every write, reversal and download is written to audit_log. Amounts are integer paise.
"""
from __future__ import annotations

import csv
import io
from datetime import date, datetime, timedelta
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field, model_validator

from app import book, datefmt, pdf
from app.auth import CurrentUser, active_operator, audit, load_property, require
from app.db import get_conn
from app.errors import ApiError
from app.idempotency import IdempotencyKey, Idempotent
from app.languages import Language
from app.money import rupees
from app.pagination import Page, PageParams, decode_cursor, make_page, page_params
from app.pdf_text import label
from app.uploads import attach_check

router = APIRouter(prefix="/book", tags=["book"])

Direction = Literal["in", "out"]
Method = Literal["cash", "upi", "bank", "card"]
Account = Literal["cash", "bank"]
Source = Literal["book", "rent", "booking_amount", "deposit_received", "deposit_deduction", "deposit_refund",
                 "gateway_fee"]
MAX_PAISE = 10_000_000_000  # ₹10 crore: a typo guard, far above any real entry


# --- models -------------------------------------------------------------------------------------------------

class BookCategory(BaseModel):
    id: UUID
    key: str | None = Field(description="Built-in category: words in @nivasgo/i18n (book.cat.<key>)")
    name: str | None = Field(description="The owner's own category, shown as typed")
    direction: Direction
    hidden: bool
    own: bool


class CategoryIn(BaseModel):
    direction: Direction
    name: str = Field(min_length=2, max_length=40)


class CategoryUpdateIn(BaseModel):
    hidden: bool


class BookRow(BaseModel):
    """One line of the book: an entry of the book itself, or rent-ledger money / a gateway booking amount linked
    to its source (receipt number, PY- or MI- reference). Only `source = book` rows open an entry."""
    source: Source
    source_id: str
    ref: str = Field(description="What a person reads: MB- (book), receipt number, PY- or MI- reference")
    property_id: UUID
    property: str
    entry_date: date
    direction: Direction
    amount_paise: int
    method: str
    account: Account
    category_id: UUID | None
    category_key: str | None
    category_name: str | None
    vendor: str | None
    note: str | None
    receipt_upload_id: UUID | None
    document_number: str | None
    payment_ref: str | None
    moves_balance: bool = Field(description="Changes cash or bank (a deposit deduction does not)")
    in_profit: bool = Field(description="Counts in profit (deposits received and refunded do not)")
    balance_after_paise: int | None = Field(
        default=None, description="This account's balance after the row (one property, rows from its opening on)")
    created_at: datetime


class BookPage(Page[BookRow]):
    pass


class EntryIn(BaseModel):
    property_id: UUID
    direction: Direction
    amount_paise: int = Field(gt=0, le=MAX_PAISE)
    method: Method
    category_id: UUID
    entry_date: date | None = Field(default=None, description="IST day; today when left out; never in the future")
    vendor: str | None = Field(default=None, max_length=80)
    note: str | None = Field(default=None, max_length=500)
    receipt_upload_id: UUID | None = Field(default=None, description="A completed receipt_photo upload")
    confirm_negative_cash: bool = Field(
        default=False, description="A cash expense that would take cash in hand below ₹0 is refused with "
                                   "book_cash_negative (counts.cash_would_be_paise) unless this is true")


class Reversal(BaseModel):
    ref: str
    reason: str
    at: datetime
    by: str | None


class BookEntry(BaseModel):
    id: UUID
    ref: str
    kind: Literal["entry", "reversal"]
    property_id: UUID
    property: str
    direction: Direction
    amount_paise: int
    method: Method
    category_id: UUID
    category_key: str | None
    category_name: str | None
    entry_date: date
    vendor: str | None
    note: str | None
    receipt_upload_id: UUID | None
    bill_id: UUID | None
    claim_ref: str | None = Field(default=None, description="EC- reference when the entry is an approved claim")
    staff_member: str | None = Field(default=None, description="Salary or advance: who it was paid to")
    staff_kind: Literal["salary", "advance"] | None = None
    recovered_paise: int = Field(default=0, description="Salary: the part of an advance held back")
    reverses_ref: str | None
    reason: str | None
    created_by: str | None
    created_at: datetime
    reversed: Reversal | None


class ReverseIn(BaseModel):
    reason: str = Field(min_length=5, max_length=300)


class AccountBalance(BaseModel):
    balance_paise: int
    opening_paise: int
    opening_as_of: date | None


class Totals(BaseModel):
    in_paise: int
    out_paise: int
    profit_paise: int = Field(description="In minus out; deposits are not counted")
    deposits_received_paise: int
    deposits_refunded_paise: int


class CashCount(BaseModel):
    id: UUID
    property_id: UUID
    counted_on: date
    counted_paise: int
    expected_paise: int
    difference_paise: int = Field(description="Counted minus expected; shown, never corrected")
    note: str | None
    by: str | None
    created_at: datetime


class BookSummary(BaseModel):
    property_id: UUID | None
    today: date
    cash: AccountBalance
    bank: AccountBalance
    deposits_held_paise: int = Field(description="Held for residents; not income")
    today_totals: Totals
    month_totals: Totals
    last_count: CashCount | None
    bills_open: int
    bills_open_paise: int
    month_salaries_paise: int = Field(
        default=0, description="Salaries paid this month (category salaries, entries that stand); part of month out")
    month_salaries_paid_on: date | None = Field(
        default=None, description="The last IST day this month a salary was paid; null when none was")


class OpeningIn(BaseModel):
    property_id: UUID
    account: Account
    amount_paise: int = Field(ge=-MAX_PAISE, le=MAX_PAISE)
    as_of: date = Field(description="The balance at the start of this IST day")


class BookOpening(BaseModel):
    id: UUID
    property_id: UUID
    account: Account
    amount_paise: int
    as_of: date
    by: str | None
    created_at: datetime
    current: bool = Field(description="The opening in use for this account now")


class CashCountIn(BaseModel):
    property_id: UUID
    counted_paise: int = Field(ge=0, le=MAX_PAISE)
    note: str | None = Field(default=None, max_length=300)


class RecurringIn(BaseModel):
    property_id: UUID
    category_id: UUID
    amount_paise: int = Field(gt=0, le=MAX_PAISE)
    method: Method
    vendor: str | None = Field(default=None, max_length=80)
    note: str | None = Field(default=None, max_length=300)
    frequency: Literal["monthly", "weekly"]
    day_of_month: int | None = Field(default=None, ge=1, le=31, description="Monthly: 29-31 mean the last day")
    weekday: int | None = Field(default=None, ge=1, le=7, description="Weekly: 1 = Monday")
    starts_on: date | None = None

    @model_validator(mode="after")
    def schedule(self) -> RecurringIn:
        if (self.frequency == "monthly") != (self.day_of_month is not None) or \
                (self.frequency == "weekly") != (self.weekday is not None):
            raise ValueError("Monthly needs day_of_month; weekly needs weekday")
        return self


class RecurringUpdateIn(BaseModel):
    amount_paise: int = Field(gt=0, le=MAX_PAISE)
    method: Method
    vendor: str | None = Field(default=None, max_length=80)
    note: str | None = Field(default=None, max_length=300)
    active: bool


class BookRecurring(BaseModel):
    id: UUID
    property_id: UUID
    property: str
    category_id: UUID
    category_key: str | None
    category_name: str | None
    amount_paise: int
    method: Method
    vendor: str | None
    note: str | None
    frequency: Literal["monthly", "weekly"]
    day_of_month: int | None
    weekday: int | None
    starts_on: date
    active: bool
    next_due: date | None
    staff_member_id: UUID | None = Field(description="A staff member's monthly salary posting (Staff), if it is one")


class BookBill(BaseModel):
    id: UUID
    recurring_id: UUID
    property_id: UUID
    property: str
    due_on: date
    amount_paise: int
    status: Literal["due", "paid", "skipped"]
    skip_reason: str | None
    category_key: str | None
    category_name: str | None
    vendor: str | None
    method: Method
    paid_ref: str | None
    done_at: datetime | None
    staff_member_id: UUID | None = Field(description="A salary bill: paying it writes this person's salary entry")


class BillPayIn(BaseModel):
    method: Method | None = Field(default=None, description="Left out: the recurring item's method")
    amount_paise: int | None = Field(default=None, gt=0, le=MAX_PAISE, description="Left out: the due amount")
    entry_date: date | None = None
    receipt_upload_id: UUID | None = None


class BillSkipIn(BaseModel):
    reason: str = Field(min_length=5, max_length=300)


class ReportCategory(BaseModel):
    direction: Direction
    category_id: UUID | None
    category_key: str | None
    category_name: str | None
    amount_paise: int
    entries: int
    in_profit: bool


class ReportProperty(BaseModel):
    property_id: UUID
    name: str
    in_paise: int
    out_paise: int
    profit_paise: int


class BookReport(BaseModel):
    start: date
    end: date
    property_id: UUID | None
    totals: Totals
    deposits_held_paise: int
    categories: list[ReportCategory]
    properties: list[ReportProperty]


# --- helpers ------------------------------------------------------------------------------------------------

def _properties(conn: psycopg.Connection, user: CurrentUser, property_id: UUID | None) -> list[UUID]:
    """One property (checked: 404 for another operator's) or every property of the active operator."""
    if property_id is not None:
        return [load_property(conn, user, property_id)["id"]]
    return [r["id"] for r in conn.execute("SELECT id FROM properties WHERE operator_id = %s ORDER BY name",
                                          (active_operator(user),)).fetchall()]


def _category(conn: psycopg.Connection, operator_id: UUID, category_id: UUID, direction: str | None = None) -> dict:
    c = conn.execute("SELECT * FROM book_categories WHERE id = %s AND (operator_id IS NULL OR operator_id = %s)",
                     (category_id, operator_id)).fetchone()
    if not c:
        raise ApiError(404, "book_category_not_found")
    if direction is not None and c["direction"] != direction:
        raise ApiError(422, "book_category_mismatch")
    return c


def _check_date(d: date | None) -> date:
    today = book.today_ist()
    d = d or today
    if d > today:
        raise ApiError(422, "book_date_in_future")
    return d


def _entry(conn: psycopg.Connection, entry_id: UUID) -> dict:
    row = conn.execute(
        """SELECT e.*, p.name AS property, c.key AS category_key, c.name AS category_name, u.name AS created_by_name,
                  o.ref AS reverses_ref, ec.ref AS claim_ref, sm.name AS staff_member,
                  ec.receipt_upload_id AS claim_receipt_upload_id
           FROM book_entries e JOIN properties p ON p.id = e.property_id
           JOIN book_categories c ON c.id = e.category_id LEFT JOIN users u ON u.id = e.created_by
           LEFT JOIN book_entries o ON o.id = e.reverses_id LEFT JOIN expense_claims ec ON ec.id = e.claim_id
           LEFT JOIN staff_members sm ON sm.id = e.staff_member_id WHERE e.id = %s""", (entry_id,)).fetchone()
    if not row:
        raise ApiError(404, "book_entry_not_found")
    rev = conn.execute(
        """SELECT r.ref, r.reason, r.created_at AS at, u.name AS by FROM book_entries r
           LEFT JOIN users u ON u.id = r.created_by WHERE r.reverses_id = %s""", (entry_id,)).fetchone()
    return {**row, "created_by": row["created_by_name"], "reversed": rev,
            "receipt_upload_id": row["receipt_upload_id"] or row["claim_receipt_upload_id"]}


def _load_entry(conn: psycopg.Connection, user: CurrentUser, entry_id: UUID) -> dict:
    row = _entry(conn, entry_id)
    load_property(conn, user, row["property_id"])  # another operator's: 404
    return row


def _insert_entry(conn: psycopg.Connection, user: CurrentUser, prop: dict, *, direction: str, amount_paise: int,
                  method: str, category_id: UUID, entry_date: date, vendor: str | None, note: str | None,
                  receipt_upload_id: UUID | None, bill_id: UUID | None = None, staff_member_id: UUID | None = None,
                  staff_kind: str | None = None, recovered_paise: int = 0, claim_id: UUID | None = None) -> dict:
    if receipt_upload_id is not None:
        attach_check(conn, receipt_upload_id, "receipt_photo", prop["id"])
    row = conn.execute(
        """INSERT INTO book_entries (operator_id, property_id, direction, amount_paise, method, category_id,
                                     entry_date, vendor, note, receipt_upload_id, bill_id, staff_member_id,
                                     staff_kind, recovered_paise, claim_id, created_by)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id, ref""",
        (prop["operator_id"], prop["id"], direction, amount_paise, method, category_id, entry_date,
         (vendor or "").strip() or None, (note or "").strip() or None, receipt_upload_id, bill_id, staff_member_id,
         staff_kind, recovered_paise, claim_id, user.id)).fetchone()
    audit(conn, user.id, "book.entry_add", "book_entry", str(row["id"]),
          {"ref": row["ref"], "direction": direction, "amount_paise": amount_paise, "bill_id": str(bill_id or "")})
    return row


def _count_row(row: dict) -> dict:
    return {**row, "difference_paise": int(row["counted_paise"] - row["expected_paise"])}


def _next_due(item: dict, today: date) -> date | None:
    if not item["active"]:
        return None
    for n in range(0, 62):
        d = today + timedelta(days=n)
        if book.falls_on(item, d):
            return d
    return None


# --- categories ---------------------------------------------------------------------------------------------

@router.get("/categories", response_model=list[BookCategory])
def list_book_categories(user: CurrentUser = Depends(require("book.read")),
                         conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Built-in categories (translated in the app) and the owner's own, money-in and money-out."""
    return conn.execute(
        """SELECT id, key, name, direction, hidden, operator_id IS NOT NULL AS own FROM book_categories
           WHERE operator_id IS NULL OR operator_id = %s ORDER BY direction, operator_id IS NOT NULL, sort, name""",
        (active_operator(user),)).fetchall()


@router.post("/categories", response_model=BookCategory, status_code=201)
def add_book_category(body: CategoryIn, user: CurrentUser = Depends(require("book.manage")),
                      conn: psycopg.Connection = Depends(get_conn, scope="function")):
    op = active_operator(user)
    name = " ".join(body.name.split())
    if len(name) < 2:
        raise ApiError(422, "validation_failed", "Name the category")
    if conn.execute("""SELECT 1 FROM book_categories WHERE operator_id = %s AND direction = %s
                       AND lower(trim(name)) = lower(%s)""", (op, body.direction, name)).fetchone():
        raise ApiError(409, "book_category_exists")
    row = conn.execute(
        """INSERT INTO book_categories (operator_id, name, direction, created_by) VALUES (%s, %s, %s, %s)
           RETURNING id, key, name, direction, hidden, true AS own""", (op, name, body.direction, user.id)).fetchone()
    audit(conn, user.id, "book.category_add", "book_category", str(row["id"]), {"direction": body.direction})
    return row


@router.put("/categories/{category_id}", response_model=BookCategory)
def update_book_category(category_id: UUID, body: CategoryUpdateIn, user: CurrentUser = Depends(require("book.manage")),
                         conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Hide or show one of the owner's own categories (a used category is never deleted)."""
    op = active_operator(user)
    row = conn.execute("""UPDATE book_categories SET hidden = %s WHERE id = %s AND operator_id = %s
                          RETURNING id, key, name, direction, hidden, true AS own""",
                       (body.hidden, category_id, op)).fetchone()
    if not row:
        raise ApiError(404, "book_category_not_found")
    audit(conn, user.id, "book.category_hide" if body.hidden else "book.category_show", "book_category",
          str(category_id))
    return row


# --- the book -----------------------------------------------------------------------------------------------

@router.get("/rows", response_model=BookPage)
def list_book_rows(property_id: UUID | None = None, start: date | None = Query(default=None),
                   end: date | None = Query(default=None), direction: Direction | None = None,
                   deposits: bool = Query(default=False, description="Only deposit movements"),
                   page: PageParams = Depends(page_params), user: CurrentUser = Depends(require("book.read")),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The book, newest first: one property (with each account's running balance) or all properties. Rent and
    deposits come from the rent ledger, never copies."""
    props = _properties(conn, user, property_id)
    after = decode_cursor(page.cursor, scope="book_rows")
    # Each row's "after" is book_balance at the row's own place in the book (migration 055): the same function as
    # Cash & bank and the cash counts, so the last row of a day always equals that day's balance.
    rows = conn.execute(
        """WITH page AS (
               SELECT m.*, p.name AS property FROM money_book m JOIN properties p ON p.id = m.property_id
               WHERE m.property_id = ANY(%(props)s)
                 AND (%(start)s::date IS NULL OR m.entry_date >= %(start)s)
                 AND (%(end)s::date IS NULL OR m.entry_date <= %(end)s)
                 AND (%(dir)s::text IS NULL OR m.direction = %(dir)s)
                 AND (NOT %(dep)s OR m.source IN ('deposit_received', 'deposit_deduction', 'deposit_refund'))
                 AND (%(a_d)s::date IS NULL OR (m.entry_date, m.created_at, m.source_id)
                                               < (%(a_d)s::date, %(a_c)s::timestamptz, %(a_i)s::text))
               ORDER BY m.entry_date DESC, m.created_at DESC, m.source_id DESC LIMIT %(n)s)
           SELECT page.*, CASE WHEN %(single)s AND page.moves_balance
                               THEN book_balance(ARRAY[page.property_id], page.account, page.entry_date,
                                                 page.created_at, page.source_id) END AS balance_after_paise
           FROM page ORDER BY entry_date DESC, created_at DESC, source_id DESC""",
        {"props": props, "single": property_id is not None, "start": start, "end": end,
         "dir": direction, "dep": deposits, "a_d": after[0] if after else None, "a_c": after[1] if after else None,
         "a_i": after[2] if after else None, "n": page.limit + 1}).fetchall()
    return make_page(rows, page.limit, scope="book_rows",
                     key=lambda r: [r["entry_date"].isoformat(), r["created_at"].isoformat(), r["source_id"]])


@router.post("/entries", response_model=BookEntry, status_code=201)
def add_book_entry(body: EntryIn, idempotency_key: IdempotencyKey = None,
                   user: CurrentUser = Depends(require("book.write")),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Income or an expense. Send an Idempotency-Key when the call may be repeated (the phone's offline queue)."""
    prop = load_property(conn, user, body.property_id)
    # The phone uploads the receipt again on each try, so its upload id is not part of "the same request".
    idem = Idempotent(conn, user, idempotency_key, "add_book_entry", body.model_dump(exclude={"receipt_upload_id"}))
    if (done := idem.replay()) is not None:
        return done
    _category(conn, prop["operator_id"], body.category_id, body.direction)
    entry_date = _check_date(body.entry_date)
    if body.direction == "out" and body.method == "cash" and not body.confirm_negative_cash:
        # Cash can't go below ₹0 without the person saying so: most often it was paid from the bank or UPI.
        would_be = book.cash_would_be(conn, prop["id"], entry_date, body.amount_paise)
        if would_be is not None and would_be < 0:
            raise ApiError(409, "book_cash_negative", counts={"cash_would_be_paise": would_be})
    row = _insert_entry(conn, user, prop, direction=body.direction, amount_paise=body.amount_paise,
                        method=body.method, category_id=body.category_id, entry_date=entry_date,
                        vendor=body.vendor, note=body.note, receipt_upload_id=body.receipt_upload_id)
    return idem.save(BookEntry.model_validate(_entry(conn, row["id"])).model_dump(mode="json"))


@router.get("/entries/{book_entry_id}", response_model=BookEntry)
def get_book_entry(book_entry_id: UUID, user: CurrentUser = Depends(require("book.read")),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    return _load_entry(conn, user, book_entry_id)


@router.post("/entries/{book_entry_id}/reverse", response_model=BookEntry, status_code=201)
def reverse_book_entry(book_entry_id: UUID, body: ReverseIn, user: CurrentUser = Depends(require("book.reverse")),
                       conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Undo an entry: a reversal row with the reason, once. The entry stays, marked reversed."""
    original = _load_entry(conn, user, book_entry_id)
    if original["kind"] == "reversal":
        raise ApiError(422, "reversal_of_reversal")
    if original["reversed"]:
        raise ApiError(409, "book_entry_reversed")
    row = conn.execute(
        """INSERT INTO book_entries (operator_id, property_id, kind, direction, amount_paise, method, category_id,
                                     entry_date, reverses_id, reason, created_by)
           SELECT operator_id, property_id, 'reversal', direction, amount_paise, method, category_id, entry_date,
                  id, %s, %s FROM book_entries WHERE id = %s RETURNING id, ref""",
        (body.reason.strip(), user.id, book_entry_id)).fetchone()
    audit(conn, user.id, "book.entry_reverse", "book_entry", str(book_entry_id),
          {"reason": body.reason.strip(), "reversal_ref": row["ref"]})
    return _entry(conn, book_entry_id)


# --- balances, cash counts, openings ------------------------------------------------------------------------

@router.get("/summary", response_model=BookSummary)
def book_summary(property_id: UUID | None = None, user: CurrentUser = Depends(require("book.read")),
                 conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Cash and bank balances, deposits held, today's and this month's totals, the last cash count, bills to pay."""
    props = _properties(conn, user, property_id)
    today = book.today_ist()
    bal = book.balances(conn, props, today)
    last = None
    if property_id is not None:
        last = conn.execute(
            f"""SELECT {book.COUNT_COLUMNS}, u.name AS by FROM cash_counts c LEFT JOIN users u ON u.id = c.created_by
               WHERE c.property_id = %s ORDER BY c.created_at DESC LIMIT 1""", (property_id,)).fetchone()
    bills = conn.execute("""SELECT count(*)::int AS n, coalesce(sum(amount_paise), 0)::bigint AS total FROM book_bills
                           WHERE property_id = ANY(%s) AND status = 'due' AND due_on <= %s""",
                        (props, today)).fetchone()
    salaries = conn.execute(
        """SELECT coalesce(sum(amount_paise), 0)::bigint AS total, max(entry_date) AS paid_on FROM money_book
           WHERE property_id = ANY(%s) AND direction = 'out' AND category_key = 'salaries'
             AND entry_date BETWEEN %s AND %s""", (props, *book.month_bounds(today))).fetchone()
    return {"property_id": property_id, "today": today, "cash": bal["cash"], "bank": bal["bank"],
            "month_salaries_paise": int(salaries["total"]), "month_salaries_paid_on": salaries["paid_on"],
            "deposits_held_paise": book.deposits_held(conn, props),
            "today_totals": book.totals(conn, props, today, today),
            "month_totals": book.totals(conn, props, *book.month_bounds(today)),
            "last_count": _count_row(last) if last else None, "bills_open": bills["n"],
            "bills_open_paise": int(bills["total"])}


@router.get("/cash-counts", response_model=list[CashCount])
def list_cash_counts(property_id: UUID, user: CurrentUser = Depends(require("book.read")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    load_property(conn, user, property_id)
    rows = conn.execute(
        f"""SELECT {book.COUNT_COLUMNS}, u.name AS by FROM cash_counts c LEFT JOIN users u ON u.id = c.created_by
           WHERE c.property_id = %s ORDER BY c.created_at DESC LIMIT 60""", (property_id,)).fetchall()
    return [_count_row(r) for r in rows]


@router.post("/cash-counts", response_model=CashCount, status_code=201)
def add_cash_count(body: CashCountIn, user: CurrentUser = Depends(require("book.write")),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """What is in the drawer now, next to what the book expects. The difference is kept, never auto-corrected."""
    prop = load_property(conn, user, body.property_id)
    today = book.today_ist()
    expected = book.cash_expected(conn, prop["id"], today, upto_at=conn.execute("SELECT now() AS t").fetchone()["t"])
    count_id = conn.execute(
        """INSERT INTO cash_counts (operator_id, property_id, counted_on, counted_paise, expected_paise, note,
                                   created_by)
           VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING id""",
        (prop["operator_id"], prop["id"], today, body.counted_paise, expected, (body.note or "").strip() or None,
         user.id)).fetchone()["id"]
    row = conn.execute(f"SELECT {book.COUNT_COLUMNS}, NULL::text AS by FROM cash_counts c WHERE c.id = %s",
                       (count_id,)).fetchone()
    row["by"] = user.name
    audit(conn, user.id, "book.cash_count", "cash_count", str(row["id"]),
          {"counted_paise": body.counted_paise, "expected_paise": expected})
    return _count_row(row)


@router.get("/openings", response_model=list[BookOpening])
def list_book_openings(property_id: UUID, user: CurrentUser = Depends(require("book.read")),
                       conn: psycopg.Connection = Depends(get_conn, scope="function")):
    load_property(conn, user, property_id)
    rows = conn.execute(
        """SELECT o.*, u.name AS by FROM book_openings o LEFT JOIN users u ON u.id = o.created_by
           WHERE o.property_id = %s ORDER BY o.account, o.as_of DESC, o.created_at DESC""", (property_id,)).fetchall()
    today, seen, out = book.today_ist(), set(), []
    for r in rows:
        current = r["account"] not in seen and r["as_of"] <= today
        if current:
            seen.add(r["account"])
        out.append({**r, "current": current})
    return out


@router.post("/openings", response_model=BookOpening, status_code=201)
def add_book_opening(body: OpeningIn, user: CurrentUser = Depends(require("book.manage")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """An opening balance for cash or bank. A newer one replaces older ones from its date (they stay on record)."""
    prop = load_property(conn, user, body.property_id)
    if body.as_of > book.today_ist():
        raise ApiError(422, "book_date_in_future")
    row = conn.execute(
        """INSERT INTO book_openings (operator_id, property_id, account, amount_paise, as_of, created_by)
           VALUES (%s, %s, %s, %s, %s, %s) RETURNING *""",
        (prop["operator_id"], prop["id"], body.account, body.amount_paise, body.as_of, user.id)).fetchone()
    audit(conn, user.id, "book.opening", "book_opening", str(row["id"]),
          {"account": body.account, "amount_paise": body.amount_paise, "as_of": body.as_of.isoformat()})
    return {**row, "by": user.name, "current": True}


# --- recurring expenses and bills ----------------------------------------------------------------------------

_RECURRING = """SELECT r.*, p.name AS property, c.key AS category_key, c.name AS category_name
                FROM book_recurring r JOIN properties p ON p.id = r.property_id
                JOIN book_categories c ON c.id = r.category_id"""


def _recurring(conn: psycopg.Connection, user: CurrentUser, recurring_id: UUID) -> dict:
    row = conn.execute(_RECURRING + " WHERE r.id = %s", (recurring_id,)).fetchone()
    if not row:
        raise ApiError(404, "book_recurring_not_found")
    load_property(conn, user, row["property_id"])
    return {**row, "next_due": _next_due(row, book.today_ist())}


@router.get("/recurring", response_model=list[BookRecurring])
def list_book_recurring(property_id: UUID | None = None, user: CurrentUser = Depends(require("book.read")),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    props = _properties(conn, user, property_id)
    today = book.today_ist()
    rows = conn.execute(_RECURRING + " WHERE r.property_id = ANY(%s) ORDER BY r.active DESC, p.name, r.created_at",
                        (props,)).fetchall()
    return [{**r, "next_due": _next_due(r, today)} for r in rows]


@router.post("/recurring", response_model=BookRecurring, status_code=201)
def add_book_recurring(body: RecurringIn, user: CurrentUser = Depends(require("book.manage")),
                       conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Salary on the 1st, internet, lease...: the worker posts each as a bill on its day."""
    prop = load_property(conn, user, body.property_id)
    _category(conn, prop["operator_id"], body.category_id, "out")
    row = conn.execute(
        """INSERT INTO book_recurring (operator_id, property_id, category_id, amount_paise, method, vendor, note,
                                       frequency, day_of_month, weekday, starts_on, created_by)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id""",
        (prop["operator_id"], prop["id"], body.category_id, body.amount_paise, body.method,
         (body.vendor or "").strip() or None, (body.note or "").strip() or None, body.frequency, body.day_of_month,
         body.weekday, body.starts_on or book.today_ist(), user.id)).fetchone()
    audit(conn, user.id, "book.recurring_add", "book_recurring", str(row["id"]),
          {"amount_paise": body.amount_paise, "frequency": body.frequency})
    return _recurring(conn, user, row["id"])


@router.put("/recurring/{recurring_id}", response_model=BookRecurring)
def update_book_recurring(recurring_id: UUID, body: RecurringUpdateIn,
                          user: CurrentUser = Depends(require("book.manage")),
                          conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Change the amount or method, or pause it. Bills already posted keep their amount."""
    old = _recurring(conn, user, recurring_id)
    conn.execute("""UPDATE book_recurring SET amount_paise = %s, method = %s, vendor = %s, note = %s, active = %s,
                        updated_at = now() WHERE id = %s""",
                 (body.amount_paise, body.method, (body.vendor or "").strip() or None,
                  (body.note or "").strip() or None, body.active, recurring_id))
    audit(conn, user.id, "book.recurring_update", "book_recurring", str(recurring_id),
          {"amount_paise": [old["amount_paise"], body.amount_paise], "active": [old["active"], body.active]})
    return _recurring(conn, user, recurring_id)


_BILLS = """SELECT d.*, p.name AS property, c.key AS category_key, c.name AS category_name, r.vendor, r.method,
                  r.category_id, r.staff_member_id, e.ref AS paid_ref
           FROM book_bills d JOIN book_recurring r ON r.id = d.recurring_id JOIN properties p ON p.id = d.property_id
           JOIN book_categories c ON c.id = r.category_id
           LEFT JOIN book_entries e ON e.bill_id = d.id AND e.kind = 'entry'"""


def _due(conn: psycopg.Connection, user: CurrentUser, bill_id: UUID) -> dict:
    row = conn.execute(_BILLS + " WHERE d.id = %s", (bill_id,)).fetchone()
    if not row:
        raise ApiError(404, "book_bill_not_found")
    load_property(conn, user, row["property_id"])
    return row


@router.get("/bills", response_model=list[BookBill])
def list_book_bills(property_id: UUID | None = None, status: Literal["due", "paid", "skipped", "all"] = "due",
                   user: CurrentUser = Depends(require("book.read")),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Expenses to pay (oldest first), or the last 60 paid or skipped."""
    props = _properties(conn, user, property_id)
    rows = conn.execute(_BILLS + " WHERE d.property_id = ANY(%s) AND (%s::text = 'all' OR d.status = %s)"
                        " ORDER BY d.due_on DESC LIMIT 60", (props, status, status)).fetchall()
    return sorted(rows, key=lambda r: r["due_on"]) if status == "due" else rows


@router.post("/bills/{bill_id}/pay", response_model=BookEntry, status_code=201)
def pay_book_bill(bill_id: UUID, body: BillPayIn, user: CurrentUser = Depends(require("book.write")),
                 conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Mark a bill paid: writes the expense entry (pointing at the due) and closes the due. A salary bill (a staff
    member's monthly salary posting) writes that person's salary entry, as paying them from Staff does."""
    due = _due(conn, user, bill_id)
    if due["status"] != "due":
        raise ApiError(409, "book_bill_closed")
    prop = load_property(conn, user, due["property_id"])
    salary = due["staff_member_id"] is not None
    if salary and not user.can("staff.manage", operator_id=prop["operator_id"]):
        raise ApiError(403, "forbidden")  # salaries are paid by the owner (staff.manage), as on Staff
    row = _insert_entry(conn, user, prop, direction="out",
                        amount_paise=body.amount_paise if body.amount_paise is not None else due["amount_paise"],
                        method=body.method or due["method"], category_id=due["category_id"],
                        entry_date=_check_date(body.entry_date), vendor=due["vendor"], note=None,
                        receipt_upload_id=body.receipt_upload_id, bill_id=bill_id,
                        staff_member_id=due["staff_member_id"], staff_kind="salary" if salary else None)
    conn.execute("UPDATE book_bills SET status = 'paid', done_by = %s, done_at = now() WHERE id = %s",
                 (user.id, bill_id))
    audit(conn, user.id, "book.bill_paid", "book_due", str(bill_id), {"entry_ref": row["ref"]})
    return _entry(conn, row["id"])


@router.post("/bills/{bill_id}/skip", response_model=BookBill)
def skip_book_bill(bill_id: UUID, body: BillSkipIn, user: CurrentUser = Depends(require("book.write")),
                  conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Not paying this one (with the reason). Nothing reaches the book."""
    due = _due(conn, user, bill_id)
    if due["status"] != "due":
        raise ApiError(409, "book_bill_closed")
    conn.execute("""UPDATE book_bills SET status = 'skipped', skip_reason = %s, done_by = %s, done_at = now()
                    WHERE id = %s""", (body.reason.strip(), user.id, bill_id))
    audit(conn, user.id, "book.bill_skipped", "book_due", str(bill_id), {"reason": body.reason.strip()})
    return _due(conn, user, bill_id)


# --- reports and downloads ----------------------------------------------------------------------------------

def _range(start: date | None, end: date | None) -> tuple[date, date]:
    today = book.today_ist()
    s, e = start or today.replace(day=1), end or today
    if e < s or (e - s).days > 731:
        raise ApiError(422, "validation_failed", "The range must run forwards and be at most two years")
    return s, e


@router.get("/report", response_model=BookReport)
def book_report(start: date | None = None, end: date | None = None, property_id: UUID | None = None,
                user: CurrentUser = Depends(require("reports.read")),
                conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Income, expenses and profit for a range (default: this month), per category and per property."""
    props = _properties(conn, user, property_id)
    s, e = _range(start, end)
    return {"start": s, "end": e, "property_id": property_id, "totals": book.totals(conn, props, s, e),
            "deposits_held_paise": book.deposits_held(conn, props),
            "categories": book.by_category(conn, props, s, e),
            "properties": [{**r, "profit_paise": int(r["in_paise"] - r["out_paise"])}
                           for r in book.by_property(conn, props, s, e)]}


def _export_rows(conn, user, start, end, property_id):
    props = _properties(conn, user, property_id)
    s, e = _range(start, end)
    return props, s, e, book.rows_between(conn, props, s, e)


def _detail(r: dict) -> str:
    return " · ".join(x for x in (r["vendor"], r["note"]) if x)


def _export_target(user: CurrentUser, property_id: UUID | None) -> tuple[str, str]:
    return ("property", str(property_id)) if property_id is not None else ("operator", str(active_operator(user)))


def _filename(kind: str, s: date, e: date) -> str:
    return f"income-expenses-{s.isoformat()}-to-{e.isoformat()}.{kind}"


@router.get("/export.csv", response_class=Response,
            responses={200: {"description": "CSV", "content": {"text/csv": {"schema": {"type": "string"}}}}})
def book_export_csv(start: date | None = None, end: date | None = None, property_id: UUID | None = None,
                    language: Literal["en", "te"] = "en", user: CurrentUser = Depends(require("reports.read")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Every row in the range, one per line, amounts in rupees with paise (for the accountant). Audited."""
    props, s, e, rows = _export_rows(conn, user, start, end, property_id)
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(["date", "reference", "property", "category", "direction", "amount_inr", "paid_by", "account",
                "paid_to_or_from", "note", "counts_in_profit", "receipt_number"])
    for r in rows:
        whole, part = divmod(int(r["amount_paise"]), 100)
        w.writerow([r["entry_date"].isoformat(), r["ref"], r["property"],
                    book.category_text(r["category_key"], r["category_name"], language), r["direction"],
                    f"{whole}.{part:02d}", book.method_text(r["method"], language), r["account"], r["vendor"] or "",
                    r["note"] or "", "yes" if r["in_profit"] else "no", r["document_number"] or ""])
    audit(conn, user.id, "export.money_book", *_export_target(user, property_id),
          {"format": "csv", "rows": len(rows), "start": s.isoformat(), "end": e.isoformat(),
           "properties": len(props)})
    return Response("﻿" + out.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{_filename("csv", s, e)}"',
                             "Cache-Control": "no-store"})


@router.get("/export.pdf", response_class=Response,
            responses={200: {"description": "PDF",
                             "content": {"application/pdf": {"schema": {"type": "string", "format": "binary"}}}}})
def book_export_pdf(start: date | None = None, end: date | None = None, property_id: UUID | None = None,
                    language: Language = "en", user: CurrentUser = Depends(require("reports.read")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The same rows as the CSV, with totals and profit (deposits not counted). Audited."""
    props, s, e, rows = _export_rows(conn, user, start, end, property_id)
    lang = language
    t = book.totals(conn, props, s, e)
    where = (load_property(conn, user, property_id)["name"] if property_id is not None
             else label("BOOK_ALL_PROPERTIES", lang))
    cols = [(label("BOOK_COL_DATE", lang), False), (label("BOOK_COL_REF", lang), False),
            (label("BOOK_COL_PROPERTY", lang), False), (label("BOOK_COL_CATEGORY", lang), False),
            (label("BOOK_COL_DETAIL", lang), False), (label("BOOK_COL_METHOD", lang), False),
            (label("BOOK_COL_IN", lang), True), (label("BOOK_COL_OUT", lang), True)]
    body = [[datefmt.full_day(r["entry_date"], lang), r["ref"], r["property"],
             book.category_text(r["category_key"], r["category_name"], lang), _detail(r),
             book.method_text(r["method"], lang), rupees(r["amount_paise"]) if r["direction"] == "in" else "",
             rupees(r["amount_paise"]) if r["direction"] == "out" else ""] for r in rows]
    # The human summary says a loss in words, never "-₹" (Srini, owner walk fixes 2026-12-07): "Spent more than
    # received" with the amount, plus "so far" while the range is still running. The CSV keeps the signed number.
    profit = int(t["profit_paise"])
    if profit < 0:
        what = "BOOK_SPENT_MORE_SO_FAR" if e >= book.today_ist() else "BOOK_SPENT_MORE"
        body.append(["", "", "", label(what, lang), label("BOOK_DEPOSIT_NOTE", lang), "", "", rupees(-profit)])
    else:
        body.append(["", "", "", label("BOOK_PROFIT", lang), label("BOOK_DEPOSIT_NOTE", lang), "", "",
                     rupees(profit)])
    data = pdf.table_pdf(
        title=f"{label('BOOK_TITLE', lang)} · {where}",
        subtitle=f"{datefmt.full_day(s, lang)} – {datefmt.full_day(e, lang)}", language=lang, columns=cols, rows=body,
        total=[label("TOTAL", lang), "", "", "", "", "", rupees(t["in_paise"]), rupees(t["out_paise"])],
        footer=label("BOOK_GENERATED", lang).format(when=f"{datefmt.full_day(datetime.now(book.IST), lang)}, "
                                                          f"{datefmt.clock(datetime.now(book.IST))}",
                                                     who=user.name or "NivasGo"))
    audit(conn, user.id, "export.money_book", *_export_target(user, property_id),
          {"format": "pdf", "rows": len(rows), "start": s.isoformat(), "end": e.isoformat(),
           "properties": len(props)})
    return Response(data, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{_filename("pdf", s, e)}"',
                             "Cache-Control": "no-store"})
