"""Weekly job: ask owners/wardens to confirm available beds for properties about to go stale.
Run daily via cron; the dedupe key makes it at most one message per property, person and ISO week.
Uses the 'availability.weekly_check' WhatsApp template (must be approved by Meta before production)."""
import psycopg
from psycopg.rows import dict_row

from app.config import require_startup_settings, settings
from app.notifications import notify


def run(dsn: str = settings.database_url) -> int:
    queued = 0
    with psycopg.connect(dsn, row_factory=dict_row) as conn:
        due = conn.execute(
            """SELECT DISTINCT p.id, p.name, pv.vacant_beds, u.id AS user_id, u.phone, o.language,
                      to_char(now(), 'IYYY-IW') AS week
               FROM properties p JOIN property_vacancy pv ON pv.property_id = p.id
               JOIN operators o ON o.id = p.operator_id
               JOIN role_grants g ON g.operator_id = p.operator_id AND g.role IN ('owner', 'warden')
                                 AND g.revoked_at IS NULL
               JOIN users u ON u.id = g.user_id AND u.active
               WHERE p.listed AND pv.vacant_beds > 0
                 AND (pv.last_verified_at IS NULL OR pv.last_verified_at < now() - interval '6 days')"""
        ).fetchall()
        for d in due:
            language = d["language"] if d["language"] in ("en", "te") else "te"
            queued += len(notify(
                conn, event_key="availability.weekly_check", channels=["whatsapp"], language=language,
                variables={"property": d["name"], "beds": d["vacant_beds"]}, to_phone=d["phone"],
                user_id=d["user_id"], dedupe_key=f"availability_check:{d['id']}:{d['user_id']}:{d['week']}"))
    return queued


if __name__ == "__main__":
    require_startup_settings("jobs.vacancy_ping")
    print("queued", run())
