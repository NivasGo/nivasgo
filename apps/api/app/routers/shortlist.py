"""The signed-in person's shortlist of listings. Private to that person."""
from datetime import datetime
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app import listings
from app.auth import CurrentUser, require_authenticated
from app.db import get_conn
from app.errors import ApiError
from app.pagination import Page, PageParams, decode_cursor, make_page, page_params
from app.routers.public import ListingCard

router = APIRouter(prefix="/me/shortlist", tags=["shortlist"])


class ShortlistItem(BaseModel):
    property_id: UUID
    added_at: datetime
    listed: bool = Field(description="False when the owner has hidden the listing")
    fresh: bool = Field(description="Availability confirmed within the freshness window")
    listing: ListingCard


class ShortlistPage(Page[ShortlistItem]):
    pass


class ShortlistIds(BaseModel):
    property_ids: list[UUID]


class ShortlistChange(BaseModel):
    property_id: UUID
    shortlisted: bool


@router.get("", response_model=ShortlistPage)
def list_shortlist(page: PageParams = Depends(page_params), user: CurrentUser = Depends(require_authenticated),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Newest first."""
    after = decode_cursor(page.cursor, scope="shortlist")
    rows = conn.execute(
        """SELECT property_id, created_at FROM shortlists
           WHERE user_id = %(u)s AND (%(a)s::timestamptz IS NULL OR (created_at, property_id) < (%(a)s, %(i)s::uuid))
           ORDER BY created_at DESC, property_id DESC LIMIT %(n)s""",
        {"u": user.id, "a": after[0] if after else None, "i": after[1] if after else None,
         "n": page.limit + 1}).fetchall()
    result = make_page(rows, page.limit, scope="shortlist",
                       key=lambda r: [r["created_at"].isoformat(), str(r["property_id"])])
    cards = listings.cards_by_id(conn, [r["property_id"] for r in result["items"]])
    result["items"] = [{"property_id": r["property_id"], "added_at": r["created_at"],
                        "listed": cards[r["property_id"]]["listed"], "fresh": cards[r["property_id"]]["fresh"],
                        "listing": cards[r["property_id"]]}
                       for r in result["items"] if r["property_id"] in cards]
    return result


@router.get("/ids", response_model=ShortlistIds)
def shortlist_ids(user: CurrentUser = Depends(require_authenticated),
                  conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Just the ids (for heart icons on result pages). At most 500."""
    rows = conn.execute("SELECT property_id FROM shortlists WHERE user_id = %s ORDER BY created_at DESC LIMIT 500",
                        (user.id,)).fetchall()
    return {"property_ids": [r["property_id"] for r in rows]}


@router.put("/{property_id}", response_model=ShortlistChange)
def add_to_shortlist(property_id: UUID, user: CurrentUser = Depends(require_authenticated),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Idempotent. Only listed properties can be added."""
    if not conn.execute("SELECT 1 FROM properties WHERE id = %s AND listed", (property_id,)).fetchone():
        raise ApiError(404, "listing_not_found")
    count = conn.execute("SELECT count(*) AS n FROM shortlists WHERE user_id = %s", (user.id,)).fetchone()["n"]
    if count >= 500:
        raise ApiError(409, "shortlist_full")
    conn.execute("INSERT INTO shortlists (user_id, property_id) VALUES (%s, %s) ON CONFLICT DO NOTHING",
                 (user.id, property_id))
    return {"property_id": property_id, "shortlisted": True}


class ShortlistMergeIn(BaseModel):
    property_ids: list[UUID] = Field(max_length=100, description="Kept on the device before login")


@router.post("/merge", response_model=ShortlistIds)
def merge_shortlist(body: ShortlistMergeIn, user: CurrentUser = Depends(require_authenticated),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Adds a shortlist kept on the device (before login) to the account's. Listed properties only; ones
    already there are kept; the shortlist stays at most 500. Returns the merged ids."""
    room = 500 - conn.execute("SELECT count(*) AS n FROM shortlists WHERE user_id = %s", (user.id,)).fetchone()["n"]
    ids = list(dict.fromkeys(body.property_ids))
    if ids and room > 0:
        conn.execute(
            """INSERT INTO shortlists (user_id, property_id)
               SELECT %s, p.id FROM properties p
               WHERE p.id = ANY(%s) AND p.listed
                 AND NOT EXISTS (SELECT 1 FROM shortlists s WHERE s.user_id = %s AND s.property_id = p.id)
               ORDER BY array_position(%s, p.id) LIMIT %s
               ON CONFLICT DO NOTHING""", (user.id, ids, user.id, ids, room))
    return shortlist_ids(user, conn)


@router.delete("/{property_id}", response_model=ShortlistChange)
def remove_from_shortlist(property_id: UUID, user: CurrentUser = Depends(require_authenticated),
                          conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Idempotent."""
    conn.execute("DELETE FROM shortlists WHERE user_id = %s AND property_id = %s", (user.id, property_id))
    return {"property_id": property_id, "shortlisted": False}
