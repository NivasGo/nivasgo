"""Passwords for email login (docs/adr/0022). Mobile login stays a 6-digit code.

- argon2id (argon2-cffi). Parameters come from settings (ARGON2_TIME_COST, ARGON2_MEMORY_KIB,
  ARGON2_PARALLELISM), tuned so one hash takes ~100–250 ms on the API box
  (`python -m scripts.tune_argon2`). A hash made with older parameters is replaced at the next login.
- Unknown emails are checked against a dummy hash, so a wrong email and a wrong password take the same
  time.
- Rules: 8–128 characters, any characters, no composition rules. Refused: the common/breached
  passwords in `common_passwords.txt.gz` (the 8+ character entries of the NCSC "100k most used
  passwords" list, via SecLists, MIT licence; lowercased; checked offline, no external call), and the
  person's own email, mobile number or name.
- Unicode: every password is NFKC-normalised before the policy check, hashing and verifying, so the same
  text typed on different keyboards (Telugu input methods can produce composed or decomposed code points,
  or compatibility forms) is the same password.
- A password or hash is never logged, returned or written to the audit log.
"""
import gzip
import unicodedata
from functools import cache
from pathlib import Path

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

from app.config import settings
from app.errors import ApiError

MIN_LENGTH, MAX_LENGTH = 8, 128
_LIST = Path(__file__).with_name("common_passwords.txt.gz")


def _hasher() -> PasswordHasher:
    return _hasher_for(settings.argon2_time_cost, settings.argon2_memory_kib, settings.argon2_parallelism)


@cache
def _hasher_for(time_cost: int, memory_kib: int, parallelism: int) -> PasswordHasher:
    return PasswordHasher(time_cost=time_cost, memory_cost=memory_kib, parallelism=parallelism)


@cache
def _dummy_hash(time_cost: int, memory_kib: int, parallelism: int) -> str:
    return _hasher_for(time_cost, memory_kib, parallelism).hash("not-a-real-password: timing only")


def normalize(password: str) -> str:
    """NFKC: one form for text that looks the same (e.g. Telugu typed in NFC or NFD)."""
    return unicodedata.normalize("NFKC", password)


def hash_password(password: str) -> str:
    return _hasher().hash(normalize(password))


def verify(password_hash: str | None, password: str) -> bool:
    """True if the password matches. With no hash (unknown email, no password set) a dummy hash is
    checked anyway, so the answer takes the same time."""
    h = _hasher()
    target = password_hash or _dummy_hash(settings.argon2_time_cost, settings.argon2_memory_kib,
                                          settings.argon2_parallelism)
    try:
        ok = h.verify(target, normalize(password))
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        ok = False
    return ok and password_hash is not None


def needs_rehash(password_hash: str) -> bool:
    return _hasher().check_needs_rehash(password_hash)


@cache
def common_passwords() -> frozenset[str]:
    with gzip.open(_LIST, "rt", encoding="utf-8") as f:
        return frozenset(line.strip() for line in f if line.strip())


def _personal(email: str | None, phone: str | None, name: str | None) -> set[str]:
    out: set[str] = set()
    if email:
        e = email.strip().lower()
        out |= {e, e.split("@")[0]}
    if phone:
        digits = "".join(c for c in phone if c.isdigit())
        out |= {phone, digits, digits[-10:], f"+{digits}"}
    if name:
        n = " ".join(name.lower().split())
        out |= {n, n.replace(" ", "")}
    return {x for x in out if x}


def check_policy(password: str, *, email: str | None, phone: str | None, name: str | None) -> None:
    """Raises 422 with a specific code: password_too_short / password_too_long / password_common /
    password_personal. Lengths count characters after NFKC normalisation."""
    password = normalize(password)
    if len(password) < MIN_LENGTH:
        raise ApiError(422, "password_too_short")
    if len(password) > MAX_LENGTH:
        raise ApiError(422, "password_too_long")
    folded = password.strip().lower()
    if folded in common_passwords():
        raise ApiError(422, "password_common")
    if folded in _personal(email, phone, name) or folded.replace(" ", "") in _personal(email, phone, name):
        raise ApiError(422, "password_personal")
