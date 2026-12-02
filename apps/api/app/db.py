"""Connection pool + one-transaction-per-request dependency. Plain SQL, no ORM:
the schema (constraints, views, triggers) is the source of truth for business rules."""
from collections.abc import Iterator

import psycopg
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from app.config import settings

_pool: ConnectionPool | None = None


def open_pool(dsn: str | None = None) -> ConnectionPool:
    global _pool
    if _pool is None:
        _pool = ConnectionPool(
            dsn or settings.database_url, min_size=1, max_size=10,
            kwargs={"row_factory": dict_row}, open=True,
        )
    return _pool


def close_pool() -> None:
    global _pool
    if _pool is not None:
        _pool.close()
        _pool = None


def get_conn() -> Iterator[psycopg.Connection]:
    """Yields a connection inside a transaction: commit on success, rollback on error.

    Always declare it as Depends(get_conn, scope="function"): the commit then happens BEFORE the
    response is sent. With the default ("request") scope FastAPI sends the response first, so a
    client could act on a 200 whose write is not yet visible to its next request
    (tests/test_health.py checks every route)."""
    with open_pool().connection() as conn:
        yield conn
