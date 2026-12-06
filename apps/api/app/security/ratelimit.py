"""Sliding-window rate limits stored in Postgres (no Redis). Keys (phone numbers, IPs) are stored
only as HMACs, so the table holds no personal data. Old rows are deleted by jobs/cleanup.py."""
import hashlib
import hmac
import math

import psycopg

from app.config import settings
from app.errors import ApiError


def key_hash(bucket: str, key: str) -> str:
    return hmac.new(settings.app_secret.encode(), f"{bucket}:{key}".encode(), hashlib.sha256).hexdigest()


def hit(conn: psycopg.Connection, bucket: str, key: str, limit: tuple[int, int]) -> None:
    """Record one event; raise 429 rate_limited (with retry_after) if the window is already full."""
    max_events, window = limit
    h = key_hash(bucket, key)
    row = conn.execute(
        """SELECT count(*) AS n, min(created_at) AS oldest,
                  extract(epoch FROM now()) AS now_s
           FROM rate_limit_events
           WHERE bucket = %s AND key_hash = %s AND created_at > now() - make_interval(secs => %s)""",
        (bucket, h, window)).fetchone()
    if row["n"] >= max_events:
        oldest_s = row["oldest"].timestamp()
        retry_after = max(1, math.ceil(oldest_s + window - float(row["now_s"])))
        raise ApiError(429, "rate_limited", retry_after=retry_after)
    conn.execute("INSERT INTO rate_limit_events (bucket, key_hash) VALUES (%s, %s)", (bucket, h))


def count(conn: psycopg.Connection, bucket: str, key: str, window: int) -> int:
    """Events recorded for `key` in the last `window` seconds (without recording one)."""
    return conn.execute(
        """SELECT count(*) AS n FROM rate_limit_events
           WHERE bucket = %s AND key_hash = %s AND created_at > now() - make_interval(secs => %s)""",
        (bucket, key_hash(bucket, key), window)).fetchone()["n"]


def record(conn: psycopg.Connection, bucket: str, key: str) -> None:
    conn.execute("INSERT INTO rate_limit_events (bucket, key_hash) VALUES (%s, %s)", (bucket, key_hash(bucket, key)))


def clear(conn: psycopg.Connection, bucket: str, key: str) -> None:
    """Forget a key's events in a bucket (e.g. failed passwords after a successful reset by code)."""
    conn.execute("DELETE FROM rate_limit_events WHERE bucket = %s AND key_hash = %s", (bucket, key_hash(bucket, key)))
