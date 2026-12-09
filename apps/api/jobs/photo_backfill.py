"""Backfill of listing photos from before the editor (app/photo_backfill.py): a private master, the smart 4:3 crop
and the full/card/thumb sizes; approved photos are re-published without a new review.

The worker (jobs/send_outbox.py) does a few photos a minute by itself. To do them all at once, once per environment
(docs/deploy/README.md):

    python -m jobs.photo_backfill          # every photo still without a master; prints counts by outcome

It is idempotent (a second run changes nothing) and resumable (stopping it is safe; run it again)."""
import psycopg
from psycopg.rows import dict_row

from app.config import require_startup_settings, settings
from app.logging_setup import configure_logging
from app.photo_backfill import remaining, run

if __name__ == "__main__":
    require_startup_settings("jobs.photo_backfill")
    configure_logging()
    with psycopg.connect(settings.database_url, row_factory=dict_row,
                         application_name="nivasgo-photo-backfill") as c:
        print({"before": remaining(c), **run(c), "after": remaining(c)})
