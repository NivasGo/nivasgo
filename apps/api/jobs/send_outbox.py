"""Notification worker: delivers notifications_outbox through the configured channel adapters, scans uploads for
malware (jobs/scan_uploads.py, in a thread) and runs the periodic jobs listed in PERIODIC below. Locally all
adapters are dev adapters (log / Mailpit).

    python -m jobs.send_outbox          # one pass
    LOOP=1 python -m jobs.send_outbox   # forever (docker compose 'worker' service)
"""
import logging
import os
import threading
import time
from collections.abc import Callable

import psycopg
from psycopg.rows import dict_row

from app import authority, billing, book, ops, photo_backfill, rent, tasks, upi_payments
from app.config import require_startup_settings, settings
from app.logging_setup import configure_logging
from app.notifications.adapters import build_adapters
from app.notifications.service import drain
from app.payments import reconcile, settle
from app.requests import expire_due
from app.routers import waitlist
from jobs import cleanup, scan_uploads, vacancy_ping

log = logging.getLogger("jobs.send_outbox")
APPLICATION_NAME = "nivasgo-worker"  # shows in pg_stat_activity, so connection counts can be told apart


def _transparency(conn: psycopg.Connection) -> None:
    if month := authority.publish_transparency(conn):  # on the 1st: last month's report
        log.info("transparency report published for %s", month)


def _billing(conn: psycopg.Connection) -> None:
    counts = billing.run_daily(conn)  # renewals, grace -> Free, free-period and price-increase notices
    if counts:
        log.info("owner billing: %s", counts)


def _rent(conn: psycopg.Connection) -> None:
    counts = rent.raise_due(conn)  # rent falls due on each resident's rent day (docs/adr/0035)
    if counts["raised"]:
        log.info("rent raised: %s", counts)


def _system_tasks(conn: psycopg.Connection) -> None:
    counts = tasks.sync_system_tasks(conn)  # rent overdue, holds, licences, notice, police (docs/adr/0032 §3)
    if counts["opened"] or counts["closed"]:
        log.info("system tasks: %s", counts)


def _book(conn: psycopg.Connection) -> None:
    counts = book.run_daily(conn)  # recurring expenses -> bills to pay; the monthly summary on the 1st (docs/adr/0032)
    if counts:
        log.info("money book: %s", counts)


def _reconcile(conn: psycopg.Connection) -> dict:
    counts = reconcile(conn)  # missed webhooks, stale orders/links, refund retries
    if any(counts.values()):
        log.info("payments reconciled: %s", counts)
    return counts


def _settle(conn: psycopg.Connection) -> dict:
    counts = settle(conn)  # transfers to owners, and what they owe taken back (ADR 0034 addendum)
    if any(counts.values()):
        log.info("gateway settled: %s", counts)
    return counts


def _upi_refunds(conn: psycopg.Connection) -> dict:
    counts = upi_payments.refund_followups(conn)  # UPI refunds due: owner reminders at 2/4 days, support at 7
    if any(counts.values()):
        log.info("upi refunds: %s", counts)
    return counts


# Everything the worker consumes besides the outbox, in the order it runs: (name, every N seconds, job).
# tests/test_worker_queues.py lists these; a job that exists but is not here would never run.
PERIODIC: list[tuple[str, int, Callable[[psycopg.Connection], object]]] = [
    ("request_expiry", 60, expire_due),  # visits/bookings past their reply-by time, unpaid holds
    ("authority_expiry", 60, authority.expire),  # undecided authority requests, ended access windows
    ("db_connections", 60, ops.check_database),  # ops_event at DB_ALERT_PERCENT of max_connections
    ("payments_reconcile", 300, _reconcile),
    ("gateway_settle", 60, _settle),  # idempotent: fixed references, attempts kept before each gateway call
    ("availability_reminders", 3600, vacancy_ping.remind),  # deduped per property, person, week
    ("waitlist_notices", 300, waitlist.notify_when_beds_open),  # "Notify me": at most 3 per request
    ("waitlist_expiry", 300, waitlist.expire_waitlist),
    ("cleanup", 600, cleanup.run),  # expired codes, tokens, rate-limit rows; retention deletes
    ("transparency_report", 600, _transparency),  # published once, on the 1st
    ("owner_billing", 3600, _billing),  # owner plans (docs/adr/0031); idempotent per day
    ("rent_due", 3600, _rent),  # idempotent: one charge per stay and period; hourly so a rent day starts early
    ("system_tasks", 3600, _system_tasks),  # idempotent: one open task per cause
    ("money_book", 3600, _book),  # bills to pay and the monthly summary (docs/adr/0032); idempotent per day
    ("upi_refund_followups", 3600, _upi_refunds),  # idempotent: deduped per payment, step and owner
    ("photo_backfill", 60, photo_backfill.worker_pass),  # photos from before the editor: a few a minute; idempotent
]


def run_due(conn: psycopg.Connection, last: dict[str, float], now: float) -> None:
    """Run each periodic job whose interval has passed, each in its own transaction: one job failing never
    stops the others or the outbox (OTPs keep going out)."""
    for name, every, job in PERIODIC:
        if now - last.get(name, float("-inf")) <= every:
            continue
        last[name] = now
        try:
            job(conn)
            conn.commit()
        except psycopg.OperationalError:
            raise  # the database is gone: the loop waits and reconnects
        except Exception as e:  # noqa: BLE001
            conn.rollback()
            log.warning("worker job %s failed: %s", name, type(e).__name__)


def main(loop: bool = False) -> None:
    configure_logging()
    adapters = build_adapters(settings)
    if loop:  # malware scanning of uploads, in its own thread so it never delays an OTP
        threading.Thread(target=scan_uploads.loop, name="scan_uploads", daemon=True).start()
    last: dict[str, float] = {}  # first pass runs every job (monotonic() can be small on a fresh machine)
    while True:
        try:
            with psycopg.connect(settings.database_url, row_factory=dict_row,
                                 application_name=APPLICATION_NAME) as conn:
                run_due(conn, last, time.monotonic())
                sent = drain(conn, adapters)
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
