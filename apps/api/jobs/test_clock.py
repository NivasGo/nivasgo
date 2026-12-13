"""The QA test clock (app/clock.py): local and QA stacks with TEST_CLOCK=1 only; production refuses the setting.

    python -m jobs.test_clock show
    python -m jobs.test_clock advance <days>        # e.g. 7, or 0.5 for 12 hours
    python -m jobs.test_clock reset
    python -m jobs.test_clock run <job>             # one periodic job from jobs/send_outbox.py PERIODIC, once
"""
import sys

import psycopg
from psycopg.rows import dict_row

from app import clock
from app.config import settings
from jobs import send_outbox


def main(argv: list[str]) -> int:
    if not settings.test_clock or settings.is_production:
        print("TEST_CLOCK is off")
        return 2
    cmd, *rest = argv or ["show"]
    with psycopg.connect(settings.database_url, row_factory=dict_row) as conn:
        if cmd == "advance" and rest:
            clock.advance(conn, int(float(rest[0]) * 86400))
        elif cmd == "reset":
            clock.reset(conn)
        elif cmd == "run" and rest:
            jobs = {name: job for name, _, job in send_outbox.PERIODIC}
            if rest[0] not in jobs:
                print("jobs:", ", ".join(jobs))
                return 2
            print(rest[0], jobs[rest[0]](conn))
        elif cmd != "show":
            print(__doc__)
            return 2
        conn.commit()
        print("clock:", clock.now(conn).isoformat(), "offset:", clock.offset(conn))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
