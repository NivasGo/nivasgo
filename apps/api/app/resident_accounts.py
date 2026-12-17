"""Which tenant accounts a resident record belongs to (docs/adr/0036 §8).

The rule lives in one place, the view `resident_accounts` (migration 082): the account that accepted the
resident's invite (`residents.user_id`), or an account from before invites whose mobile was proven by a code
(`users.phone_verified_at`) and equals the resident's. A typed, unverified mobile never links anything.

Every tenant-side query that finds "my stay / my complaints / my payments" uses `mine()`; every lookup of "the
resident's account" (to tell them something, or to name the payer) uses `account_of()`. Never compare
`residents.phone` with `users.phone` anywhere else.
"""
from collections.abc import Callable
from uuid import UUID

import psycopg


def mine(alias: str = "res", param: str = "%s") -> str:
    """SQL predicate: the resident row `alias` belongs to the account passed as `param` (its user id)."""
    return f"{alias}.id IN (SELECT ra.resident_id FROM resident_accounts ra WHERE ra.user_id = {param})"


def account_of(conn: psycopg.Connection, resident_id: UUID) -> dict | None:
    """The resident's active account (the invite-linked one first), or None."""
    return conn.execute(
        """SELECT u.id, u.language, u.email, u.email_verified_at FROM resident_accounts ra
           JOIN users u ON u.id = ra.user_id
           WHERE ra.resident_id = %s AND u.active
           ORDER BY ra.via = 'invite' DESC, u.created_at LIMIT 1""", (resident_id,)).fetchone()


def email_resident(conn: psycopg.Connection, resident_id: UUID, event_key: str,
                   variables: dict | Callable[[str], dict], *, dedupe: str) -> bool:
    """The email copy of a message to a resident (rent due, receipt, refund): only to the resident's linked account,
    and only to a verified email, in the account's language. `variables` may be a function of that language (for
    texts like a reason that are themselves translated). Returns whether one was queued."""
    from app.notifications.service import notify  # notify imports widely; keep this module import-light

    acc = account_of(conn, resident_id)
    if acc is None or acc["email_verified_at"] is None or not acc["email"]:
        return False
    lang = acc["language"] or "en"
    notify(conn, event_key=event_key, channels=["email_ses"], language=lang,
           variables=variables(lang) if callable(variables) else variables,
           to_email=acc["email"], user_id=acc["id"], dedupe_key=dedupe)
    return True
