"""Notification worker: delivers notifications_outbox through the configured channel adapters, scans uploads for
malware (jobs/scan_uploads.py, in a thread) and runs periodic jobs: request expiry and authority request
expiry (every minute), availability reminders to owners (hourly, jobs/vacancy_ping.py), cleanup and the
monthly transparency report (every 10 minutes; the report is published once, on the 1st). Locally all
adapters are dev adapters (log / Mailpit).

    python -m jobs.send_outbox          # one pass
    LOOP=1 python -m jobs.send_outbox   # forever (docker compose 'worker' service)
"""
import logging
import os
import threading
import time

import psycopg
from psycopg.rows import dict_row

from app import authority
from app.config import require_startup_settings, settings
from app.logging_setup import configure_logging
from app.notifications.adapters import build_adapters
from app.notifications.service import drain
from app.payments import reconcile
from app.requests import expire_due
from app.routers import waitlist
from jobs import cleanup, scan_uploads, vacancy_ping

log = logging.getLogger("jobs.send_outbox")
CLEANUP_EVERY_SECONDS = 600
EXPIRY_EVERY_SECONDS = 60
RECONCILE_EVERY_SECONDS = 300
REMIND_EVERY_SECONDS = 3600
WAITLIST_EVERY_SECONDS = 300


def main(loop: bool = False) -> None:
    configure_logging()
    adapters = build_adapters(settings)
    if loop:  # malware scanning of uploads, in its own thread so it never delays an OTP
        threading.Thread(target=scan_uploads.loop, name="scan_uploads", daemon=True).start()
    last_cleanup = 0.0
    last_expiry = 0.0
    last_reconcile = 0.0
    last_remind = float("-inf")
    last_waitlist = float("-inf")  # first pass runs it (monotonic() can be small on a fresh machine)
    while True:
        try:
            with psycopg.connect(settings.database_url, row_factory=dict_row) as conn:
                if time.monotonic() - last_expiry > EXPIRY_EVERY_SECONDS:
                    expire_due(conn)  # visits/bookings past their reply-by time, unpaid holds
                    authority.expire(conn)  # undecided authority requests, ended access windows
                    conn.commit()
                    last_expiry = time.monotonic()
                if time.monotonic() - last_reconcile > RECONCILE_EVERY_SECONDS:
                    counts = reconcile(conn)  # missed webhooks, stale orders/links, refund retries
                    if any(counts.values()):
                        log.info("payments reconciled: %s", counts)
                    last_reconcile = time.monotonic()
                if time.monotonic() - last_remind > REMIND_EVERY_SECONDS:
                    last_remind = time.monotonic()
                    try:  # availability reminders (deduped per property, person, week)
                        vacancy_ping.remind(conn)
                        conn.commit()
                    except Exception as e:  # noqa: BLE001  never let a reminder stop OTPs going out
                        conn.rollback()
                        log.warning("availability reminders failed: %s", type(e).__name__)
                if time.monotonic() - last_waitlist > WAITLIST_EVERY_SECONDS:
                    last_waitlist = time.monotonic()
                    try:  # "Notify me": one notice when a full room type gets a bed (at most 3 per request)
                        waitlist.notify_when_beds_open(conn)
                        waitlist.expire_waitlist(conn)
                        conn.commit()
                    except Exception as e:  # noqa: BLE001  never let a notice job stop OTPs going out
                        conn.rollback()
                        log.warning("waitlist notices failed: %s", type(e).__name__)
                sent = drain(conn, adapters)
                if time.monotonic() - last_cleanup > CLEANUP_EVERY_SECONDS:
                    cleanup.run(conn)
                    if month := authority.publish_transparency(conn):  # on the 1st: last month's report
                        log.info("transparency report published for %s", month)
                    conn.commit()
                    last_cleanup = time.monotonic()
        except psycopg.OperationalError as e:  # DB restarting: wait and retry
            log.warning("database unavailable: %s", type(e).__name__)
            sent = 0
            time.sleep(2)
        if not loop:
            print("sent", sent)
            return
        time.sleep(1 if sent == 0 else 0)  # urgent messages (OTP) go out within ~1s


if __name__ == "__main__":
    require_startup_settings("worker")
    main(loop=os.getenv("LOOP") == "1")
