"""Feature flags: platform-wide switches kept in `feature_flags` (migration 017), changed only by a
platform admin from the admin console (audited). A missing flag counts as on, so a flag can never
switch a feature off by accident."""
import psycopg

from app.errors import ApiError

# The flags that exist, with their default (migration 017 inserts the same rows).
DEFAULTS = {
    "reviews.writing": (True, "Residents can write new reviews. Off: the form explains reviews are paused."),
    "payments.online": (True, "Tenants can pay booking amounts and rent online. Off: pay the PG directly."),
    "bookings.requests": (True, "Tenants can send new visit and booking requests. Off: listings stay visible."),
}


def ensure_defaults(conn: psycopg.Connection) -> None:
    """Adds missing flags with their defaults; never changes a flag someone has set."""
    for key, (on, description) in DEFAULTS.items():
        conn.execute("""INSERT INTO feature_flags (key, enabled, description) VALUES (%s, %s, %s)
                        ON CONFLICT (key) DO NOTHING""", (key, on, description))


def enabled(conn: psycopg.Connection, key: str) -> bool:
    row = conn.execute("SELECT enabled FROM feature_flags WHERE key = %s", (key,)).fetchone()
    return True if row is None else bool(row[0] if isinstance(row, tuple) else row["enabled"])


def require_flag(conn: psycopg.Connection, key: str) -> None:
    """Refuses the action while its flag is off (409 feature_paused; the apps explain it)."""
    if not enabled(conn, key):
        raise ApiError(409, "feature_paused")
