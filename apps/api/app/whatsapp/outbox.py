"""Outbox pattern: the API writes messages in its own transaction; a worker delivers them.
This keeps webhook handling fast and retry-safe, and nothing is sent if the transaction fails."""
import json
import logging
import urllib.request
from typing import Protocol

import psycopg

log = logging.getLogger(__name__)


def enqueue(conn: psycopg.Connection, to_phone: str, body: str, *, template: str | None = None,
            dedupe_key: str | None = None) -> bool:
    cur = conn.execute(
        """INSERT INTO wa_outbox (to_phone, body, template, dedupe_key) VALUES (%s, %s, %s, %s)
           ON CONFLICT (dedupe_key) DO NOTHING""",
        (to_phone, body, template, dedupe_key),
    )
    return cur.rowcount == 1


class Sender(Protocol):
    def send(self, to_phone: str, body: str, template: str | None) -> None: ...


class LogSender:
    """Local/dev sender: prints instead of calling WhatsApp."""
    def send(self, to_phone: str, body: str, template: str | None) -> None:
        log.info("WA -> %s [%s]: %s", to_phone, template or "text", body)


class CloudApiSender:
    """Meta WhatsApp Cloud API. Free-form text only works inside the 24h customer-service
    window; business-initiated messages (e.g. weekly vacancy ping) need an approved template."""
    def __init__(self, phone_number_id: str, access_token: str, api_version: str = "v21.0"):
        self.url = f"https://graph.facebook.com/{api_version}/{phone_number_id}/messages"
        self.token = access_token

    def send(self, to_phone: str, body: str, template: str | None) -> None:
        payload = {"messaging_product": "whatsapp", "to": to_phone.lstrip("+")}
        if template:
            payload |= {"type": "template", "template": {"name": template, "language": {"code": "te"}}}
        else:
            payload |= {"type": "text", "text": {"body": body}}
        req = urllib.request.Request(self.url, data=json.dumps(payload).encode(), method="POST",
                                     headers={"Authorization": f"Bearer {self.token}",
                                              "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            resp.read()


def drain(conn: psycopg.Connection, sender: Sender, batch: int = 50) -> int:
    """Send pending messages. SKIP LOCKED lets several workers run safely in parallel."""
    rows = conn.execute(
        """SELECT id, to_phone, body, template FROM wa_outbox
           WHERE sent_at IS NULL AND attempts < 5
           ORDER BY id LIMIT %s FOR UPDATE SKIP LOCKED""", (batch,)).fetchall()
    sent = 0
    for r in rows:
        try:
            sender.send(r["to_phone"], r["body"], r["template"])
            conn.execute("UPDATE wa_outbox SET sent_at = now(), attempts = attempts + 1 WHERE id = %s",
                         (r["id"],))
            sent += 1
        except Exception as exc:  # noqa: BLE001 — record and retry later
            conn.execute("UPDATE wa_outbox SET attempts = attempts + 1, last_error = %s WHERE id = %s",
                         (str(exc)[:500], r["id"]))
    return sent
