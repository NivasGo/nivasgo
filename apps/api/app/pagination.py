"""Keyset (cursor) pagination for list endpoints.

Cursors are opaque to clients: base64url(JSON of the last row's sort key) + an HMAC so they cannot
be forged or edited. Keyset pagination stays fast and stable while rows are inserted, unlike OFFSET.

Usage in a router:

    page = PageParams = Depends(page_params)
    after = decode_cursor(params.cursor, scope="pending_rent")       # None on the first page
    rows = conn.execute("... WHERE (%(a)s::bigint IS NULL OR (amount, id) < (%(a)s, %(i)s))
                         ORDER BY amount DESC, id DESC LIMIT %(n)s", {..., "n": params.limit + 1})
    return make_page(rows, params.limit, scope="pending_rent", key=lambda r: [r["amount"], str(r["id"])])
"""
import base64
import hashlib
import hmac
import json
from collections.abc import Callable, Sequence
from typing import Any

from fastapi import Query
from pydantic import BaseModel, Field

from app.config import settings
from app.errors import ApiError

DEFAULT_LIMIT = 20
MAX_LIMIT = 100


class Page[T](BaseModel):
    items: list[T]
    next_cursor: str | None = Field(description="Pass as `cursor` to get the next page; null on the last page")


class PageParams(BaseModel):
    cursor: str | None
    limit: int


def page_params(
    cursor: str | None = Query(default=None, description="Opaque cursor from a previous page"),
    limit: int = Query(default=DEFAULT_LIMIT, ge=1, le=MAX_LIMIT),
) -> PageParams:
    return PageParams(cursor=cursor, limit=limit)


def _sign(scope: str, payload: bytes) -> str:
    key = hashlib.sha256(f"cursor:{settings.app_secret}".encode()).digest()
    return hmac.new(key, scope.encode() + b"." + payload, hashlib.sha256).hexdigest()[:24]


def encode_cursor(values: list[Any], *, scope: str) -> str:
    payload = json.dumps(values, separators=(",", ":"), default=str).encode()
    token = base64.urlsafe_b64encode(payload).decode().rstrip("=")
    return f"{token}.{_sign(scope, payload)}"


def decode_cursor(cursor: str | None, *, scope: str) -> list[Any] | None:
    if not cursor:
        return None
    try:
        token, sig = cursor.rsplit(".", 1)
        payload = base64.urlsafe_b64decode(token + "=" * (-len(token) % 4))
        if not hmac.compare_digest(sig, _sign(scope, payload)):
            raise ValueError("bad signature")
        values = json.loads(payload)
        if not isinstance(values, list):
            raise ValueError("bad payload")
        return values
    except ValueError as e:
        raise ApiError(422, "validation_failed", "Invalid cursor") from e


def make_page(rows: Sequence[dict], limit: int, *, scope: str, key: Callable[[dict], list[Any]]) -> dict:
    """`rows` must have been fetched with LIMIT limit + 1."""
    items = list(rows[:limit])
    next_cursor = encode_cursor(key(items[-1]), scope=scope) if len(rows) > limit and items else None
    return {"items": items, "next_cursor": next_cursor}
