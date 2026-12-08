"""Malware scanning of uploads (app/scanning.py, docs/adr/0026): reads GuardDuty's verdict tag (or asks clamd).

The notification worker (jobs/send_outbox.py) runs this loop in a background thread, so a slow scan never
delays an OTP. It can also run on its own:

    python -m jobs.scan_uploads          # one pass
    LOOP=1 python -m jobs.scan_uploads   # forever
"""
import logging
import os
import time

import psycopg
from psycopg.rows import dict_row

from app.config import require_startup_settings, settings
from app.logging_setup import configure_logging
from app.scanning import build_scanner, check_signatures, scan_pending

log = logging.getLogger("jobs.scan_uploads")
IDLE_SECONDS = 2
SIGNATURE_CHECK_SECONDS = 3600


def run_once(conn: psycopg.Connection, scanner=None) -> dict[str, int]:
    return scan_pending(conn, scanner or build_scanner())


def loop(stop=None) -> None:
    """Scan forever (until `stop` is set). Survives database and scanner outages."""
    scanner = build_scanner()
    last_check = 0.0
    while not (stop and stop.is_set()):
        found = 0
        try:
            if scanner.name == "clamav" and time.monotonic() - last_check > SIGNATURE_CHECK_SECONDS:
                check_signatures(scanner)  # stale signatures -> Integrations page + a warning in the logs
                last_check = time.monotonic()
            with psycopg.connect(settings.database_url, row_factory=dict_row,
                                 application_name="nivasgo-worker-scan") as conn:
                counts = scan_pending(conn, scanner)
            found = counts["clean"] + counts["quarantined"] + counts["failed"]  # waiting ones: asked again
            if counts["failed"]:
                log.warning("malware scan gave no verdict for %s file(s)", counts["failed"])
            if counts["quarantined"]:
                log.warning("malware scan quarantined %s file(s)", counts["quarantined"])
        except psycopg.OperationalError as e:
            log.warning("database unavailable: %s", type(e).__name__)
        except Exception as e:  # noqa: BLE001 - the loop must keep running; the next pass retries
            log.error("malware scan pass failed: %s", type(e).__name__)
        if not found:
            time.sleep(IDLE_SECONDS)


if __name__ == "__main__":
    require_startup_settings("worker")
    configure_logging()
    if os.getenv("LOOP") == "1":
        loop()
    else:
        with psycopg.connect(settings.database_url, row_factory=dict_row) as c:
            print(run_once(c))
