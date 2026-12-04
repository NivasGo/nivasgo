"""Availability reminders to owners and wardens (WhatsApp), run every hour by the worker (jobs/send_outbox.py).
The dedupe key makes each one at most one message per property, person and ISO week; quiet hours are applied
by notify().

- 'availability.weekly_check': beds not confirmed for 6 days (about to go stale): "reply yes if correct".
- 'availability.out_of_date': not confirmed for VACANCY_FRESH_DAYS (7) or more. The listing is hidden from
  search and its page says "Availability may be out of date" until someone confirms.

Both templates must be approved by Meta before production (docs/runbooks/credentials-and-setup.md)."""
from datetime import UTC, datetime

import psycopg
from psycopg.rows import dict_row

from app.config import require_startup_settings, settings
from app.notifications import notify


def remind(conn: psycopg.Connection, now: datetime | None = None) -> int:
    """`now` is for tests; the ISO week of the dedupe key is India's week (Monday 00:00 IST starts a new one)."""
    due = conn.execute(
        """SELECT DISTINCT p.id, p.name, pv.vacant_beds, u.id AS user_id, u.phone, o.language,
                  to_char(%(now)s::timestamptz AT TIME ZONE 'Asia/Kolkata', 'IYYY-IW') AS week,
                  (pv.last_verified_at IS NULL
                   OR pv.last_verified_at < %(now)s - make_interval(days => %(fresh)s)) AS out_of_date,
                  coalesce(extract(day FROM %(now)s - pv.last_verified_at)::int, %(fresh)s) AS days
           FROM properties p JOIN property_vacancy pv ON pv.property_id = p.id
           JOIN operators o ON o.id = p.operator_id
           JOIN role_grants g ON g.operator_id = p.operator_id AND g.role IN ('owner', 'warden')
                             AND g.revoked_at IS NULL
           JOIN users u ON u.id = g.user_id AND u.active
           WHERE p.listed AND pv.vacant_beds > 0
             AND (pv.last_verified_at IS NULL OR pv.last_verified_at < %(now)s - interval '6 days')""",
        {"fresh": settings.vacancy_fresh_days, "now": now or datetime.now(UTC)}).fetchall()
    queued = 0
    for d in due:
        language = d["language"] if d["language"] in ("en", "te") else "te"
        if d["out_of_date"]:
            queued += len(notify(
                conn, event_key="availability.out_of_date", channels=["whatsapp"], language=language,
                variables={"property": d["name"], "days": d["days"], "beds": d["vacant_beds"]},
                to_phone=d["phone"], user_id=d["user_id"], now=now,
                dedupe_key=f"availability_out_of_date:{d['id']}:{d['user_id']}:{d['week']}"))
        else:
            queued += len(notify(
                conn, event_key="availability.weekly_check", channels=["whatsapp"], language=language,
                variables={"property": d["name"], "beds": d["vacant_beds"]}, to_phone=d["phone"],
                user_id=d["user_id"], now=now,
                dedupe_key=f"availability_check:{d['id']}:{d['user_id']}:{d['week']}"))
    return queued


def run(dsn: str = settings.database_url) -> int:
    with psycopg.connect(dsn, row_factory=dict_row) as conn:
        return remind(conn)


if __name__ == "__main__":
    require_startup_settings("jobs.vacancy_ping")
    print("queued", run())
