"""Malware scanning of uploads (docs/adr/0026 and its amendment, docs/adr/0033).

Every completed upload starts with scan_status 'pending'. The worker (jobs/scan_uploads.py) asks the configured
scanner for a verdict on what would be served, and nothing is usable before the verdict is clean:

- clean: scan_status 'clean'; GET /v1/files/{id}, the pending-photo preview and photo approval now work;
- infected: the object moves to quarantine/<upload id> in the private bucket (never served; the bucket's
  lifecycle deletes it after 30 days), a photo is rejected with the reason, the uploader and the operator's
  owners are told, platform admins are alerted, and it is audited and logged as a security event;
- no verdict possible (GuardDuty tags UNSUPPORTED, ACCESS_DENIED or FAILED) or no verdict within
  SCAN_RESULT_TIMEOUT_MINUTES: scan_status 'failed' with the reason code in scan_failure. Never usable; a photo
  is rejected with the reason, documents answer `file_scan_failed`; audited and logged as a security event;
- no verdict yet: nothing changes (the file stays unviewable) and the next pass asks again;
- scanner unreachable: nothing changes, retried (fail closed); the failure goes to integration_events (codes only).

What is checked is what would be served: PDFs as uploaded (raw/), images after app/photos.py re-encoded them
(photos/, files/; their raw originals, with location data, are deleted at upload time).

Adapters (MALWARE_SCANNER):
- `guardduty` (QA, PROD): Amazon GuardDuty Malware Protection for S3 scans every new object under raw/, photos/
  and files/ in the docs bucket and tags it GuardDutyMalwareScanStatus = NO_THREATS_FOUND | THREATS_FOUND |
  UNSUPPORTED | ACCESS_DENIED | FAILED. The worker only reads that tag (infra/terraform/modules/storage).
- `simulated` (local, CI): stands in for GuardDuty by writing the same tag on MinIO (THREATS_FOUND only for the
  EICAR test string), then reads it exactly like `guardduty`. Refused in production.
- `clamav` (kept as an option): streams the object to clamd (INSTREAM over TCP).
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
SCAN_FAILED_REASON = "We could not check this file for viruses, so it was not used. Upload it again."
TAG = "GuardDutyMalwareScanStatus"  # written by GuardDuty Malware Protection for S3 (or the simulated stand-in)
CLEAN, INFECTED = "NO_THREATS_FOUND", "THREATS_FOUND"
FAILURES = {"UNSUPPORTED": "unsupported", "ACCESS_DENIED": "access_denied", "FAILED": "failed"}
_FOUND = re.compile(r"^stream: (.+) FOUND$")


@dataclass(frozen=True)
class ScanResult:
    clean: bool
    signature: str | None
    engine: str
    failure: str | None = None  # set when no verdict was possible: unsupported | access_denied | failed | timeout


class ScannerUnavailable(RuntimeError):
    """The scanner (clamd, or S3 for the verdict tag) could not be reached or answered something unexpected.
    The file stays pending."""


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

    def check(self, key: str) -> ScanResult:
        return self.scan(storage.get_bytes(key))


class GuardDuty:
    """Reads the verdict GuardDuty Malware Protection for S3 tagged the object with. None: no verdict yet."""

    name = "guardduty"
    engine = "GuardDuty"

    def check(self, key: str) -> ScanResult | None:
        try:
            tag = storage.get_tag(key, TAG)
        except Exception as e:  # noqa: BLE001 - S3 down or a missing permission: stays pending (fail closed)
            raise ScannerUnavailable(health.code_for(e)) from e
        if tag is None:
            return None
        if tag == CLEAN:
            return ScanResult(True, None, self.engine)
        if tag == INFECTED:  # the tag carries no malware name
            return ScanResult(False, f"{self.engine} {INFECTED}", self.engine)
        return ScanResult(False, None, self.engine, failure=FAILURES.get(tag, "failed"))


class Simulated(GuardDuty):
    """Local/CI stand-in for GuardDuty: tags the object itself (THREATS_FOUND only for the EICAR test string) the
    first time it is asked, then reads the tag exactly as `guardduty` does. Refused in production."""

    name = "simulated"
    engine = "Simulated"

    def check(self, key: str) -> ScanResult | None:
        if storage.get_tag(key, TAG) is None and storage.exists(key):
            storage.put_tag(key, TAG, INFECTED if EICAR in storage.get_bytes(key) else CLEAN)
        return super().check(key)


def build_scanner():
    if settings.malware_scanner == "simulated":
        return Simulated()
    if settings.malware_scanner == "clamav":
        return ClamAV(settings.clamav_host, settings.clamav_port, settings.clamav_timeout_seconds)
    return GuardDuty()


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


def scan_pending(conn: psycopg.Connection, scanner, *, limit: int = 100) -> dict[str, int]:
    """Check up to `limit` pending uploads, oldest first, one transaction each. Returns counts per outcome:
    clean, quarantined, failed (no verdict possible), waiting (no verdict yet), unavailable (scanner down)."""
    counts = {"clean": 0, "quarantined": 0, "failed": 0, "waiting": 0, "unavailable": 0}
    ids = [r["id"] for r in conn.execute(
        """SELECT id FROM uploads WHERE scan_status = 'pending' AND status IN ('uploaded', 'processed')
           ORDER BY completed_at, id LIMIT %s""", (limit,)).fetchall()]
    conn.commit()
    for upload_id in ids:
        upload = conn.execute("""SELECT * FROM uploads WHERE id = %s AND scan_status = 'pending'
                                 FOR UPDATE SKIP LOCKED""", (upload_id,)).fetchone()
        if not upload:
            conn.commit()
            continue
        try:
            outcome = scan_upload(conn, scanner, upload)
        except ScannerUnavailable:
            conn.rollback()
            counts["unavailable"] += 1
            break  # the scanner is down: try again on the next pass
        counts[outcome] += 1
        conn.commit()
    return counts


def scan_upload(conn: psycopg.Connection, scanner, upload: dict) -> str:
    """Check one completed upload (row locked by the caller) in the caller's transaction. Returns 'clean',
    'quarantined', 'failed' or 'waiting' (no verdict yet: nothing changed); raises ScannerUnavailable."""
    key = _target_key(conn, upload)
    try:
        # A photo already rejected by a moderator has no file left: nothing can be served.
        result = scanner.check(key) if key else ScanResult(True, None, "none")
    except ScannerUnavailable as e:
        health.record("malware_scan", scanner.name, False, str(e))
        raise
    if result is None:
        deadline = upload["completed_at"] + timedelta(minutes=settings.scan_result_timeout_minutes)
        if datetime.now(UTC) < deadline:
            return "waiting"
        result = ScanResult(False, None, scanner.engine, failure="timeout")
    # UNSUPPORTED is about the file; ACCESS_DENIED, FAILED and a timeout point at the scanner's setup.
    health.record("malware_scan", scanner.name, result.failure in (None, "unsupported"), result.failure)
    if result.failure:
        fail(conn, upload, result)
        return "failed"
    if not result.clean:
        quarantine(conn, upload, key, result)
        return "quarantined"
    conn.execute("""UPDATE uploads SET scan_status = 'clean', scanned_at = now(), scan_engine = %s
                    WHERE id = %s""", (result.engine, upload["id"]))
    return "clean"


def fail(conn: psycopg.Connection, upload: dict, result: ScanResult) -> None:
    """No verdict was possible: the file is never usable. A photo is rejected with the reason and its files
    deleted; a document stays where it is, unreadable (`file_scan_failed`). Codes only in the logs."""
    upload_id: UUID = upload["id"]
    photo = conn.execute("SELECT id, storage_key, media_key FROM photos WHERE upload_id = %s",
                         (upload_id,)).fetchone()
    if photo:
        from app.photos import VARIANTS, variant_key

        for key, bucket in ((photo["storage_key"], None), (photo["media_key"], storage.media_bucket())):
            for k in ([key, *(variant_key(key, v) for v in VARIANTS)] if key else []):
                try:
                    storage.delete(k, bucket=bucket)
                except Exception as e:  # noqa: BLE001 - storage down: the rows below still block every read
                    log.warning("unscanned photo file not deleted yet: %s", health.code_for(e))
        conn.execute("""UPDATE photos SET status = 'rejected', rejection_reason = %s, storage_key = NULL,
                               media_key = NULL, reviewed_at = now() WHERE id = %s""",
                     (SCAN_FAILED_REASON, photo["id"]))
    conn.execute("""UPDATE uploads SET scan_status = 'failed', scanned_at = now(), scan_engine = %s,
                                       scan_failure = %s WHERE id = %s""",
                 (result.engine, result.failure, upload_id))
    audit(conn, None, "upload.scan_failed", "upload", str(upload_id),
          {"purpose": str(upload["purpose"]), "code": result.failure, "engine": result.engine,
           "upload_ref": refs.from_uuid("UP", upload_id)})
    security_event("malware_scan_failed", user_id=upload["uploaded_by"], upload_id=str(upload_id),
                   purpose=str(upload["purpose"]), reason=result.failure)  # "code" is redacted as an OTP


def quarantine(conn: psycopg.Connection, upload: dict, key: str | None, result: ScanResult) -> None:
    upload_id: UUID = upload["id"]
    target = f"{QUARANTINE_PREFIX}{upload_id}"
    if key:
        storage.copy_private(key, target)
        try:
            storage.delete(key)
        except Exception as e:  # noqa: BLE001 - storage down: the row below still blocks every read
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
