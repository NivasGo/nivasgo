"""DPDP Act data rights (docs/adr/0021): a copy of your data (export) and erasure.

Export is self-service: the signed-in person downloads everything NivasGo holds about them as
NivasGo (the platform). Each export is recorded as a completed data request and in the audit log.

Erasure is checked and carried out by a platform admin:
- Blocked while the person has an open visit/booking, an active operator/platform role, or a
  pending payment (they are told why).
- Removes: name, phone, email, push tokens, preferences, sessions, OTP codes, shortlist, the text
  and photos of their reviews (their personal photos), the personal details shared with owners on past bookings,
  notes on visits, and the addresses/variables of messages sent to them.
- Listing photos belong to the property: erasing a warden/staff member only clears `uploaded_by` (the photo and
  its master stay). Erasing the sole owner of an operator also deletes the private masters (and renders waiting
  for review) of its listing photos; while a co-owner holds an active owner grant they stay.
- Files are deleted only after the erasure commits (`erase_user` collects them; `delete_files` after commit).
- Keeps, because the law requires it or other people rely on it: payment and invoice records
  (tax law), the audit log, and the PG's own resident register (police rules; the PG is
  responsible for it). The completion message says so.
The user row stays (with no personal data) so ledger and audit references remain valid."""
from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import UUID

import psycopg

from app import photo_edits, uploads
from app.auth import audit
from app.security.tokens import revoke_user_sessions

ERASED_REVIEW_TEXT = "This review was removed at the author's request."
ERASED_NAME = "Former tenant"
KEPT_NOTE = ("Kept as the law requires: payment and invoice records, the audit log, and any resident "
             "register your PG keeps (ask the PG directly about that).")


def _rows(conn, sql: str, params: tuple) -> list[dict]:
    # SQL text from fixed fragments: sql is one of build_export's fixed queries; values are parameters.
    # nosemgrep: nivasgo-sql-built-with-string-formatting
    return [dict(r) for r in conn.execute(sql, params).fetchall()]


def build_export(conn: psycopg.Connection, user_id: UUID) -> dict:
    """Everything NivasGo holds about this person as the platform, in plain JSON."""
    profile = conn.execute(
        """SELECT phone, name, email, language, created_at, last_login_at, terms_version, terms_accepted_at,
                  privacy_version, privacy_accepted_at, quiet_hours_enabled, quiet_hours_start, quiet_hours_end
           FROM users WHERE id = %s""", (user_id,)).fetchone()
    return {
        "generated_at": datetime.now(UTC).isoformat(),
        "profile": dict(profile) if profile else None,
        "roles": _rows(conn, """SELECT g.role::text AS role, o.name AS operator, g.granted_at, g.revoked_at
                                FROM role_grants g LEFT JOIN operators o ON o.id = g.operator_id
                                WHERE g.user_id = %s ORDER BY g.granted_at""", (user_id,)),
        "notification_preferences": _rows(conn, """SELECT category, channel::text AS channel, enabled
                                                   FROM notification_preferences WHERE user_id = %s""", (user_id,)),
        "shortlist": _rows(conn, """SELECT p.name AS property, p.locality, s.created_at FROM shortlists s
                                    JOIN properties p ON p.id = s.property_id WHERE s.user_id = %s
                                    ORDER BY s.created_at""", (user_id,)),
        "room_waitlist": _rows(conn, """SELECT p.name AS property, w.sharing, w.ac, w.attached_bath, w.notices_sent,
                                               w.created_at
                                        FROM room_waitlist w JOIN properties p ON p.id = w.property_id
                                        WHERE w.user_id = %s ORDER BY w.created_at""", (user_id,)),
        "saved_places": _rows(conn, """SELECT label, city_slug, locality_slug, landmark_slug, lat, lng, created_at
                                       FROM saved_places WHERE user_id = %s ORDER BY created_at""", (user_id,)),
        "visits": _rows(conn, """SELECT p.name AS property, v.status::text AS status, v.mode::text AS mode, v.slot_at,
                                        v.note, v.decline_reason, v.cancel_reason, v.cancel_reason_code, v.created_at
                                 FROM visits v JOIN properties p ON p.id = v.property_id
                                 WHERE v.tenant_user_id = %s ORDER BY v.created_at""", (user_id,)),
        "bookings": _rows(conn, """SELECT p.name AS property, b.status::text AS status, b.sharing, b.ac,
                                          b.attached_bath, b.rent_paise, b.deposit_paise, b.booking_amount_paise,
                                          b.move_in_date, b.stay_months, b.tenant_name, b.occupation,
                                          b.employer_or_institute, b.note, b.consent_shared_at, b.decline_reason,
                                          b.cancel_reason, b.cancel_reason_code, b.created_at
                                   FROM bookings b JOIN properties p ON p.id = b.property_id
                                   WHERE b.tenant_user_id = %s ORDER BY b.created_at""", (user_id,)),
        "reviews": _rows(conn, """SELECT p.name AS property, r.safety, r.cleanliness, r.food, r.owner_warden,
                                         r.value, r.deposit_outcome, r.body, r.author_display,
                                         r.status::text AS status, r.moderation_reason, r.created_at
                                  FROM reviews r JOIN properties p ON p.id = r.property_id
                                  WHERE r.author_user_id = %s ORDER BY r.created_at""", (user_id,)),
        "payments": _rows(conn, """SELECT reference, purpose::text AS purpose, amount_paise, status, created_at
                                   FROM payment_orders WHERE payer_user_id = %s ORDER BY created_at""", (user_id,)),
        "disputes": _rows(conn, """SELECT kind, description, status, resolution, created_at, resolved_at
                                   FROM disputes WHERE raised_by = %s ORDER BY created_at""", (user_id,)),
        "messages": _rows(conn, """SELECT event_key, channel::text AS channel, status, created_at, sent_at
                                   FROM notifications_outbox WHERE recipient_user_id = %s
                                   ORDER BY created_at""", (user_id,)),
        "sessions": _rows(conn, """SELECT client, created_at, last_activity_at, revoked_at FROM auth_sessions
                                   WHERE user_id = %s ORDER BY created_at""", (user_id,)),
        "data_requests": _rows(conn, """SELECT kind, status, reason, outcome, requested_at, closed_at
                                        FROM data_requests WHERE user_id = %s ORDER BY requested_at""", (user_id,)),
        "note": "Amounts are in paise (100 paise = ₹1). " + KEPT_NOTE,
    }


def erasure_blockers(conn: psycopg.Connection, user_id: UUID) -> list[str]:
    """Why erasure cannot happen yet (codes, shown to the admin and in the outcome)."""
    blockers = []
    if conn.execute("""SELECT 1 FROM visits WHERE tenant_user_id = %s
                       AND status IN ('requested', 'confirmed', 'new_time_proposed')""", (user_id,)).fetchone():
        blockers.append("open_visit")
    if conn.execute("""SELECT 1 FROM bookings WHERE tenant_user_id = %s
                       AND status IN ('requested', 'accepted', 'confirmed')""", (user_id,)).fetchone():
        blockers.append("open_booking")
    if conn.execute("""SELECT 1 FROM role_grants WHERE user_id = %s AND revoked_at IS NULL
                       AND role <> 'tenant'""", (user_id,)).fetchone():
        blockers.append("active_role")
    # A Pay by UPI order the owner hasn't answered in 30 days no longer holds up erasure (the order is kept as a
    # payment record either way; support follows up with the owner, ADR 0034).
    if conn.execute("""SELECT 1 FROM payment_orders WHERE payer_user_id = %s AND status IN ('created', 'pending')
                       AND (payment_method = 'gateway' OR created_at > now() - interval '30 days')""",
                    (user_id,)).fetchone():
        blockers.append("payment_in_progress")
    if conn.execute("SELECT 1 FROM disputes WHERE raised_by = %s AND status = 'open'", (user_id,)).fetchone():
        blockers.append("open_dispute")
    return blockers


def erase_user(conn: psycopg.Connection, user_id: UUID, actor_id: UUID, *, files: list,
               keep_message: str | None = None) -> dict:
    """Carries out an erasure (caller checked erasure_blockers). Returns counts for the audit log.
    `files`: storage objects to delete; the caller deletes them (photo_edits.delete_files) only AFTER commit.
    `keep_message`: dedupe key of the outcome message to the person, left to be delivered; the cleanup
    job scrubs its address once it has been sent."""
    user = conn.execute("SELECT id, phone, email FROM users WHERE id = %s FOR UPDATE", (user_id,)).fetchone()
    actor = SimpleNamespace(id=actor_id)
    counts: dict[str, int] = {}
    for photo in conn.execute(
            """SELECT ph.id FROM photos ph JOIN reviews r ON r.id = ph.review_id
               WHERE r.author_user_id = %s AND ph.status <> 'rejected'""", (user_id,)).fetchall():
        uploads.reject_photo(conn, actor, photo["id"], "Removed at the author's request (data erasure).", files)
    counts["photo_masters"] = photo_edits.erase_masters(conn, user_id, files)
    counts["reviews"] = conn.execute(
        """UPDATE reviews SET body = %s, author_display = 'Former resident', owner_reply = NULL,
                  owner_reply_by = NULL, owner_reply_at = NULL, flagged_reason = NULL,
                  status = CASE WHEN status IN ('pending', 'published') THEN 'removed' ELSE status END,
                  moderation_reason = coalesce(moderation_reason, 'Removed at the author''s request.'),
                  moderated_by = coalesce(moderated_by, %s), moderated_at = coalesce(moderated_at, now())
           WHERE author_user_id = %s""", (ERASED_REVIEW_TEXT, actor_id, user_id)).rowcount
    counts["bookings"] = conn.execute(
        """UPDATE bookings SET tenant_name = %s, occupation = NULL, employer_or_institute = NULL, note = NULL
           WHERE tenant_user_id = %s""", (ERASED_NAME, user_id)).rowcount
    counts["visits"] = conn.execute("UPDATE visits SET note = NULL WHERE tenant_user_id = %s", (user_id,)).rowcount
    counts["messages"] = conn.execute(
        """UPDATE notifications_outbox SET to_address = 'erased', variables = '{}'::jsonb,
                  status = CASE WHEN status = 'pending' THEN 'cancelled' ELSE status END
           WHERE recipient_user_id = %s AND dedupe_key IS DISTINCT FROM %s""", (user_id, keep_message)).rowcount
    conn.execute("DELETE FROM shortlists WHERE user_id = %s", (user_id,))
    conn.execute("DELETE FROM room_waitlist WHERE user_id = %s", (user_id,))
    conn.execute("DELETE FROM saved_places WHERE user_id = %s", (user_id,))
    conn.execute("DELETE FROM notification_preferences WHERE user_id = %s", (user_id,))
    conn.execute("DELETE FROM push_tokens WHERE user_id = %s", (user_id,))
    conn.execute("DELETE FROM known_devices WHERE user_id = %s", (user_id,))
    conn.execute("DELETE FROM idempotency_keys WHERE user_id = %s", (user_id,))
    conn.execute("DELETE FROM user_totp WHERE user_id = %s", (user_id,))
    # Codes and verify links: by phone, by email (login codes) and the account's own (contact changes).
    conn.execute("DELETE FROM otp_challenges WHERE user_id = %s OR phone = %s OR email = %s",
                 (user_id, user["phone"] if user else None, user["email"] if user else None))
    if user and user["phone"]:
        conn.execute("DELETE FROM signup_tickets WHERE phone = %s", (user["phone"],))
    conn.execute("DELETE FROM password_resets WHERE user_id = %s", (user_id,))
    counts["sessions"] = revoke_user_sessions(conn, user_id, "erased")
    conn.execute("UPDATE role_grants SET revoked_at = now(), revoked_by = %s, revoke_reason = 'Data erasure' "
                 "WHERE user_id = %s AND revoked_at IS NULL", (actor_id, user_id))
    conn.execute("UPDATE residents SET user_id = NULL WHERE user_id = %s", (user_id,))  # ADR 0036 §8
    conn.execute("""UPDATE users SET phone = NULL, phone_verified_at = NULL, name = NULL, email = NULL,
                           email_verified_at = NULL, password_hash = NULL, password_changed_at = NULL,
                           active = false, erased_at = now() WHERE id = %s""", (user_id,))
    audit(conn, actor_id, "user.erase", "user", str(user_id), counts)
    return counts
