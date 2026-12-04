"""Sends every email template, with sample values, to preview@nivasgo.local through the branded layout
(app/notifications/email_layout.py), so each can be checked in Mailpit. Local development only.

    In the Railway-shaped local stack, run python -m scripts.email_preview in the api container, then
    $env:SHOT_SCREENS = "emails"; pnpm --filter @nivasgo/e2e shots
"""
import sys

from app.config import settings
from app.notifications.adapters import _smtp_send
from app.notifications.catalog import CATALOG
from app.notifications.service import render

SAMPLE = {"name": "Priya", "property": "Lakshmi Residency", "amount": "₹7,500", "date": "Wed, 2 Dec",
          "time": "6:00 PM", "link": f"{settings.web_base_url}/bookings", "code": "482913",
          "reason": "Room photos do not match the listing",
          "env": "development", "email": "priya@example.com", "count": "3", "when": "Wed, 2 Dec, 6:00 PM",
          "request": "REQ-1042", "org": "Demo Police Station", "officer": "Demo Inspector", "upload": "u-123",
          "purpose": "photo", "signature": "Eicar-Test-Signature", "minutes": "15", "hours": "24", "days": "7"}

def main() -> None:
    if settings.app_env != "development":
        sys.exit("email_preview runs only with APP_ENV=development (Mailpit).")
    sent = 0
    for t in CATALOG:
        if t.channel != "email_ses":
            continue
        vals = {v: SAMPLE.get(v, f"[{v}]") for v in t.variables}
        text = render(t.body, vals)
        subject = render(t.subject or t.event_key, vals)
        _smtp_send(settings, "preview@nivasgo.local", f"[{t.language}] {t.event_key} · {subject}", text,
                   language=t.language, branded=True)
        sent += 1
    print("sent", sent)



if __name__ == "__main__":
    main()
