"""QA only: why emails failed in the last N hours, without showing an address (QA run 18 Dec: 7 failed).

Groups failed email outbox rows by recipient kind (the admin, owner or tenant QA account, or "other"), event and
error code (the stored last_error is "Type: Code: masked message"). Prints counts only, never an address or text.

    python -m scripts.qa_email_failures --admin a@x --owner o@x --tenant t@x [--hours 48] [--detail]

--detail lists each email instead (time, recipient kind, event, language, status, SES delivery event).
"""
import argparse
import sys

import psycopg
from psycopg.rows import dict_row

from app.config import settings


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--admin", required=True)
    ap.add_argument("--owner", required=True)
    ap.add_argument("--tenant", required=True)
    ap.add_argument("--hours", type=int, default=48)
    ap.add_argument("--detail", action="store_true")
    a = ap.parse_args()
    if settings.app_env not in ("staging", "development"):
        sys.exit("qa_email_failures runs only on QA or locally")
    kinds = {a.admin.strip().lower(): "admin", a.owner.strip().lower(): "owner", a.tenant.strip().lower(): "tenant"}
    with psycopg.connect(settings.database_url, row_factory=dict_row) as conn:
        rows = conn.execute(
            """SELECT lower(to_address) AS to_address, event_key, status::text AS status,
                      coalesce(split_part(last_error, ':', 1), '') AS type,
                      coalesce(nullif(split_part(last_error, ':', 2), ''), '') AS code,
                      last_error ILIKE '%%not verified%%' AS not_verified, language, delivery_event,
                      to_char(created_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH24:MI') AS at,
                      coalesce(provider_message_id, '') LIKE 'allowlist-skipped-%%' AS skipped
               FROM notifications_outbox
               WHERE channel = 'email_ses' AND created_at > now() - make_interval(hours => %s)
               ORDER BY created_at""",
            (a.hours,)).fetchall()
    if a.detail:
        for r in rows:
            delivery = "allowlist-skipped" if r["skipped"] else (r["delivery_event"] or "no SES event yet")
            print(f"qa_email: {r['at']} IST {kinds.get(r['to_address'], 'other'):6} {r['event_key']:32} "
                  f"{r['language']:2} {r['status']:9} {delivery} {r['code'].strip()}")
        print(f"qa_email: {len(rows)} email(s) in {a.hours} h")
        return
    counts: dict[tuple, int] = {}
    for r in rows:
        key = (kinds.get(r["to_address"], "other"), r["status"], r["event_key"], r["type"].strip(),
               r["code"].strip() or ("not_verified" if r["not_verified"] else ""))
        counts[key] = counts.get(key, 0) + 1
    for (who, status, event, typ, code), n in sorted(counts.items()):
        print(f"qa_email_failures: {who:6} {status:8} {event:32} {typ} {code} x{n}")
    print(f"qa_email_failures: {len(rows)} email row(s) in {a.hours} h")


if __name__ == "__main__":
    main()
