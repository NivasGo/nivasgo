"""Periodic cleanup and retention. Run by the notification worker every 10 minutes, or by hand:

    python -m jobs.cleanup

- Expired OTP challenges and old rate-limit events (they only matter for minutes/hours).
- Refresh tokens and sessions long past expiry.
- Retention deletes for private files (see app/retention.py); each deletion is audit-logged.
"""
import logging

import psycopg
from psycopg.rows import dict_row

from app.config import require_startup_settings, settings

log = logging.getLogger("jobs.cleanup")


def run(conn: psycopg.Connection) -> dict[str, int]:
    counts = {
        "otp_challenges": conn.execute(
            "DELETE FROM otp_challenges WHERE expires_at < now() - interval '1 day'").rowcount,
        "rate_limit_events": conn.execute(
            "DELETE FROM rate_limit_events WHERE created_at < now() - interval '2 days'").rowcount,
        "refresh_tokens": conn.execute(
            """DELETE FROM refresh_tokens WHERE expires_at < now() - interval '30 days'
               AND id NOT IN (SELECT replaced_by FROM refresh_tokens WHERE replaced_by IS NOT NULL)""").rowcount,
    }
    try:
        from app import retention  # added with uploads; optional until then
        counts |= retention.run(conn)
    except ImportError:
        pass
    if any(counts.values()):
        log.info("cleanup: %s", counts)
    return counts


if __name__ == "__main__":
    require_startup_settings("jobs.cleanup")
    with psycopg.connect(settings.database_url, row_factory=dict_row) as c:
        print(run(c))
