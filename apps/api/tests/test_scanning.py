"""Malware scanning of uploads (app/scanning.py, docs/adr/0026), against the real clamd from docker-compose/CI.

The EICAR test file is the industry-standard harmless "virus": every scanner reports it."""
import logging
from datetime import UTC, datetime, timedelta
from uuid import UUID

import psycopg
import pytest
from psycopg.rows import dict_row

from app import refs, scanning, storage
from app.config import Settings, check_production_settings, settings
from tests.conftest import TEST_DSN, scan_now
from tests.test_uploads import _resident_id, upload

EICAR = scanning.EICAR
# A PDF whose content stream is the EICAR string: clamd parses PDFs and finds it.
INFECTED_PDF = (b"%PDF-1.4\n1 0 obj\n<< /Length 68 >>\nstream\n" + EICAR + b"\nendstream\nendobj\n"
                b"trailer\n<< /Root 1 0 R >>\n%%EOF\n")
CLEAN_PDF = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n"


@pytest.fixture(scope="module", autouse=True)
def buckets():
    storage.ensure_bucket()


def test_the_scanner_finds_eicar_and_passes_clean_files():
    scanner = scanning.build_scanner()
    assert scanner.name == settings.malware_scanner
    found = scanner.scan(EICAR)
    assert not found.clean and "Eicar" in found.signature
    assert not scanner.scan(INFECTED_PDF).clean
    clean = scanner.scan(CLEAN_PDF)
    assert clean.clean and clean.signature is None and clean.engine
    # clamd reports when its signature database was built (the daily-update check reads it).
    assert scanning.signatures_age(scanner.version()) is not None


def test_simulated_scanner_is_refused_in_production(monkeypatch):
    s = Settings()
    monkeypatch.setattr(s, "app_env", "production")
    monkeypatch.setattr(s, "malware_scanner", "simulated")
    assert "MALWARE_SCANNER must be 'clamav' in production" in check_production_settings(s)
    monkeypatch.setattr(s, "malware_scanner", "clamav")
    assert "MALWARE_SCANNER must be 'clamav' in production" not in check_production_settings(s)


def test_infected_pdf_is_quarantined_people_told_admins_alerted_and_audited(client, db, world, girls_pg, caplog):
    caplog.set_level(logging.WARNING, logger="app.security.events")
    db.execute("UPDATE users SET email = 'admin@nivasgo.example', email_verified_at = now() WHERE id = %s",
               (world["admin"]["id"],))
    h, pid = world["warden"]["h"], girls_pg["property"]["id"]
    t = upload(client, world["owner"]["h"], INFECTED_PDF, purpose="compliance_doc", content_type="application/pdf",
               property_id=pid)
    done = client.post(f"/v1/uploads/{t['upload_id']}/complete", headers=world["owner"]["h"], json={}).json()
    assert done["status"] == "uploaded" and done["scan_status"] == "pending"
    key = db.execute("SELECT object_key FROM uploads WHERE id = %s", (t["upload_id"],)).fetchone()[0]

    # Before the scan: nobody can open it.
    early = client.get(f"/v1/files/{t['upload_id']}", headers=h)
    assert early.status_code == 409 and early.json()["code"] == "file_scan_pending"

    assert scan_now() == {"clean": 0, "quarantined": 1, "failed": 0}
    row = db.execute("SELECT scan_status, scan_signature, object_key, scanned_at FROM uploads WHERE id = %s",
                     (t["upload_id"],)).fetchone()
    assert row[0] == "quarantined" and "Eicar" in row[1] and row[3] is not None
    assert row[2] == f"quarantine/{t['upload_id']}"
    assert storage.exists(row[2]) and not storage.exists(key)  # moved out of reach

    after = client.get(f"/v1/files/{t['upload_id']}", headers=world["owner"]["h"])
    assert after.status_code == 410 and after.json()["code"] == "file_quarantined"

    audit = db.execute("SELECT actor_id, detail FROM audit_log WHERE action = 'upload.quarantined'").fetchall()
    assert len(audit) == 1 and audit[0][0] is None and audit[0][1]["purpose"] == "compliance_doc"
    told = db.execute("""SELECT recipient_user_id, channel::text FROM notifications_outbox
                         WHERE event_key = 'upload.quarantined' ORDER BY recipient_user_id""").fetchall()
    assert told == [(world["owner"]["id"], "sms_dlt")]  # the uploader is the owner: told once
    alert = db.execute("""SELECT recipient_user_id, variables FROM notifications_outbox
                          WHERE event_key = 'admin.malware_found'""").fetchall()
    assert len(alert) == 1 and alert[0][0] == world["admin"]["id"]
    assert alert[0][1] == {"upload": refs.from_uuid("UP", UUID(t["upload_id"])), "purpose": "compliance_doc",
                           "signature": row[1]}
    events = [r.getMessage() for r in caplog.records if "malware_found" in r.getMessage()]
    assert len(events) == 1 and t["upload_id"] in events[0]


def test_a_wardens_infected_upload_tells_the_warden_and_the_owner(client, db, world, girls_pg):
    # Images are re-encoded at upload (they cannot carry EICAR); a warden's ID document can.
    rid, _ = _resident_id(client, world, girls_pg)
    t = upload(client, world["warden"]["h"], INFECTED_PDF, purpose="id_document", content_type="application/pdf",
               resident_id=rid, doc_kind="passport")
    client.post(f"/v1/uploads/{t['upload_id']}/complete", headers=world["warden"]["h"], json={})
    assert scan_now()["quarantined"] == 1
    told = {r[0] for r in db.execute("""SELECT recipient_user_id FROM notifications_outbox
                                        WHERE event_key = 'upload.quarantined'""").fetchall()}
    assert told == {world["warden"]["id"], world["owner"]["id"]}  # never the other operator's owner


def test_clean_pdf_becomes_viewable_after_the_scan(client, db, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    t = upload(client, h, CLEAN_PDF, purpose="compliance_doc", content_type="application/pdf", property_id=pid)
    client.post(f"/v1/uploads/{t['upload_id']}/complete", headers=h, json={})
    assert scan_now() == {"clean": 1, "quarantined": 0, "failed": 0}
    engine = db.execute("SELECT scan_engine FROM uploads WHERE id = %s", (t["upload_id"],)).fetchone()[0]
    assert engine  # which signatures said so
    assert client.get(f"/v1/files/{t['upload_id']}", headers=h).status_code == 200
    assert scan_now() == {"clean": 0, "quarantined": 0, "failed": 0}  # scanned once


def test_scanner_down_leaves_files_unviewable_and_is_reported(client, db, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    t = upload(client, h, CLEAN_PDF, purpose="compliance_doc", content_type="application/pdf", property_id=pid)
    client.post(f"/v1/uploads/{t['upload_id']}/complete", headers=h, json={})
    down = scanning.ClamAV("127.0.0.1", 1, timeout=2)  # nothing listens there
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        assert scanning.scan_pending(c, down) == {"clean": 0, "quarantined": 0, "failed": 1}
    assert db.execute("SELECT scan_status FROM uploads WHERE id = %s", (t["upload_id"],)).fetchone()[0] == "pending"
    assert client.get(f"/v1/files/{t['upload_id']}", headers=h).json()["code"] == "file_scan_pending"  # fail closed
    events = db.execute("""SELECT ok, code FROM integration_events WHERE service = 'malware_scan'
                           AND adapter = 'clamav' AND NOT ok""").fetchall()
    assert events and events[-1][1]  # a short code, never content


def test_infected_photo_already_public_is_withdrawn(client, db, world, girls_pg):
    """Uploads from before scanning existed are scanned too; a bad approved photo leaves the CDN."""
    pid = girls_pg["property"]["id"]
    uid = db.execute(
        """INSERT INTO uploads (purpose, status, uploaded_by, operator_id, property_id, content_type, size_bytes,
                                object_key, completed_at)
           VALUES ('listing_photo', 'processed', %s, %s, %s, 'image/jpeg', 10, 'raw/old', now()) RETURNING id""",
        (world["owner"]["id"], world["operator_id"], pid)).fetchone()[0]
    storage.put_bytes("photos/old.webp", EICAR, "image/webp")
    storage.publish_to_media("photos/old.webp", "p/old.webp")
    db.execute("""INSERT INTO photos (property_id, upload_id, storage_key, media_key, label, status, width, height,
                                      uploaded_by)
                  VALUES (%s, %s, 'photos/old.webp', 'p/old.webp', 'room', 'approved', 10, 10, %s)""",
               (pid, uid, world["owner"]["id"]))
    assert scan_now()["quarantined"] == 1
    photo = db.execute("SELECT status, media_key, storage_key, rejection_reason FROM photos").fetchone()
    assert photo[:3] == ("rejected", None, None) and "malware" in photo[3]
    assert not storage.exists("p/old.webp", bucket=storage.media_bucket())


def test_signature_age_from_clamd_version():
    now = datetime(2026, 12, 2, 12, 0, tzinfo=UTC)
    assert scanning.signatures_age("ClamAV 1.5.5/28196/Sun Nov 29 06:25:42 2026", now) == \
        now - datetime(2026, 11, 29, 6, 25, 42, tzinfo=UTC)
    assert scanning.signatures_age("ClamAV 1.5.5", now) is None

    class Stale:
        name = "stale"

        def version(self):
            return f"ClamAV 1.5.5/1/{(datetime.now(UTC) - timedelta(days=3)):%a %b %d %H:%M:%S %Y}"

    assert scanning.check_signatures(Stale()) is False


def test_health_record_never_waits_on_a_lock_held_by_the_caller(db):
    """The seed's reset TRUNCATEs every table in one transaction and then scans uploads; the scan records
    health on a second connection. That write used to wait for the caller's own lock forever."""
    import time

    from app.integrations import health

    health._last_ok.clear()
    with psycopg.connect(TEST_DSN) as holder:
        holder.execute("TRUNCATE integration_events")  # ACCESS EXCLUSIVE until rollback
        started = time.monotonic()
        health.record("malware_scan", "lock_test", True)
        assert time.monotonic() - started < 10
        holder.rollback()
