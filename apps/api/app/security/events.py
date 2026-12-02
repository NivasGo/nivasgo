"""Security events (ASVS 7.1.3, 7.2.1, 7.2.2): one structured log line for every failed login, wrong code,
wrong TOTP, 403, access denial, authority access denial and quarantined upload.

    security_event("login_failed", identifier=email, ip=ip)

The line is `security_event {json}` on the `app.security.events` logger, so CloudWatch metric filters can
count it by name (infra/terraform/modules/app/alarms.tf alerts on spikes). No personal data: a user id, or
a keyed hash (HMAC-SHA256 with a key derived from APP_SECRET) of a phone, email or IP address, never the
value itself. The same person always gets the same hash, so repeated attempts can be correlated.

Rate-limited per (event, who): at most SECURITY_EVENTS_PER_KEY_PER_MINUTE lines per minute; the rest are
counted and reported as `suppressed` on the next line written for that key. An attacker hammering one
account cannot flood the logs, and the spike is still visible.
"""
import hashlib
import hmac
import json
import logging
import threading
import time
from typing import Any

from app.config import settings

log = logging.getLogger("app.security.events")
WINDOW_SECONDS = 60
_lock = threading.Lock()
_windows: dict[tuple[str, str], list[float]] = {}  # key -> [window start, written, suppressed]


def _key() -> bytes:
    return hmac.new(settings.app_secret.encode(), b"nivasgo/identifier-hash/v1", hashlib.sha256).digest()


def keyed_hash(value: str) -> str:
    """Stable, non-reversible id for a phone, email, IP or device id (lower-cased, trimmed)."""
    return hmac.new(_key(), value.strip().lower().encode(), hashlib.sha256).hexdigest()[:24]


def _allow(key: tuple[str, str], now: float) -> int | None:
    """None if this line must be suppressed; else how many were suppressed before it."""
    limit = settings.security_events_per_key_per_minute
    with _lock:
        if len(_windows) > 10_000:  # forget finished windows
            for k in [k for k, w in _windows.items() if now - w[0] >= WINDOW_SECONDS]:
                del _windows[k]
        w = _windows.get(key)
        if w is None or now - w[0] >= WINDOW_SECONDS:
            suppressed = int(w[2]) if w else 0
            _windows[key] = [now, 1, 0]
            return suppressed
        if w[1] >= limit:
            w[2] += 1
            return None
        w[1] += 1
        return 0


def security_event(event: str, *, user_id: Any = None, identifier: str | None = None, ip: str | None = None,
                   **fields: Any) -> bool:
    """Write one security event. `fields` must hold no personal data (codes, paths, roles, ids).
    Returns False when rate-limited."""
    subject = keyed_hash(identifier) if identifier else None
    ip_hash = keyed_hash(ip) if ip and ip != "unknown" else None
    who = str(user_id) if user_id else subject or ip_hash or "-"
    suppressed = _allow((event, who), time.monotonic())
    if suppressed is None:
        return False
    line = {"event": event, **{k: v for k, v in fields.items() if v is not None}}
    if user_id:
        line["user_id"] = str(user_id)
    if subject:
        line["subject"] = subject
    if ip_hash:
        line["ip"] = ip_hash
    if suppressed:
        line["suppressed"] = suppressed
    log.warning("security_event %s", json.dumps(line, sort_keys=True, default=str))
    return True


def reset_for_tests() -> None:
    with _lock:
        _windows.clear()
