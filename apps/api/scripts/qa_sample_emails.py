"""QA only: one new-login, one password-reset and one rent-due-today email to each QA account, through the real
templates, outbox and SES (Srini checks them on his phone in dark and light mode). Run by the infra.yml task
`qa-sample-emails` on the QA box. Addresses are never printed; output is counts only.

    python -m scripts.qa_sample_emails --admin a@x --owner o@x --tenant t@x

- New login: the real notice (devices._tell_new_device) for a made-up session, "Chrome on Android".
- Password reset: the real link (accounts.send_reset_link); it works for 30 minutes and ends any older link.
- Rent due today: the rent.due_today template with a seed demo stay's property, room, bed, payee and MI- reference.
  Nothing is written to the ledger and no payment link is made, so the button goes to Bookings & visits.
"""
import argparse
import sys
from uuid import uuid4

import psycopg
from psycopg.rows import dict_row

from app import datefmt
from app.accounts import send_reset_link
from app.config import require_startup_settings, settings
from app.devices import _tell_new_device
from app.money import rupees
from app.notifications import notify
from app.rent import today as rent_today

UA = "Mozilla/5.0 (Linux; Android 14; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36"


def main() -> None:
    require_startup_settings("qa_sample_emails")
    ap = argparse.ArgumentParser()
    for role in ("admin", "owner", "tenant"):
        ap.add_argument(f"--{role}", required=True)
    a = ap.parse_args()
    if settings.app_env != "staging":
        sys.exit("qa_sample_emails: QA (staging) only")
    sent = 0
    with psycopg.connect(settings.database_url, row_factory=dict_row) as conn:
        stay = conn.execute(
            """SELECT p.name AS property, r.label AS room, b.label AS bed, s.ref, s.rent_paise,
                      coalesce(o.legal_name, o.name) AS payee
               FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
               JOIN properties p ON p.id = r.property_id JOIN operators o ON o.id = p.operator_id
               WHERE s.move_out_date IS NULL ORDER BY s.ref LIMIT 1""").fetchone()
        for email in {a.admin.strip().lower(), a.owner.strip().lower(), a.tenant.strip().lower()}:
            u = conn.execute("""SELECT id, language FROM users WHERE lower(email) = %s AND active
                                AND email_verified_at IS NOT NULL""", (email,)).fetchone()
            if not u:
                print("qa_sample_emails: one account has no verified email, skipped")
                continue
            lang = u["language"] or "en"
            _tell_new_device(conn, u["id"], uuid4(), "web", UA)
            send_reset_link(conn, u["id"], email, lang)
            sent += 2
            if stay:
                today = rent_today(conn)
                payee = stay["payee"] if stay["payee"] == stay["property"] else f"{stay['payee']} ({stay['property']})"
                notify(conn, event_key="rent.due_today", channels=["email_ses"], language=lang, to_email=email,
                       user_id=u["id"], dedupe_key=f"qa-sample:rent:{u['id']}:{uuid4()}",
                       variables={"property": stay["property"], "amount": rupees(stay["rent_paise"]), "date": today,
                                  "period": datefmt.day(today, lang), "room": stay["room"], "bed": stay["bed"],
                                  "payee": payee, "ref": stay["ref"], "link": f"{settings.web_base_url}/bookings"})
                sent += 1
        conn.commit()
    print(f"qa_sample_emails: queued {sent} emails (the worker sends them within a minute)")


if __name__ == "__main__":
    main()
