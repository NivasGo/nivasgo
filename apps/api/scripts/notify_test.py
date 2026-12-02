"""Queue a test email through the real path (template registry -> outbox -> worker -> adapter).
Locally it lands in Mailpit (http://localhost:8125). Refuses to run in production.

    python -m scripts.notify_test --email you@example.com [--language te]
"""
import argparse
import sys

import psycopg
from psycopg.rows import dict_row

from app.config import require_startup_settings, settings
from app.notifications import notify

if __name__ == "__main__":
    require_startup_settings("notify_test")
    ap = argparse.ArgumentParser()
    ap.add_argument("--email", required=True)
    ap.add_argument("--language", choices=["en", "te"], default="en")
    a = ap.parse_args()
    if settings.is_production:
        sys.exit("Refusing to send test email in production.")
    with psycopg.connect(settings.database_url, row_factory=dict_row) as conn:
        ids = notify(conn, event_key="system.test_email", channels=["email_ses"], language=a.language,
                     variables={"env": settings.app_env}, to_email=a.email)
    print(f"queued outbox id(s) {ids}; the worker sends it within a second")
