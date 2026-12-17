"""Reviews from verified stays (docs/adr/0020): writing, moderation, owner replies, public list.

Who may review: the signed-in person whose phone is the resident's phone on a stay that lasted at
least 30 days (or ended), up to 12 months after moving out; one review per stay. Reviews are
published only after a moderator approves them. Readers see the author's first name and occupation,
never a phone, surname or room. Text with phone numbers, emails or links is refused.
"""
import re
from datetime import date, datetime, timedelta
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app import requests as rq
from app import resident_accounts
from app.auth import CurrentUser, audit, load_property, require
from app.db import get_conn
from app.errors import ApiError
from app.flags import require_flag
from app.pagination import Page, PageParams, decode_cursor, make_page, page_params
from app.uploads import public_photo_urls

router = APIRouter(tags=["reviews"])

MIN_DAYS = 30
WINDOW_AFTER_MOVE_OUT = timedelta(days=365)
# Phone numbers (Indian mobiles, with or without +91 and spaces), emails and links.
_CONTACT = re.compile(
    r"(?:\+?91[\s-]*)?[6-9](?:[\s-]*\d){9}|[\w.+-]+@[\w-]+\.[\w.]+|https?://|www\.", re.IGNORECASE)
DepositOutcome = Literal["full", "partial", "not_yet"]
Status = Literal["pending", "published", "rejected", "removed"]


def has_contact(text: str) -> bool:
    return bool(_CONTACT.search(text))


def _display(user: CurrentUser, s: dict) -> str:
    first = (user.name or s["full_name"]).split(" ")[0]
    return (f"{first} · {s['occupation']}" if s["occupation"] else first)[:60]


def _months(start: date, end: date) -> int:
    return max(1, (end.year - start.year) * 12 + end.month - start.month + (1 if end.day >= start.day else 0))


# --- tenant --------------------------------------------------------------------------------------

class ReviewableStay(BaseModel):
    stay_id: UUID
    property_id: UUID
    property: str
    slug: str
    stayed_from: date
    stayed_until: date | None
    food_included: bool
    author_display: str = Field(description="How the review will be signed (first name · occupation)")


_ELIGIBLE = """
    SELECT s.id AS stay_id, s.move_in_date, s.move_out_date, p.id AS property_id, p.name AS property, p.slug,
           p.food_included, res.full_name, res.occupation
    FROM stays s JOIN residents res ON res.id = s.resident_id JOIN beds b ON b.id = s.bed_id
    JOIN rooms r ON r.id = b.room_id JOIN properties p ON p.id = r.property_id
    WHERE """ + resident_accounts.mine(param="%(me)s") + """ AND res.anonymized_at IS NULL
      AND (s.move_out_date IS NOT NULL OR s.move_in_date <= current_date - %(min_days)s)
      AND (s.move_out_date IS NULL OR s.move_out_date >= current_date - %(window)s)
      AND NOT EXISTS (SELECT 1 FROM reviews rv WHERE rv.stay_id = s.id)
"""


def _eligible(conn, user: CurrentUser, stay_id: UUID | None = None) -> list[dict]:
    sql = _ELIGIBLE + (" AND s.id = %(stay)s" if stay_id else "") + " ORDER BY s.move_in_date DESC"
    return conn.execute(sql, {"me": user.id, "min_days": MIN_DAYS, "window": WINDOW_AFTER_MOVE_OUT.days,
                              "stay": stay_id}).fetchall()


@router.get("/me/reviewable-stays", response_model=list[ReviewableStay])
def reviewable_stays(user: CurrentUser = Depends(require("reviews.write")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Stays you can review now (you lived there 30+ days, or moved out in the last 12 months)."""
    return [{**r, "stayed_from": r["move_in_date"], "stayed_until": r["move_out_date"],
             "author_display": _display(user, r)} for r in _eligible(conn, user)]


class ReviewIn(BaseModel):
    stay_id: UUID
    safety: int = Field(ge=1, le=5)
    cleanliness: int = Field(ge=1, le=5)
    food: int | None = Field(default=None, ge=1, le=5, description="Required when the PG includes food")
    owner_warden: int = Field(ge=1, le=5)
    value: int = Field(ge=1, le=5)
    deposit_outcome: DepositOutcome | None = Field(default=None, description="Only after moving out")
    body: str = Field(min_length=20, max_length=2000)
    photo_ids: list[UUID] = Field(default_factory=list, max_length=4,
                                  description="Review photos uploaded by you (purpose review_photo)")


class ReviewPhoto(BaseModel):
    url: str | None
    status: Literal["pending", "approved", "rejected"]


class MyReview(BaseModel):
    id: UUID
    property: str
    slug: str
    status: Status
    moderation_reason: str | None
    overall: float
    body: str
    owner_reply: str | None
    created_at: datetime


@router.post("/reviews", status_code=201, response_model=MyReview)
def write_review(body: ReviewIn, user: CurrentUser = Depends(require("reviews.write")),
                 conn: psycopg.Connection = Depends(get_conn, scope="function")):
    require_flag(conn, "reviews.writing")
    rows = _eligible(conn, user, body.stay_id)
    if not rows:
        raise ApiError(403, "review_not_allowed")
    s = rows[0]
    if s["food_included"] != (body.food is not None):
        raise ApiError(422, "validation_failed", "Rate the food only when the PG includes food")
    if body.deposit_outcome and s["move_out_date"] is None:
        raise ApiError(422, "validation_failed", "Answer the deposit question after moving out")
    if has_contact(body.body):
        raise ApiError(422, "review_contains_contact")
    display = _display(user, s)
    end = s["move_out_date"] or date.today()
    review = conn.execute(
        """INSERT INTO reviews (stay_id, property_id, author_user_id, safety, cleanliness, food, owner_warden, value,
               deposit_outcome, body, author_display, stayed_months, stayed_until)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *""",
        (s["stay_id"], s["property_id"], user.id, body.safety, body.cleanliness, body.food, body.owner_warden,
         body.value, body.deposit_outcome, body.body.strip(), display, _months(s["move_in_date"], end),
         s["move_out_date"])).fetchone()
    if body.photo_ids:
        attached = conn.execute(
            """UPDATE photos SET review_id = %s
               WHERE id = ANY(%s) AND uploaded_by = %s AND purpose = 'review_photo'
                 AND property_id = %s AND review_id IS NULL""",
            (review["id"], body.photo_ids, user.id, s["property_id"])).rowcount
        if attached != len(set(body.photo_ids)):
            raise ApiError(422, "validation_failed", "Photos must be your own review photos for this PG")
    return {**review, "property": s["property"], "slug": s["slug"], "status": "pending"}


@router.get("/me/reviews", response_model=list[MyReview])
def my_reviews(user: CurrentUser = Depends(require("reviews.write")),
               conn: psycopg.Connection = Depends(get_conn, scope="function")):
    return conn.execute(
        """SELECT rv.*, rv.status::text AS status, p.name AS property, p.slug FROM reviews rv
           JOIN properties p ON p.id = rv.property_id WHERE rv.author_user_id = %s ORDER BY rv.created_at DESC""",
        (user.id,)).fetchall()


@router.delete("/reviews/{review_id}", status_code=204)
def delete_my_review(review_id: UUID, user: CurrentUser = Depends(require("reviews.write")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Withdraw your review (it disappears from the listing at once)."""
    cur = conn.execute(
        """UPDATE reviews SET status = 'removed', moderation_reason = 'Removed by the author'
           WHERE id = %s AND author_user_id = %s AND status <> 'removed'""", (review_id, user.id))
    if not cur.rowcount:
        raise ApiError(404, "review_not_found")
    audit(conn, user.id, "review.withdraw", "review", str(review_id))


# --- public --------------------------------------------------------------------------------------

class ReviewPhotoSizes(BaseModel):
    """An approved review photo with its resized copies (null when that copy does not exist: use url)."""
    url: str
    thumb_url: str | None
    card_url: str | None
    width: int


class PublicReview(BaseModel):
    """No personal data beyond the first name and occupation the author agreed to show."""
    id: UUID
    author_display: str
    stayed_months: int
    still_living_there: bool
    month: str = Field(description="YYYY-MM the review was written")
    overall: float
    safety: int
    cleanliness: int
    food: int | None
    owner_warden: int
    value: int
    body: str
    owner_reply: str | None
    owner_reply_at: datetime | None
    photos: list[str] = Field(description="The photos' full URLs; photo_sizes has the same photos with resized copies")
    photo_sizes: list[ReviewPhotoSizes]


class PublicReviewPage(Page[PublicReview]):
    pass


def _public(conn, rows: list[dict]) -> list[dict]:
    ids = [r["id"] for r in rows]
    photos: dict = {}
    for ph in conn.execute(
            """SELECT review_id, media_key, is_demo, has_variants, width FROM photos
               WHERE review_id = ANY(%s) AND status = 'approved' ORDER BY created_at""",
            (ids,)).fetchall() if ids else []:
        urls = public_photo_urls({"status": "approved", "media_key": ph["media_key"], "is_demo": ph["is_demo"],
                                  "has_variants": ph["has_variants"]})
        if urls["url"]:
            photos.setdefault(ph["review_id"], []).append(urls | {"width": ph["width"]})
    return [{**r, "still_living_there": r["stayed_until"] is None, "month": r["created_at"].strftime("%Y-%m"),
             "photos": [p["url"] for p in photos.get(r["id"], [])], "photo_sizes": photos.get(r["id"], [])}
            for r in rows]


@router.get("/public/listings/{slug}/reviews", response_model=PublicReviewPage, tags=["public"])
def listing_reviews(slug: str, page: PageParams = Depends(page_params),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    p = conn.execute("SELECT id FROM properties WHERE slug = %s AND listed", (slug,)).fetchone()
    if not p:
        raise ApiError(404, "listing_not_found")
    after = decode_cursor(page.cursor, scope="listing_reviews")
    rows = conn.execute(
        """SELECT id, author_display, stayed_months, stayed_until, overall, safety, cleanliness, food, owner_warden,
                  value, body, owner_reply, owner_reply_at, created_at
           FROM reviews WHERE property_id = %(p)s AND status = 'published'
             AND (%(a)s::timestamptz IS NULL OR (created_at, id) < (%(a)s, %(i)s::uuid))
           ORDER BY created_at DESC, id DESC LIMIT %(n)s""",
        {"p": p["id"], "a": after[0] if after else None, "i": after[1] if after else None,
         "n": page.limit + 1}).fetchall()
    out = make_page(rows, page.limit, scope="listing_reviews", key=lambda r: [r["created_at"].isoformat(),
                                                                              str(r["id"])])
    out["items"] = _public(conn, out["items"])
    return out


# --- owner ---------------------------------------------------------------------------------------

class OwnerReview(PublicReview):
    status: Status
    flagged_reason: str | None
    deposit_outcome: DepositOutcome | None


class OwnerReviewPage(Page[OwnerReview]):
    pass


@router.get("/properties/{property_id}/reviews", response_model=OwnerReviewPage)
def property_reviews(property_id: UUID, page: PageParams = Depends(page_params),
                     user: CurrentUser = Depends(require("reviews.read")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Published reviews of your PG (and ones you flagged), newest first."""
    load_property(conn, user, property_id)
    after = decode_cursor(page.cursor, scope="property_reviews")
    rows = conn.execute(
        """SELECT *, status::text AS status FROM reviews
           WHERE property_id = %(p)s AND (status = 'published' OR flagged_reason IS NOT NULL)
             AND status <> 'removed'
             AND (%(a)s::timestamptz IS NULL OR (created_at, id) < (%(a)s, %(i)s::uuid))
           ORDER BY created_at DESC, id DESC LIMIT %(n)s""",
        {"p": property_id, "a": after[0] if after else None, "i": after[1] if after else None,
         "n": page.limit + 1}).fetchall()
    out = make_page(rows, page.limit, scope="property_reviews", key=lambda r: [r["created_at"].isoformat(),
                                                                               str(r["id"])])
    out["items"] = _public(conn, out["items"])
    return out


def _owner_review(conn, user: CurrentUser, review_id: UUID) -> dict:
    row = conn.execute("SELECT * FROM reviews WHERE id = %s FOR UPDATE", (review_id,)).fetchone()
    if not row:
        raise ApiError(404, "review_not_found")
    load_property(conn, user, row["property_id"])  # 404 for other operators
    return row


class ReplyIn(BaseModel):
    text: str = Field(min_length=2, max_length=1000)


class FlagIn(BaseModel):
    reason: str = Field(min_length=10, max_length=300)


@router.put("/owner/reviews/{review_id}/reply", response_model=OwnerReview)
def reply_to_review(review_id: UUID, body: ReplyIn, user: CurrentUser = Depends(require("reviews.reply")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """One public reply per review (replacing it keeps the latest). No contact details."""
    row = _owner_review(conn, user, review_id)
    if row["status"] != "published":
        raise ApiError(409, "review_not_published")
    if has_contact(body.text):
        raise ApiError(422, "review_contains_contact")
    row = conn.execute(
        """UPDATE reviews SET owner_reply = %s, owner_reply_by = %s, owner_reply_at = now() WHERE id = %s
           RETURNING *, status::text AS status""", (body.text.strip(), user.id, review_id)).fetchone()
    audit(conn, user.id, "review.reply", "review", str(review_id))
    return _public(conn, [row])[0]


@router.post("/owner/reviews/{review_id}/flag", response_model=OwnerReview)
def flag_review(review_id: UUID, body: FlagIn, user: CurrentUser = Depends(require("reviews.reply")),
                conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Ask moderators to look again (false claims, personal data). The review stays up meanwhile."""
    _owner_review(conn, user, review_id)
    row = conn.execute("UPDATE reviews SET flagged_reason = %s WHERE id = %s RETURNING *, status::text AS status",
                       (body.reason.strip(), review_id)).fetchone()
    audit(conn, user.id, "review.flag", "review", str(review_id), {"reason": body.reason})
    return _public(conn, [row])[0]


# --- moderation ----------------------------------------------------------------------------------

class ModerationReview(OwnerReview):
    property: str
    created_at: datetime


class ModerationPage(Page[ModerationReview]):
    pass


@router.get("/admin/reviews", response_model=ModerationPage, tags=["admin"])
def review_queue(state: Literal["pending", "flagged"] = "pending", page: PageParams = Depends(page_params),
                 user: CurrentUser = Depends(require("reviews.moderate")),
                 conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Reviews waiting for a decision (oldest first), or published ones an owner flagged."""
    after = decode_cursor(page.cursor, scope=f"review_queue:{state}")
    cond = ("rv.status = 'pending'" if state == "pending"
            else "rv.flagged_reason IS NOT NULL AND rv.status = 'published'")
    rows = conn.execute(
        f"""SELECT rv.*, rv.status::text AS status, p.name AS property FROM reviews rv
            JOIN properties p ON p.id = rv.property_id
            WHERE {cond} AND (%(a)s::timestamptz IS NULL OR (rv.created_at, rv.id) > (%(a)s, %(i)s::uuid))
            ORDER BY rv.created_at, rv.id LIMIT %(n)s""",
        {"a": after[0] if after else None, "i": after[1] if after else None, "n": page.limit + 1}).fetchall()
    out = make_page(rows, page.limit, scope=f"review_queue:{state}",
                    key=lambda r: [r["created_at"].isoformat(), str(r["id"])])
    out["items"] = _public(conn, out["items"])
    return out


class DecisionIn(BaseModel):
    decision: Literal["publish", "reject", "remove", "keep"] = Field(
        description="publish a pending review; reject it; remove a published one; keep a flagged one up")
    reason: str | None = Field(default=None, max_length=300, description="Required to reject or remove; shown "
                                                                          "to the author")


@router.post("/admin/reviews/{review_id}/decision", response_model=ModerationReview, tags=["admin"])
def moderate_review(review_id: UUID, body: DecisionIn,
                    user: CurrentUser = Depends(require("reviews.moderate")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    row = conn.execute("SELECT * FROM reviews WHERE id = %s FOR UPDATE", (review_id,)).fetchone()
    if not row:
        raise ApiError(404, "review_not_found")
    allowed = {"publish": ("pending",), "reject": ("pending",), "remove": ("published",), "keep": ("published",)}
    if row["status"] not in allowed[body.decision]:
        raise ApiError(409, "review_wrong_state")
    if body.decision in ("reject", "remove") and len((body.reason or "").strip()) < 5:
        raise ApiError(422, "validation_failed", "Give the reason (shown to the author)")
    status = {"publish": "published", "reject": "rejected", "remove": "removed", "keep": "published"}[body.decision]
    row = conn.execute(
        """UPDATE reviews SET status = %s, moderation_reason = %s, moderated_by = %s, moderated_at = now(),
               flagged_reason = NULL WHERE id = %s RETURNING *, status::text AS status""",
        (status, (body.reason or "").strip() or None, user.id, review_id)).fetchone()
    p = conn.execute("SELECT name FROM properties WHERE id = %s", (row["property_id"],)).fetchone()
    if body.decision == "publish":
        rq._send(conn, row["author_user_id"], "review.published", {"property": p["name"]},
                 dedupe=f"review:{review_id}:published")
        rq.tell_owners(conn, row["property_id"], "review.new", {"property": p["name"]},
                       dedupe=f"review:{review_id}:owners")
    elif body.decision in ("reject", "remove"):
        rq._send(conn, row["author_user_id"], "review.rejected", {"property": p["name"], "reason": body.reason},
                 dedupe=f"review:{review_id}:{body.decision}")
    audit(conn, user.id, f"review.{body.decision}", "review", str(review_id), {"reason": body.reason})
    return {**_public(conn, [row])[0], "property": p["name"]}
