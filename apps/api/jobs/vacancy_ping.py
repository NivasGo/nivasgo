"""Availability reminders to owners and wardens (WhatsApp), run every hour by the worker (jobs/send_outbox.py).
The dedupe key makes each one at most one message per stage, property, person and ISO week (India's week);
quiet hours are applied by notify(). Days count from the last confirmation (or move-in/move-out):

- 'availability.weekly_check': VACANCY_REMIND_DAYS (5) or more: "reply yes if correct".
- 'availability.out_of_date': VACANCY_FRESH_DAYS (7) or more: people searching now see "Availability may be out
  of date" on the card and the listing page.
- 'availability.hidden': VACANCY_HIDE_DAYS (14) or more, or never confirmed: the listing has left search results
  until someone confirms (one tap on the dashboard or Today, or 'yes' on WhatsApp).

The templates must be approved by Meta before production (docs/runbooks/credentials-and-setup.md)."""
from datetime import UTC, datetime

import psycopg
from psycopg.rows import dict_row

from app.config import require_startup_settings, settings
from app.notifications import notify

# Stage -> (template, dedupe prefix). The prefixes of the first two are unchanged, so a reminder sent before the
# thresholds became settings is not sent again in the same week.
STAGES = {
    "remind": ("availability.weekly_check", "availability_check"),
    "out_of_date": ("availability.out_of_date", "availability_out_of_date"),
    "hidden": ("availability.hidden", "availability_hidden"),
}


def remind(conn: psycopg.Connection, now: datetime | None = None) -> int:
    """`now` is for tests; the ISO week of the dedupe key is India's week (Monday 00:00 IST starts a new one)."""
    due = conn.execute(
        """SELECT DISTINCT p.id, p.name, pv.vacant_beds, u.id AS user_id, u.phone, o.language,
                  to_char(%(now)s::timestamptz AT TIME ZONE 'Asia/Kolkata', 'IYYY-IW') AS week,
                  CASE WHEN pv.last_verified_at IS NULL
                         OR pv.last_verified_at <= %(now)s - make_interval(days => %(hide)s) THEN 'hidden'
                       WHEN pv.last_verified_at <= %(now)s - make_interval(days => %(fresh)s) THEN 'out_of_date'
                       ELSE 'remind' END AS stage,
                  coalesce(extract(day FROM %(now)s - pv.last_verified_at)::int, %(hide)s) AS days
           FROM properties p JOIN property_vacancy pv ON pv.property_id = p.id
           JOIN operators o ON o.id = p.operator_id
           JOIN role_grants g ON g.operator_id = p.operator_id AND g.role IN ('owner', 'warden')
                             AND g.revoked_at IS NULL
           JOIN users u ON u.id = g.user_id AND u.active
           WHERE p.listed AND pv.vacant_beds > 0
             AND (pv.last_verified_at IS NULL
                  OR pv.last_verified_at <= %(now)s - make_interval(days => %(remind)s))""",
        {"remind": settings.vacancy_remind_days, "fresh": settings.vacancy_fresh_days,
         "hide": settings.vacancy_hide_days, "now": now or datetime.now(UTC)}).fetchall()
    queued = 0
    for d in due:
        language = d["language"] if d["language"] in ("en", "te") else "te"
        event_key, prefix = STAGES[d["stage"]]
        variables = {"property": d["name"], "beds": d["vacant_beds"]}
        if d["stage"] != "remind":
            variables["days"] = d["days"]
        queued += len(notify(
            conn, event_key=event_key, channels=["whatsapp"], language=language, variables=variables,
            to_phone=d["phone"], user_id=d["user_id"], now=now,
            dedupe_key=f"{prefix}:{d['id']}:{d['user_id']}:{d['week']}"))
    return queued


def run(dsn: str = settings.database_url) -> int:
    with psycopg.connect(dsn, row_factory=dict_row) as conn:
        return remind(conn)


if __name__ == "__main__":
    require_startup_settings("jobs.vacancy_ping")
    print("queued", run())
