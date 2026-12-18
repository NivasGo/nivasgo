"""Changing the account an operator's online payments settle to (Srini, #209; migration 076).

An admin's change of the account (a new linked account or bank) waits until an owner of the operator confirms it with
a code to their mobile or a link emailed to their verified email (migration 086), or a second admin (not the one who
asked) approves it. The owners are told at once; the current account stays active until then. A status-only change of
the same account (suspend, activate) applies at once. Callers write the audit rows."""
import hashlib
import secrets
from datetime import datetime
from typing import Literal
from uuid import UUID

import psycopg
from psycopg import errors as pg_errors

from app import requests as rq
from app.config import settings
from app.errors import ApiError
from app.notifications import notify
from app.security import ratelimit

EVENT = "payment_account.change_requested"
LINK_EVENT = "payment_account.confirm_link"
LINK_TTL_SECONDS = 30 * 60
LINK_SENDS_PER_USER = (5, 3600)


def _owners(conn: psycopg.Connection, operator_id: UUID) -> list[UUID]:
    return [r["user_id"] for r in conn.execute(
        """SELECT DISTINCT g.user_id FROM role_grants g JOIN users u ON u.id = g.user_id
           WHERE g.operator_id = %s AND g.role = 'owner' AND g.revoked_at IS NULL AND u.active""",
        (operator_id,)).fetchall()]


def waiting(conn: psycopg.Connection, operator_id: UUID) -> dict | None:
    return conn.execute(
        """SELECT c.*, u.name AS requested_by_name FROM payment_account_changes c
           LEFT JOIN users u ON u.id = c.requested_by
           WHERE c.operator_id = %s AND c.state = 'waiting' ORDER BY c.requested_at DESC LIMIT 1""",
        (operator_id,)).fetchone()


def account(conn: psycopg.Connection, operator_id: UUID) -> dict | None:
    return conn.execute(
        """SELECT * FROM payment_accounts WHERE operator_id = %s AND provider <> 'simulated'
           ORDER BY updated_at DESC LIMIT 1""", (operator_id,)).fetchone()


def request(conn: psycopg.Connection, operator_id: UUID, *, provider: str, provider_account_id: str, status: str,
            bank_last4: str | None, actor_id: UUID) -> tuple[dict | None, dict | None]:
    """Returns (account, None) when it applied at once (same account, new status), else (None, the waiting change)."""
    cur = conn.execute("SELECT * FROM payment_accounts WHERE operator_id = %s AND provider = %s FOR UPDATE",
                       (operator_id, provider)).fetchone()
    if cur and cur["provider_account_id"] == provider_account_id and cur["bank_last4"] == bank_last4:
        row = conn.execute("UPDATE payment_accounts SET status = %s, updated_at = now() WHERE id = %s RETURNING *",
                           (status, cur["id"])).fetchone()
        return row, None
    if conn.execute("SELECT 1 FROM payment_accounts WHERE provider = %s AND provider_account_id = %s "
                    "AND operator_id <> %s", (provider, provider_account_id, operator_id)).fetchone():
        raise ApiError(409, "payment_account_in_use")
    try:
        with conn.transaction():  # two admins at once: the second gets 409, not 500
            change = conn.execute(
                """INSERT INTO payment_account_changes (operator_id, provider, provider_account_id, bank_last4,
                                                        status, requested_by)
                   VALUES (%s, %s, %s, %s, %s, %s) RETURNING *""",
                (operator_id, provider, provider_account_id, bank_last4, status, actor_id)).fetchone()
    except pg_errors.UniqueViolation:
        raise ApiError(409, "account_change_waiting") from None
    for uid in _owners(conn, operator_id):
        rq.send_to_user(conn, uid, EVENT, {"bank": bank_last4 or "----"}, dedupe=f"account-change:{change['id']}:{uid}")
    return None, change


def _load_waiting(conn: psycopg.Connection, change_id: UUID, operator_id: UUID | None = None) -> dict:
    row = conn.execute(
        """SELECT * FROM payment_account_changes WHERE id = %s AND state = 'waiting'
             AND (%s::uuid IS NULL OR operator_id = %s) FOR UPDATE""",
        (change_id, operator_id, operator_id)).fetchone()
    if row is None:
        raise ApiError(404, "account_change_not_found")
    return row


def _apply(conn: psycopg.Connection, change: dict, decided_by: UUID, how: str) -> dict:
    """Apply a waiting change. Checked again now: the account still belongs to no other business, and an account
    suspended meanwhile stays suspended."""
    if conn.execute("SELECT 1 FROM payment_accounts WHERE provider = %s AND provider_account_id = %s "
                    "AND operator_id <> %s", (change["provider"], change["provider_account_id"],
                                              change["operator_id"])).fetchone():
        raise ApiError(409, "payment_account_in_use")
    cur = conn.execute("SELECT status FROM payment_accounts WHERE operator_id = %s AND provider = %s FOR UPDATE",
                       (change["operator_id"], change["provider"])).fetchone()
    status = "suspended" if cur and cur["status"] == "suspended" else change["status"]
    row = conn.execute(
        """INSERT INTO payment_accounts (operator_id, provider, provider_account_id, status, bank_last4, created_by)
           VALUES (%s, %s, %s, %s, %s, %s)
           ON CONFLICT (operator_id, provider) DO UPDATE SET provider_account_id = EXCLUDED.provider_account_id,
               status = EXCLUDED.status, bank_last4 = EXCLUDED.bank_last4, updated_at = now()
           RETURNING *""",
        (change["operator_id"], change["provider"], change["provider_account_id"], status,
         change["bank_last4"], change["requested_by"])).fetchone()
    conn.execute("""UPDATE payment_account_changes SET state = 'applied', decided_how = %s, decided_by = %s,
                        decided_at = now() WHERE id = %s""", (how, decided_by, change["id"]))
    return row


def approve(conn: psycopg.Connection, change_id: UUID, admin_id: UUID) -> tuple[dict, dict]:
    """A second admin approves. 403 second_admin_required for the admin who asked."""
    change = _load_waiting(conn, change_id)
    if change["requested_by"] == admin_id:
        raise ApiError(403, "second_admin_required")
    return change, _apply(conn, change, admin_id, "second_admin")


def confirm_by_owner(conn: psycopg.Connection, change_id: UUID, operator_id: UUID, owner_id: UUID,
                     how: Literal["owner_code", "owner_email"] = "owner_code") -> tuple[dict, dict]:
    """An owner of the operator confirms (the caller checked a recent code to their mobile, or the link emailed to
    them: use_link). Another operator: 404. The admin who asked can't confirm it as an owner (403
    second_admin_required; the database checks it too)."""
    change = _load_waiting(conn, change_id, operator_id)
    if change["requested_by"] == owner_id:
        raise ApiError(403, "second_admin_required")
    return change, _apply(conn, change, owner_id, how)


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def send_link(conn: psycopg.Connection, change_id: UUID, operator_id: UUID, owner_id: UUID) -> datetime:
    """Email a confirm link for a waiting change to the owner's own verified email (never one from the request).
    Another operator's change: 404; no verified email: 403 email_not_verified. Returns until when it works."""
    change = _load_waiting(conn, change_id, operator_id)
    if change["requested_by"] == owner_id:
        raise ApiError(403, "second_admin_required")
    owner = conn.execute("SELECT email, email_verified_at, language FROM users WHERE id = %s",
                         (owner_id,)).fetchone()
    if not owner or not owner["email"] or owner["email_verified_at"] is None:
        raise ApiError(403, "email_not_verified")
    ratelimit.hit(conn, "payout_link_user", str(owner_id), LINK_SENDS_PER_USER)
    token = secrets.token_urlsafe(32)
    row = conn.execute(
        """INSERT INTO payment_account_change_links (change_id, operator_id, user_id, token_hash, expires_at)
           VALUES (%s, %s, %s, %s, now() + make_interval(secs => %s)) RETURNING id, expires_at""",
        (change_id, operator_id, owner_id, _hash(token), LINK_TTL_SECONDS)).fetchone()
    notify(conn, event_key=LINK_EVENT, channels=["email_ses"], language=owner["language"] or "en",
           variables={"bank": change["bank_last4"] or "----",
                      "link": f"{settings.web_base_url}/owner/payments/confirm-change?token={token}"},
           to_email=owner["email"], user_id=owner_id, dedupe_key=f"payout-link:{row['id']}")
    return row["expires_at"]


def use_link(conn: psycopg.Connection, token: str, operator_id: UUID, owner_id: UUID) -> tuple[dict, dict]:
    """Confirm a change with the emailed link, from the signed-in session of the owner it was sent to. Unknown link
    or another operator's: 404 link_invalid; sent to another account: 403 link_other_account; used or expired: 410
    link_invalid. Marks the link used and applies the change once (confirm_by_owner, 'owner_email')."""
    link = conn.execute(
        """SELECT id, change_id, operator_id, user_id, used_at, expires_at <= now() AS expired
           FROM payment_account_change_links WHERE token_hash = %s FOR UPDATE""", (_hash(token),)).fetchone()
    if link is None or link["operator_id"] != operator_id:
        raise ApiError(404, "link_invalid")
    if link["user_id"] != owner_id:
        raise ApiError(403, "link_other_account")
    if link["used_at"] is not None or link["expired"]:
        raise ApiError(410, "link_invalid")
    # Whoever holds only the inbox could reset the password and sign in: no confirming by email for 24 hours after
    # a password change (setting the first password at sign-up doesn't count).
    recent = conn.execute(
        """SELECT coalesce(password_changed_at > created_at + interval '1 minute'
                           AND password_changed_at > now() - interval '24 hours', false) AS recent
           FROM users WHERE id = %s""", (owner_id,)).fetchone()
    if recent["recent"]:
        raise ApiError(403, "password_changed_recently")
    result = confirm_by_owner(conn, link["change_id"], operator_id, owner_id, "owner_email")
    conn.execute("UPDATE payment_account_change_links SET used_at = now() WHERE id = %s", (link["id"],))
    return result


def cancel(conn: psycopg.Connection, change_id: UUID, admin_id: UUID) -> dict:
    change = _load_waiting(conn, change_id)
    conn.execute("""UPDATE payment_account_changes SET state = 'cancelled', decided_how = 'cancelled',
                        decided_by = %s, decided_at = now() WHERE id = %s""", (admin_id, change_id))
    return change
