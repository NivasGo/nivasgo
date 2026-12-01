"""TOTP second factor for platform roles and authority_user.

Secrets are encrypted with AES-256-GCM (TOTP_ENCRYPTION_KEY) because codes must be verified against
them; recovery codes are single-use and stored as HMACs. A code (30-second step) can be used once:
`last_used_step` rejects replays. Never log the secret, the otpauth URI or codes."""
import base64
import hashlib
import hmac
import os
import secrets
import time
from uuid import UUID

import psycopg
import pyotp
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.config import settings

ISSUER = "NivasGo"
RECOVERY_CODES = 10


def _aes() -> AESGCM:
    key = base64.b64decode(settings.totp_encryption_key)
    if len(key) != 32:
        raise RuntimeError("TOTP_ENCRYPTION_KEY must be 32 bytes, base64-encoded")
    return AESGCM(key)


def encrypt(secret: str, user_id: UUID) -> bytes:
    nonce = os.urandom(12)
    return nonce + _aes().encrypt(nonce, secret.encode(), str(user_id).encode())


def decrypt(blob: bytes, user_id: UUID) -> str:
    return _aes().decrypt(bytes(blob[:12]), bytes(blob[12:]), str(user_id).encode()).decode()


def start_enrolment(conn: psycopg.Connection, user_id: UUID, label: str) -> tuple[str, str]:
    """(Re)start enrolment. Returns (base32 secret, otpauth URI) to show once as QR/text."""
    secret = pyotp.random_base32()
    conn.execute(
        """INSERT INTO user_totp (user_id, secret_ciphertext) VALUES (%s, %s)
           ON CONFLICT (user_id) DO UPDATE SET secret_ciphertext = EXCLUDED.secret_ciphertext,
               created_at = now(), confirmed_at = NULL, last_used_step = NULL
           WHERE user_totp.confirmed_at IS NULL""",
        (user_id, encrypt(secret, user_id)))
    return secret, pyotp.TOTP(secret).provisioning_uri(name=label, issuer_name=ISSUER)


def check_code(conn: psycopg.Connection, user_id: UUID, code: str, *, require_confirmed: bool) -> bool:
    row = conn.execute("SELECT secret_ciphertext, confirmed_at, last_used_step FROM user_totp WHERE user_id = %s "
                       "FOR UPDATE", (user_id,)).fetchone()
    if not row or (require_confirmed and row["confirmed_at"] is None):
        return False
    totp = pyotp.TOTP(decrypt(row["secret_ciphertext"], user_id))
    now_step = int(time.time()) // totp.interval
    for step in (now_step - 1, now_step, now_step + 1):  # allow 30 s clock drift either way
        if hmac.compare_digest(totp.at(step * totp.interval), code.strip()):
            if row["last_used_step"] is not None and step <= row["last_used_step"]:
                return False  # replay
            conn.execute("UPDATE user_totp SET last_used_step = %s WHERE user_id = %s", (step, user_id))
            return True
    return False


def _recovery_hash(user_id: UUID, code: str) -> str:
    normalized = code.replace("-", "").strip().lower()
    return hmac.new(settings.app_secret.encode(), f"recovery:{user_id}:{normalized}".encode(),
                    hashlib.sha256).hexdigest()


def confirm(conn: psycopg.Connection, user_id: UUID) -> list[str]:
    """Mark enrolment confirmed and issue fresh recovery codes (shown once)."""
    conn.execute("UPDATE user_totp SET confirmed_at = now() WHERE user_id = %s", (user_id,))
    conn.execute("UPDATE totp_recovery_codes SET used_at = now() WHERE user_id = %s AND used_at IS NULL",
                 (user_id,))
    codes = [f"{secrets.token_hex(3)}-{secrets.token_hex(3)}" for _ in range(RECOVERY_CODES)]
    for c in codes:
        conn.execute("INSERT INTO totp_recovery_codes (user_id, code_hash) VALUES (%s, %s)",
                     (user_id, _recovery_hash(user_id, c)))
    return codes


def use_recovery_code(conn: psycopg.Connection, user_id: UUID, code: str) -> bool:
    return conn.execute(
        """UPDATE totp_recovery_codes SET used_at = now()
           WHERE user_id = %s AND code_hash = %s AND used_at IS NULL""",
        (user_id, _recovery_hash(user_id, code))).rowcount == 1


def is_enrolled(conn: psycopg.Connection, user_id: UUID) -> bool:
    row = conn.execute("SELECT confirmed_at FROM user_totp WHERE user_id = %s", (user_id,)).fetchone()
    return bool(row and row["confirmed_at"])
