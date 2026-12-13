"""The app's clock. Real time, except on a local or QA stack with TEST_CLOCK=1 (refused in production, app/config.py),
where it runs ahead by the offset in `test_clock` (migration 073), so time-based flows (reminders, escalations,
expiries) can be shown on screen without editing data or turning protections off.

    python -m jobs.test_clock show | advance <days> | reset     # move the clock (the worker and the API both read it)
    python -m jobs.test_clock run <job>                         # then run one periodic job once, at the clock's time

Code that decides by time takes `now()` from here (or a `now` passed in by tests); stored timestamps stay real time.
"""
from datetime import UTC, datetime, timedelta

import psycopg

from app.config import settings


def offset(conn: psycopg.Connection) -> timedelta:
    if not settings.test_clock or settings.is_production:
        return timedelta(0)
    row = conn.execute("SELECT offset_seconds FROM test_clock").fetchone()
    return timedelta(seconds=(row[0] if isinstance(row, tuple) else row["offset_seconds"]) if row else 0)


def now(conn: psycopg.Connection) -> datetime:
    return datetime.now(UTC) + offset(conn)


def advance(conn: psycopg.Connection, seconds: int) -> timedelta:
    if not settings.test_clock or settings.is_production:
        raise RuntimeError("TEST_CLOCK is off")
    conn.execute("""INSERT INTO test_clock (offset_seconds) VALUES (%s)
                    ON CONFLICT (id) DO UPDATE SET offset_seconds = test_clock.offset_seconds + EXCLUDED.offset_seconds,
                        updated_at = now()""", (seconds,))
    return offset(conn)


def reset(conn: psycopg.Connection) -> None:
    if not settings.test_clock or settings.is_production:
        raise RuntimeError("TEST_CLOCK is off")
    conn.execute("DELETE FROM test_clock")
