"""Malware scanning of uploads (docs/adr/0026).

Every completed upload starts with scan_status 'pending'. The worker (jobs/scan_uploads.py) streams the
stored object to ClamAV (clamd INSTREAM over TCP) before anyone can view it:

- clean: scan_status 'clean'; GET /v1/files/{id}, the pending-photo preview and photo approval now work;
- infected: the object moves to quarantine/<upload id> in the private bucket (never served; the bucket's
  lifecycle deletes it after 30 days), a photo is rejected with the reason, the uploader and the operator's
  owners are told, platform admins are alerted, and it is audited and logged as a security event;
- scanner down or timing out: nothing changes, the file stays unviewable and is retried (fail closed);
  the failure goes to integration_events (codes only).

What is scanned is what would be served: PDFs as uploaded, images after app/photos.py re-encoded them
(their raw originals, with location data, are deleted at upload time and never stored long-term).

Adapters: `clamav` (real) and `simulated` (dev/test without clamd: flags only the EICAR test string;
refused in production).
"""
import logging
import re
import socket
import struct
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID

import psycopg

from app import refs, storage
from app.auth import audit
from app.config import settings
from app.integrations import health
from app.security.events import security_event

log = logging.getLogger(__name__)
CHUNK = 64 * 1024
EICAR = rb"X5O!P%@AP[4\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"
QUARANTINE_PREFIX = "quarantine/"
QUARANTINE_REASON = "The file failed our malware check, so it was removed. Upload a clean copy."
_FOUND = re.compile(r"^stream: (.+) FOUND$")


@dataclass(frozen=True)
class ScanResult:
    clean: bool
    signature: str | None
    engine: str


class ScannerUnavailable(RuntimeError):
    """clamd could not be reached or answered something unexpected. The file stays pending."""


class ClamAV:
    name = "clamav"

    def __init__(self, host: str, port: int, timeout: int) -> None:
        self.host, self.port, self.timeout = host, port, timeout

    def _command(self, command: bytes, payload: bytes | None = None) -> str:
        try:
            with socket.create_connection((self.host, self.port), timeout=self.timeout) as s:
                s.sendall(b"z" + command + b"\0")
                if payload is not None:
                    for i in range(0, len(payload), CHUNK):
                        chunk = payload[i:i + CHUNK]
                        s.sendall(struct.pack(">I", len(chunk)) + chunk)
                    s.sendall(struct.pack(">I", 0))
                reply = b""
                while not reply.endswith(b"\0"):
                    part = s.recv(4096)
                    if not part:
                        break
                    reply += part
        except OSError as e:
            raise ScannerUnavailable(health.code_for(e)) from e
        return reply.rstrip(b"\0").decode("utf-8", "replace").strip()

    def version(self) -> str:
        return self._command(b"VERSION")  # "ClamAV 1.5.5/28196/Sun Nov 29 06:25:42 2026"

    def scan(self, data: bytes) -> ScanResult:
        engine = "/".join(self.version().split("/")[:2])
        reply = self._command(b"INSTREAM", data)
        if reply == "stream: OK":
            return ScanResult(True, None, engine)
        if m := _FOUND.match(reply):
            return ScanResult(False, m.group(1)[:120], engine)
        # "INSTREAM size limit exceeded", "... ERROR": never treat as clean.
        raise ScannerUnavailable("bad_response")


class Simulated:
    """Dev/test only: the EICAR test string is "infected", everything else is clean."""

    name = "simulated"

    def version(self) -> str:
        return f"Simulated/0/{datetime.now(UTC):%a %b %d %H:%M:%S %Y}"

    def scan(self, data: bytes) -> ScanResult:
        if EICAR in data:
            return ScanResult(False, "Eicar-Test-Signature", "Simulated/0")
        return ScanResult(True, None, "Simulated/0")


def build_scanner():
    if settings.malware_scanner == "simulated":
        return Simulated()
    return ClamAV(settings.clamav_host, settings.clamav_port, settings.clamav_timeout_seconds)


def signatures_age(version: str, now: datetime | None = None) -> timedelta | None:
    """Age of the signature database from clamd's VERSION reply, or None if it carries no date."""
    parts = version.split("/")
    if len(parts) < 3:
        return None
    try:  # clamd prints the database date in UTC, ctime style
        built = datetime.strptime(parts[2].strip(), "%a %b %d %H:%M:%S %Y").replace(tzinfo=UTC)
    except ValueError:
        return None
    return (now or datetime.now(UTC)) - built


def check_signatures(scanner) -> bool:
    """True when the signature database is fresh enough; stale or unknown is reported (Integrations page)."""
    try:
        age = signatures_age(scanner.version())
    except ScannerUnavailable as e:
        health.record("malware_scan", scanner.name, False, str(e))
        return False
    fresh = age is not None and age <= timedelta(hours=settings.scan_signatures_max_age_hours)
    if not fresh:
        log.warning("malware signatures are stale or undated (max %sh)", settings.scan_signatures_max_age_hours)
        health.record("malware_scan", scanner.name, False, "signatures_stale")
    return fresh


def _target_key(conn: psycopg.Connection, upload: dict) -> str | None:
    """What would be served: the processed photo for photos, else the upload's own object."""
    if str(upload["purpose"]) in ("listing_photo", "review_photo"):
        photo = conn.execute("SELECT storage_key FROM photos WHERE upload_id = %s", (upload["id"],)).fetchone()
        return photo["storage_key"] if photo else None
    return upload["object_key"]


def scan_pending(conn: psycopg.Connection, scanner, *, limit: int = 20) -> dict[str, int]:
    """Scan up to `limit` pending uploads, one transaction each. Returns counts per outcome."""
    counts = {"clean": 0, "quarantined": 0, "failed": 0}
    for _ in range(limit):
        upload = conn.execute(
            """SELECT * FROM uploads WHERE scan_status = 'pending' AND status IN ('uploaded', 'processed')
               ORDER BY completed_at, id LIMIT 1 FOR UPDATE SKIP LOCKED""").fetchone()
        if not upload:
            break
        try:
            outcome = scan_upload(conn, scanner, upload)
        except ScannerUnavailable:
            conn.rollback()
            counts["failed"] += 1
            break  # clamd is down: try again on the next pass
        counts[outcome] += 1
        conn.commit()
    return counts


def scan_upload(conn: psycopg.Connection, scanner, upload: dict) -> str:
    """Scan one completed upload (row locked by the caller) in the caller's transaction.
    Returns 'clean' or 'quarantined'; raises ScannerUnavailable (nothing changed)."""
    key = _target_key(conn, upload)
    try:
        # A photo already rejected by a moderator has no file left: nothing can be served.
        result = scanner.scan(storage.get_bytes(key)) if key else ScanResult(True, None, "none")
    except ScannerUnavailable as e:
        health.record("malware_scan", scanner.name, False, str(e))
        raise
    health.record("malware_scan", scanner.name, True)
    if not result.clean:
        quarantine(conn, upload, key, result)
        return "quarantined"
    conn.execute("""UPDATE uploads SET scan_status = 'clean', scanned_at = now(), scan_engine = %s
                    WHERE id = %s""", (result.engine, upload["id"]))
    return "clean"


def quarantine(conn: psycopg.Connection, upload: dict, key: str | None, result: ScanResult) -> None:
    upload_id: UUID = upload["id"]
    target = f"{QUARANTINE_PREFIX}{upload_id}"
    if key:
        storage.copy_private(key, target)
        try:
            storage.delete(key)
        except Exception as e:  # noqa: BLE001 - e.g. the 7-day lock on files/: the row below still blocks it
            log.warning("quarantined file not deleted yet: %s", health.code_for(e))
    photo = conn.execute("SELECT id, media_key FROM photos WHERE upload_id = %s", (upload_id,)).fetchone()
    if photo:
        if photo["media_key"]:  # scanned after approval (uploads from before scanning existed)
            storage.delete(photo["media_key"], bucket=storage.media_bucket())
        conn.execute("""UPDATE photos SET status = 'rejected', rejection_reason = %s, storage_key = NULL,
                               media_key = NULL, reviewed_at = now() WHERE id = %s""",
                     (QUARANTINE_REASON, photo["id"]))
    conn.execute(
        """UPDATE uploads SET scan_status = 'quarantined', scanned_at = now(), scan_engine = %s,
                              scan_signature = %s, object_key = %s WHERE id = %s""",
        (result.engine, result.signature, target, upload_id))
    detail = {"purpose": str(upload["purpose"]), "signature": result.signature, "engine": result.engine,
              "upload_ref": refs.from_uuid("UP", upload_id)}  # the reference in the admin email
    audit(conn, None, "upload.quarantined", "upload", str(upload_id), detail)
    security_event("malware_found", user_id=upload["uploaded_by"], upload_id=str(upload_id),
                   purpose=str(upload["purpose"]), signature=result.signature)
    _tell_people(conn, upload)
    _alert_admins(conn, upload_id, str(upload["purpose"]), result.signature or "")


def _tell_people(conn: psycopg.Connection, upload: dict) -> None:
    from app.requests import send_to_user  # app.requests imports notifications; keep the import local

    people = {upload["uploaded_by"]}
    if upload["operator_id"]:
        people |= {r["user_id"] for r in conn.execute(
            """SELECT user_id FROM role_grants WHERE operator_id = %s AND role = 'owner' AND revoked_at IS NULL""",
            (upload["operator_id"],)).fetchall()}
    for uid in sorted(people, key=str):
        send_to_user(conn, uid, "upload.quarantined", {}, dedupe=f"upload.quarantined:{upload['id']}:{uid}")


def _alert_admins(conn: psycopg.Connection, upload_id: UUID, purpose: str, signature: str) -> None:
    from app.notifications.service import notify

    admins = conn.execute(
        """SELECT DISTINCT u.id, u.email, u.language FROM role_grants g JOIN users u ON u.id = g.user_id
           WHERE g.role = 'platform_admin' AND g.revoked_at IS NULL AND u.active AND u.email_verified_at IS NOT NULL
           ORDER BY u.id""").fetchall()
    for a in admins:
        notify(conn, event_key="admin.malware_found", channels=["email_ses"], language=a["language"],
               variables={"upload": refs.from_uuid("UP", upload_id), "purpose": purpose, "signature": signature},
               to_email=a["email"], user_id=a["id"], dedupe_key=f"admin.malware_found:{upload_id}:{a['id']}")
