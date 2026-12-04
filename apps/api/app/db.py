"""Connection pool + one-transaction-per-request dependency. Plain SQL, no ORM:
the schema (constraints, views, triggers) is the source of truth for business rules."""
from collections.abc import Iterator

import psycopg
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool, PoolTimeout

from app import ops
from app.config import settings

_pool: ConnectionPool | None = None


def open_pool(dsn: str | None = None) -> ConnectionPool:
    global _pool
    if _pool is None:
        _pool = ConnectionPool(
            dsn or settings.database_url, min_size=1, max_size=settings.db_pool_max,
            timeout=settings.db_pool_timeout_seconds,  # then PoolTimeout -> 503 service_busy (app/errors.py)
            kwargs={"row_factory": dict_row, "application_name": "nivasgo-api"}, open=True,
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
    pool = open_pool()
    try:
        with pool.connection() as conn:
            ops.check_pool(pool.get_stats())  # ops_event at DB_ALERT_PERCENT of DB_POOL_MAX (once a minute at most)
            yield conn
    except PoolTimeout:  # every connection stayed busy for DB_POOL_TIMEOUT_SECONDS: 503 service_busy
        ops.ops_event("db_pool_high", in_use=pool.max_size, max=pool.max_size, waiting=1)
        raise
