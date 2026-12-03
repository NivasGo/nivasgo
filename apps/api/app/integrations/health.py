"""Integration health log: one row per failure, and successes sampled (at most one per minute per
adapter) so the admin Integrations page can show last success / last failure without a row per call.

Rows hold a short code (http_403, timeout, bad_response), never payloads, keys or personal data.
Writes use their own short transaction so a failing request does not lose the health record."""
import logging
import re
import time

from app.db import open_pool

log = logging.getLogger(__name__)
_last_ok: dict[tuple[str, str], float] = {}
_CODE = re.compile(r"[^a-z0-9_]+")


def code_for(exc: BaseException) -> str:
    status = getattr(getattr(exc, "response", None), "status_code", None)
    if status:
        return f"http_{status}"
    name = type(exc).__name__.lower()
    if "timeout" in name:
        return "timeout"
    return _CODE.sub("_", name)[:40] or "error"


def record(service: str, adapter: str, ok: bool, code: str | None = None) -> None:
    key = (service, adapter)
    now = time.monotonic()
    if ok and now - _last_ok.get(key, -1e9) < 60:
        return
    if ok:
        _last_ok[key] = now
    try:
        with open_pool().connection() as conn:
            # Never wait on locks: a caller holding one on this table (e.g. the seed's TRUNCATE before it
            # scans uploads) would otherwise wait on its own second connection forever.
            conn.execute("SET LOCAL lock_timeout = '2s'")
            conn.execute("INSERT INTO integration_events (service, adapter, ok, code) VALUES (%s, %s, %s, %s)",
                         (service, adapter, ok, (code or None) and _CODE.sub("_", code.lower())[:40]))
    except Exception:  # health logging must never break the caller
        log.warning("integration health not recorded for %s/%s", service, adapter)
