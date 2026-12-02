"""Minimal, dependency-free migration runner: applies db/migrations/*.sql in order, once."""
from pathlib import Path

import psycopg

MIGRATIONS_DIR = Path(__file__).resolve().parent.parent / "db" / "migrations"


def migrate(dsn: str, until: str | None = None) -> list[str]:
    """Apply pending migrations. `until` (e.g. "005") stops after that prefix; used by tests
    that check a data migration against rows written by the previous schema."""
    applied_now: list[str] = []
    with psycopg.connect(dsn, autocommit=False) as conn:
        conn.execute(
            "CREATE TABLE IF NOT EXISTS schema_migrations ("
            " name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"
        )
        done = {r[0] for r in conn.execute("SELECT name FROM schema_migrations")}
        for path in sorted(MIGRATIONS_DIR.glob("*.sql")):
            if until is not None and path.name[: len(until)] > until:
                break
            if path.name in done:
                continue
            conn.execute(path.read_text())
            conn.execute("INSERT INTO schema_migrations (name) VALUES (%s)", (path.name,))
            applied_now.append(path.name)
        conn.commit()
    return applied_now


if __name__ == "__main__":
    from app.config import require_startup_settings, settings

    require_startup_settings("migrate")

    for name in migrate(settings.database_url):
        print("applied", name)
