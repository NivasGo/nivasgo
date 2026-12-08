"""Malware scanning of uploads (app/scanning.py, docs/adr/0026 + amendment), on real Postgres and MinIO.

QA and PROD read the verdict tag GuardDuty Malware Protection for S3 writes (GuardDutyMalwareScanStatus). Here the
`simulated` adapter writes the same tag on MinIO (EICAR -> THREATS_FOUND) and reads it the same way, and tests that
play GuardDuty write the tag themselves and use the `guardduty` adapter. The EICAR test file is the
industry-standard harmless "virus"."""
import logging
from datetime import UTC, datetime, timedelta
from uuid import UUID

import psycopg
import pytest
from psycopg.rows import dict_row

from app import refs, scanning, storage
from app.config import Settings, check_production_settings, settings
from tests.conftest import TEST_DSN, scan_now
from tests.test_uploads import _resident_id, jpeg_with_gps, upload

EICAR = scanning.EICAR
# A PDF whose content stream is the EICAR string.
INFECTED_PDF = (b"%PDF-1.4\n1 0 obj\n<< /Length 68 >>\nstream\n" + EICAR + b"\nendstream\nendobj\n"
                b"trailer\n<< /Root 1 0 R >>\n%%EOF\n")
CLEAN_PDF = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n"
NONE = {"clean": 0, "quarantined": 0, "failed": 0, "waiting": 0, "unavailable": 0}


@pytest.fixture(scope="module", autouse=True)
def buckets():
    storage.ensure_bucket()


def counts(**changed) -> dict:
    return NONE | changed


def guardduty_pass() -> dict:
    """One worker pass with the adapter QA and PROD run: it only reads tags, never writes them."""
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        return scanning.scan_pending(c, scanning.GuardDuty())


def pdf_upload(client, world, girls_pg, data=CLEAN_PDF) -> tuple[str, str]:
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    t = upload(client, h, data, purpose="compliance_doc", content_type="application/pdf", property_id=pid)
    done = client.post(f"/v1/uploads/{t['upload_id']}/complete", headers=h, json={}).json()
    assert done["scan_status"] == "pending"
    return t["upload_id"], _key(t["upload_id"])


def _key(upload_id) -> str:
    with psycopg.connect(TEST_DSN) as c:
        return c.execute("SELECT object_key FROM uploads WHERE id = %s", (upload_id,)).fetchone()[0]


def test_tests_run_the_simulated_guardduty_stand_in():
    scanner = scanning.build_scanner()
    assert settings.malware_scanner == "simulated" and isinstance(scanner, scanning.GuardDuty)


def test_production_accepts_guardduty_or_clamav_and_refuses_simulated(monkeypatch):
    s = Settings()
    monkeypatch.setattr(s, "app_env", "production")
    problem = "MALWARE_SCANNER must be 'guardduty' or 'clamav' in production"
    monkeypatch.setattr(s, "malware_scanner", "simulated")
    assert problem in check_production_settings(s)
    for ok in ("guardduty", "clamav"):
        monkeypatch.setattr(s, "malware_scanner", ok)
        assert problem not in check_production_settings(s)
    assert Settings().malware_scanner == "simulated"  # tests; the code default is guardduty (fail closed)


def test_simulated_writes_the_guardduty_tag_then_reads_it(client, world, girls_pg):
    clean_id, clean_key = pdf_upload(client, world, girls_pg)
    bad_id, bad_key = pdf_upload(client, world, girls_pg, INFECTED_PDF)
    assert storage.get_tag(clean_key, scanning.TAG) is None  # nothing before the scan
    assert scan_now() == counts(clean=1, quarantined=1)
    assert storage.get_tag(clean_key, scanning.TAG) == "NO_THREATS_FOUND"
    assert storage.get_tag(f"quarantine/{bad_id}", scanning.TAG) is None  # the quarantine copy drops tags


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

    assert scan_now() == counts(quarantined=1)
    row = db.execute("SELECT scan_status, scan_signature, object_key, scanned_at FROM uploads WHERE id = %s",
                     (t["upload_id"],)).fetchone()
    assert row[0] == "quarantined" and row[1] == "Simulated THREATS_FOUND" and row[3] is not None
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
    upload_id, _ = pdf_upload(client, world, girls_pg)
    assert scan_now() == counts(clean=1)
    engine = db.execute("SELECT scan_engine FROM uploads WHERE id = %s", (upload_id,)).fetchone()[0]
    assert engine == "Simulated"  # which scanner said so
    assert client.get(f"/v1/files/{upload_id}", headers=world["owner"]["h"]).status_code == 200
    assert scan_now() == NONE  # scanned once


def test_guardduty_no_tag_yet_stays_pending_then_clean_tag_makes_it_usable(client, db, world, girls_pg):
    h = world["owner"]["h"]
    upload_id, key = pdf_upload(client, world, girls_pg)
    assert guardduty_pass() == counts(waiting=1)  # GuardDuty has not tagged it yet: nothing changes
    assert db.execute("SELECT scan_status FROM uploads WHERE id = %s", (upload_id,)).fetchone()[0] == "pending"
    assert client.get(f"/v1/files/{upload_id}", headers=h).json()["code"] == "file_scan_pending"
    storage.put_tag(key, scanning.TAG, "NO_THREATS_FOUND")  # what GuardDuty writes after a clean scan
    assert guardduty_pass() == counts(clean=1)
    assert db.execute("SELECT scan_engine FROM uploads WHERE id = %s", (upload_id,)).fetchone()[0] == "GuardDuty"
    assert client.get(f"/v1/files/{upload_id}", headers=h).status_code == 200


def test_guardduty_threats_found_is_quarantined_like_any_infected_file(client, db, world, girls_pg, caplog):
    caplog.set_level(logging.WARNING, logger="app.security.events")
    upload_id, key = pdf_upload(client, world, girls_pg)
    storage.put_tag(key, scanning.TAG, "THREATS_FOUND")
    assert guardduty_pass() == counts(quarantined=1)
    row = db.execute("SELECT scan_status, scan_signature, object_key FROM uploads WHERE id = %s",
                     (upload_id,)).fetchone()
    assert row == ("quarantined", "GuardDuty THREATS_FOUND", f"quarantine/{upload_id}")
    assert storage.exists(row[2]) and not storage.exists(key)
    assert client.get(f"/v1/files/{upload_id}", headers=world["owner"]["h"]).json()["code"] == "file_quarantined"
    assert db.execute("SELECT count(*) FROM notifications_outbox WHERE event_key = 'upload.quarantined'"
                      ).fetchone()[0] == 1
    assert any("malware_found" in r.getMessage() for r in caplog.records)


@pytest.mark.parametrize("tag, code, healthy", [("UNSUPPORTED", "unsupported", True),
                                                ("ACCESS_DENIED", "access_denied", False),
                                                ("FAILED", "failed", False)])
def test_guardduty_without_a_verdict_is_never_usable_and_recorded(client, db, world, girls_pg, caplog,
                                                                    tag, code, healthy):
    caplog.set_level(logging.WARNING, logger="app.security.events")
    upload_id, key = pdf_upload(client, world, girls_pg)
    storage.put_tag(key, scanning.TAG, tag)
    assert guardduty_pass() == counts(failed=1)
    row = db.execute("SELECT scan_status, scan_failure, scanned_at FROM uploads WHERE id = %s",
                     (upload_id,)).fetchone()
    assert row[:2] == ("failed", code) and row[2] is not None
    got = client.get(f"/v1/files/{upload_id}", headers=world["owner"]["h"])
    assert got.status_code == 422 and got.json()["code"] == "file_scan_failed"  # the owner is told why
    assert "check this file for viruses" in got.json()["detail"]
    audit = db.execute("SELECT actor_id, detail FROM audit_log WHERE action = 'upload.scan_failed'").fetchall()
    assert len(audit) == 1 and audit[0][0] is None and audit[0][1]["code"] == code
    events = [r.getMessage() for r in caplog.records if "malware_scan_failed" in r.getMessage()]
    assert len(events) == 1 and upload_id in events[0] and f"\"reason\": \"{code}\"" in events[0]
    ok = db.execute("""SELECT ok FROM integration_events WHERE service = 'malware_scan' AND adapter = 'guardduty'
                       AND NOT ok""").fetchall()
    assert bool(ok) is not healthy  # a scanner problem shows on the admin Integrations page
    assert guardduty_pass() == NONE  # decided once


def test_guardduty_verdict_that_never_arrives_times_out_as_failed(client, db, world, girls_pg):
    upload_id, _ = pdf_upload(client, world, girls_pg)
    late = datetime.now(UTC) - timedelta(minutes=settings.scan_result_timeout_minutes + 1)
    db.execute("UPDATE uploads SET completed_at = %s WHERE id = %s", (late, upload_id))
    assert guardduty_pass() == counts(failed=1)
    assert db.execute("SELECT scan_status, scan_failure FROM uploads WHERE id = %s",
                      (upload_id,)).fetchone() == ("failed", "timeout")
    assert client.get(f"/v1/files/{upload_id}", headers=world["owner"]["h"]).json()["code"] == "file_scan_failed"


def test_photo_without_a_verdict_is_rejected_with_the_reason_and_its_files_deleted(client, db, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    t = upload(client, h, jpeg_with_gps(), purpose="listing_photo", content_type="image/jpeg", property_id=pid)
    photo = client.post(f"/v1/uploads/{t['upload_id']}/complete", headers=h, json={"label": "room"}).json()["photo"]
    key = db.execute("SELECT storage_key FROM photos WHERE id = %s", (photo["id"],)).fetchone()[0]
    storage.put_tag(key, scanning.TAG, "UNSUPPORTED")  # GuardDuty tags what would be served: the processed WebP
    assert guardduty_pass() == counts(failed=1)
    listed = client.get(f"/v1/properties/{pid}/photos", headers=h).json()[0]
    assert listed["status"] == "rejected" and listed["scan_status"] == "failed" and listed["url"] is None
    assert listed["rejection_reason"] == scanning.SCAN_FAILED_REASON  # always give the reason
    assert not storage.exists(key)


def test_approved_photo_reaches_the_cdn_without_the_scan_tag(client, db, world, girls_pg):
    """publish_to_media must not copy GuardDuty's tag: the instance role may not read or write tags there."""
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    t = upload(client, h, jpeg_with_gps(), purpose="listing_photo", content_type="image/jpeg", property_id=pid)
    photo = client.post(f"/v1/uploads/{t['upload_id']}/complete", headers=h, json={"label": "room"}).json()["photo"]
    assert scan_now() == counts(clean=1)
    assert client.post(f"/v1/admin/photos/{photo['id']}/approve", headers=world["admin"]["h"]).status_code == 200
    media_key = db.execute("SELECT media_key FROM photos WHERE id = %s", (photo["id"],)).fetchone()[0]
    tags = storage.internal().get_object_tagging(Bucket=storage.media_bucket(), Key=media_key)["TagSet"]
    assert tags == []


def test_scanner_down_leaves_files_unviewable_and_is_reported(client, db, world, girls_pg):
    upload_id, _ = pdf_upload(client, world, girls_pg)
    down = scanning.ClamAV("127.0.0.1", 1, timeout=2)  # the clamav option, with nothing listening there
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        assert scanning.scan_pending(c, down) == counts(unavailable=1)
    assert db.execute("SELECT scan_status FROM uploads WHERE id = %s", (upload_id,)).fetchone()[0] == "pending"
    h = world["owner"]["h"]
    assert client.get(f"/v1/files/{upload_id}", headers=h).json()["code"] == "file_scan_pending"  # fail closed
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


def test_signature_age_from_clamd_version():  # the clamav option's daily-update check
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
