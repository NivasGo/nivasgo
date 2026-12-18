"""Retention (pending legal review; both periods are settings).

1. ID document images (uploads.purpose = 'id_document'): deleted ID_DOCUMENT_RETENTION_DAYS (90)
   after the resident's last move-out (or after upload, if they never moved in).
2. Resident register DATA (name, phone, address, masked ID, emergency contact...): anonymised
   RESIDENT_REGISTER_RETENTION_DAYS (3 years) after the last move-out. Police rules may require
   keeping the register longer: check before lowering it. Stays and the ledger keep their rows; they
   reference the resident id, not personal data.
3. Uploads never completed within a day: object removed, status 'expired'.
4. Owners' UPI names and UPI IDs (operator_upi_ids): 8 years after the UPI ID stopped being used (replaced or
   refused, and the last payment sent to it; period awaiting CA confirmation), the name becomes "Removed" and the
   UPI ID is masked to "******" + last 4 before the @ + "@handle", through the one database path that allows it,
   remove_expired_upi_names() (migrations 068, 069; ADR 0034).

5. Guest requests waiting for their emailed link (guest_requests): deleted a day after the link expired.

Every deletion/anonymisation of shared data is written to audit_log (actor NULL = system).
"""
import logging

import psycopg

from app import storage
from app.auth import audit
from app.config import settings
from app.routers import support

log = logging.getLogger(__name__)


def _delete_object(key: str) -> None:
    try:
        storage.delete(key)
    except Exception:  # noqa: BLE001 - storage may be unreachable; the row still records intent
        log.warning("retention: could not delete object %s", key)


def delete_expired_id_documents(conn: psycopg.Connection) -> int:
    rows = conn.execute(
        """SELECT u.id, u.object_key, u.resident_id FROM uploads u
           WHERE u.purpose = 'id_document' AND u.status IN ('uploaded', 'processed')
             AND NOT EXISTS (SELECT 1 FROM stays s WHERE s.resident_id = u.resident_id AND s.move_out_date IS NULL)
             AND coalesce((SELECT max(s.move_out_date) FROM stays s WHERE s.resident_id = u.resident_id),
                          u.created_at::date) < current_date - %s
           FOR UPDATE OF u SKIP LOCKED""", (settings.id_document_retention_days,)).fetchall()
    for r in rows:
        _delete_object(r["object_key"])
        conn.execute("""UPDATE uploads SET status = 'deleted', deleted_at = now(), delete_reason = 'retention'
                        WHERE id = %s""", (r["id"],))
        audit(conn, None, "file.deleted", "upload", str(r["id"]),
              {"purpose": "id_document", "reason": "retention", "retention_days": settings.id_document_retention_days,
               "resident_id": str(r["resident_id"])})
    return len(rows)


def anonymize_expired_residents(conn: psycopg.Connection) -> int:
    rows = conn.execute(
        """SELECT r.id FROM residents r
           WHERE r.anonymized_at IS NULL
             AND EXISTS (SELECT 1 FROM stays s WHERE s.resident_id = r.id)
             AND NOT EXISTS (SELECT 1 FROM stays s WHERE s.resident_id = r.id AND s.move_out_date IS NULL)
             AND (SELECT max(s.move_out_date) FROM stays s WHERE s.resident_id = r.id) < current_date - %s
           FOR UPDATE SKIP LOCKED""", (settings.resident_register_retention_days,)).fetchall()
    for r in rows:
        conn.execute(
            """UPDATE residents SET full_name = '[deleted]', phone = 'deleted:' || id::text,
                   id_masked = 'XXXX-XXXX-XXXX', id_reference = NULL, permanent_address = '[deleted]',
                   occupation = NULL,
                   employer_or_institute = NULL, emergency_contact_name = '[deleted]',
                   emergency_contact_phone = '[deleted]', anonymized_at = now()
               WHERE id = %s""", (r["id"],))
        # The signed paper consent form carries the name and signature: it goes with the rest (ADR 0037).
        form = conn.execute("""SELECT u.id, u.object_key FROM residents res
                               JOIN uploads u ON u.id = res.consent_upload_id
                               WHERE res.id = %s AND u.status <> 'deleted'""", (r["id"],)).fetchone()
        if form:
            _delete_object(form["object_key"])
            conn.execute("""UPDATE uploads SET status = 'deleted', deleted_at = now(), delete_reason = 'retention'
                            WHERE id = %s""", (form["id"],))
            audit(conn, None, "file.deleted", "upload", str(form["id"]),
                  {"purpose": "consent_form", "reason": "retention", "resident_id": str(r["id"])})
        audit(conn, None, "resident.anonymized", "resident", str(r["id"]),
              {"reason": "retention", "retention_days": settings.resident_register_retention_days})
    return len(rows)


def expire_abandoned_uploads(conn: psycopg.Connection) -> int:
    rows = conn.execute(
        """SELECT id, object_key FROM uploads WHERE status = 'pending_upload' AND created_at < now() - interval '1 day'
           FOR UPDATE SKIP LOCKED""").fetchall()
    for r in rows:
        _delete_object(r["object_key"])
        conn.execute("UPDATE uploads SET status = 'expired' WHERE id = %s", (r["id"],))
    return len(rows)


def remove_expired_upi_names(conn: psycopg.Connection) -> int:
    ids = [str(r["remove_expired_upi_names"]) for r in conn.execute("SELECT remove_expired_upi_names()").fetchall()]
    if ids:
        audit(conn, None, "retention.upi_names_removed", "operator_upi_ids", None, {"rows": ids})
    return len(ids)


def purge_guest_requests(conn: psycopg.Connection) -> int:
    """Guest requests (docs/adr/0036 §6) a day after their link expired, confirmed or not: a confirmed one lives on
    as its visit or booking, an unconfirmed one never reached anyone. No audit row: nothing was shared."""
    return conn.execute("DELETE FROM guest_requests WHERE expires_at < now() - interval '1 day'").rowcount


def run(conn: psycopg.Connection) -> dict[str, int]:
    return {"id_documents_deleted": delete_expired_id_documents(conn),
            "upi_names_removed": remove_expired_upi_names(conn),
            "residents_anonymized": anonymize_expired_residents(conn),
            "uploads_expired": expire_abandoned_uploads(conn),
            "guest_requests_purged": purge_guest_requests(conn),
            **support.purge_expired(conn)}
