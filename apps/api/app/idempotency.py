"""Idempotency-Key for owner actions the phone may send twice (docs/adr/0024).

The mobile app queues some owner actions while offline (a cash payment, a CCTV check, police
verification, a notice, a vacancy confirmation, a booking amount received) and replays them when the
connection is back. A replay can reach the API twice (the first response was lost), so each queued action
carries a UUID in the `Idempotency-Key` header:

- first time: the action runs and its response is stored with the key (same transaction);
- again with the same key and the same request: the stored response, nothing runs again;
- the same key with a different request (or another action): 422 idempotency_key_reused.

Two requests with one key at the same moment are serialised with a transaction-scoped advisory lock, so
the second waits for the first to commit and then gets its response. Without the header nothing changes.
Rows are kept 7 days (jobs/cleanup.py) and removed with the account (app/privacy.py).
"""
import hashlib
import json
from typing import Annotated, Any
from uuid import UUID

import psycopg
from fastapi import Header
from fastapi.encoders import jsonable_encoder
from psycopg.types.json import Jsonb

from app.auth import CurrentUser
from app.errors import ApiError

KEEP_DAYS = 7

IdempotencyKey = Annotated[
    UUID | None,
    Header(alias="Idempotency-Key",
           description="A UUID per action; a repeat with the same key returns the first response (7 days)"),
]


def _digest(body: Any) -> str:
    return hashlib.sha256(json.dumps(jsonable_encoder(body), sort_keys=True, separators=(",", ":")).encode()
                          ).hexdigest()


class Idempotent:
    """`done = idem.replay()` before doing anything; `return idem.save(result)` at the end."""

    def __init__(self, conn: psycopg.Connection, user: CurrentUser, key: UUID | None, operation: str, request: Any):
        self.conn, self.user_id, self.key, self.operation = conn, user.id, key, operation
        self.sha = _digest(request) if key else ""

    def replay(self) -> Any | None:
        if not self.key:
            return None
        self.conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (f"{self.user_id}:{self.key}",))
        row = self.conn.execute(
            "SELECT operation, request_sha256, response FROM idempotency_keys WHERE user_id = %s AND key = %s",
            (self.user_id, self.key)).fetchone()
        if not row:
            return None
        if row["operation"] != self.operation or row["request_sha256"] != self.sha:
            raise ApiError(422, "idempotency_key_reused")
        return row["response"]

    def save(self, result: Any) -> Any:
        if self.key:
            self.conn.execute(
                """INSERT INTO idempotency_keys (user_id, key, operation, request_sha256, response)
                   VALUES (%s, %s, %s, %s, %s)""",
                (self.user_id, self.key, self.operation, self.sha, Jsonb(jsonable_encoder(result))))
        return result
