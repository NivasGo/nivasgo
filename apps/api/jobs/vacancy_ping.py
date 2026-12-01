"""Weekly job: ask owners/wardens to confirm vacancy for properties that are about to go stale.
Run daily via cron; the dedupe key makes it at most one ping per property per ISO week."""
import psycopg
from psycopg.rows import dict_row

from app.config import settings
from app.whatsapp.outbox import enqueue

TEMPLATE = "vacancy_check_v1"  # must be approved in WhatsApp Manager before production use


def run(dsn: str = settings.database_url) -> int:
    queued = 0
    with psycopg.connect(dsn, row_factory=dict_row) as conn:
        due = conn.execute(
            """SELECT p.id, p.name, pv.vacant_beds, u.phone, to_char(now(), 'IYYY-IW') AS week
               FROM properties p JOIN property_vacancy pv ON pv.property_id = p.id
               JOIN app_users u ON u.operator_id = p.operator_id AND u.role IN ('owner', 'warden') AND u.active
               WHERE p.listed AND pv.vacant_beds > 0
                 AND (pv.last_verified_at IS NULL OR pv.last_verified_at < now() - interval '6 days')"""
        ).fetchall()
        for d in due:
            body = f"{d['name']}: {d['vacant_beds']} ఖాళీ బెడ్లు చూపిస్తున్నాయి. సరైతే 'అవును' అని పంపండి."
            queued += enqueue(conn, d["phone"], body, template=TEMPLATE,
                              dedupe_key=f"vacancy_ping:{d['id']}:{d['phone']}:{d['week']}")
    return queued


if __name__ == "__main__":
    print("queued", run())
