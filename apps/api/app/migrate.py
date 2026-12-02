"""Minimal, dependency-free migration runner: applies db/migrations/*.sql in order, once."""
from pathlib import Path

import psycopg

MIGRATIONS_DIR = Path(__file__).resolve().parent.parent / "db" / "migrations"
GRANTS = Path(__file__).resolve().parent.parent / "db" / "grants.sql"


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
        # Least-privilege grants (docs/adr/0025), re-applied every run so new tables follow the same rules.
        # Skipped by `until` (tests of old schemas), since the roles arrive with migration 021.
        if until is None:
            conn.execute(GRANTS.read_text())
        conn.commit()
    return applied_now


if __name__ == "__main__":
    from app.config import require_startup_settings, settings

    require_startup_settings("migrate")

    # Migrations run as the schema owner (MIGRATION_DATABASE_URL); the API and worker use DATABASE_URL with a
    # least-privilege user. Locally both are the same superuser.
    for name in migrate(settings.migration_database_url or settings.database_url):
        print("applied", name)
