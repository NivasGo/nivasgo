"""Upsert the notification template catalog (app/notifications/catalog.py) into the database.
Run on every deploy; safe to repeat. Provider ids come from NOTIFICATION_PROVIDER_IDS when set.

    python -m scripts.sync_templates
"""
import psycopg
from psycopg.rows import dict_row

from app.config import require_startup_settings, settings
from app.notifications.catalog import PLACEHOLDER, sync_templates

if __name__ == "__main__":
    require_startup_settings("sync_templates")
    with psycopg.connect(settings.database_url, row_factory=dict_row) as conn:
        count = sync_templates(conn)
        placeholders = conn.execute(
            """SELECT event_key || '/' || channel || '/' || language AS key FROM notification_templates
               WHERE active AND provider_template_id LIKE %s ORDER BY 1""", (PLACEHOLDER + "%",)).fetchall()
    print(f"synced {count} templates")
    if placeholders:
        print("still PLACEHOLDER (cannot send in production):", ", ".join(r["key"] for r in placeholders))
