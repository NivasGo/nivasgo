"""Operations events: one `ops_event {json}` log line when capacity runs short, for CloudWatch metric filters
(infra/terraform/modules/app/alarms.tf alarms on them). Codes and numbers only, never personal data.

    ops_event("db_pool_high", in_use=8, max=10)

Each event name is written at most once per OPS_EVENT_EVERY_SECONDS per process, so a busy minute gives one
line, not thousands.
"""
import json
import logging
import threading
import time
from typing import Any

import psycopg

from app.config import settings

log = logging.getLogger("app.ops")
OPS_EVENT_EVERY_SECONDS = 60
_lock = threading.Lock()
_last: dict[str, float] = {}


def ops_event(name: str, **fields: Any) -> bool:
    """Log the event unless the same name was logged in the last minute. Returns whether it was written."""
    now = time.monotonic()
    with _lock:
        if now - _last.get(name, float("-inf")) < OPS_EVENT_EVERY_SECONDS:
            return False
        _last[name] = now
    log.warning("ops_event %s", json.dumps({"event": name, **fields}, sort_keys=True))
    return True


def reset() -> None:
    """Tests: forget which events were written."""
    with _lock:
        _last.clear()


def at_alert_level(in_use: int, limit: int) -> bool:
    return limit > 0 and in_use * 100 >= limit * settings.db_alert_percent


def check_pool(stats: dict[str, int]) -> bool:
    """Per process: the API's pool is at DB_ALERT_PERCENT of DB_POOL_MAX, or requests are queueing for it."""
    in_use = stats.get("pool_size", 0) - stats.get("pool_available", 0)
    limit = stats.get("pool_max", settings.db_pool_max)
    waiting = stats.get("requests_waiting", 0)
    if at_alert_level(in_use, limit) or waiting:
        return ops_event("db_pool_high", in_use=in_use, max=limit, waiting=waiting)
    return False


def check_database(conn: psycopg.Connection) -> dict[str, int]:
    """The whole database: connections in use against max_connections (less those reserved for superusers).
    Every process and every task counts here, so this catches a budget that the per-process limits add up past."""
    row = conn.execute(
        """SELECT (SELECT count(*) FROM pg_stat_activity WHERE backend_type = 'client backend')::int AS in_use,
                  (current_setting('max_connections')::int
                   - current_setting('superuser_reserved_connections')::int) AS max""").fetchone()
    in_use, limit = (row["in_use"], row["max"]) if isinstance(row, dict) else row
    if at_alert_level(in_use, limit):
        ops_event("db_connections_high", in_use=in_use, max=limit)
    return {"in_use": in_use, "max": limit}
