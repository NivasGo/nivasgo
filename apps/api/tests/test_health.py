"""Smoke tests for the platform foundations: health, versioning, and the public API contract
that the generated TypeScript client is built from."""
import json
import re

from app.main import app


def test_health_reports_database(client):
    r = client.get("/v1/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok", "version": "0.2.0", "database": "ok"}


def test_routes_are_versioned_except_webhooks():
    paths = app.openapi()["paths"]
    assert "/health" not in paths
    for path in paths:
        assert path.startswith("/v1/") or path.startswith("/webhooks/"), path


def test_operation_ids_are_unique_and_readable():
    ops = [op["operationId"] for item in app.openapi()["paths"].values() for op in item.values()]
    assert len(ops) == len(set(ops))
    assert all(re.fullmatch(r"[a-z][a-z0-9_]*", o) for o in ops), ops


def test_contract_uses_product_wording():
    """docs/design/README.md wording table: the client must never expose these words."""
    spec = json.dumps(app.openapi()).lower()
    for banned in ("check_in", "check-in", "check_out", "check-out", "checkin", "checkout", "free_beds", "dues"):
        assert banned not in spec, banned


def test_database_commits_before_the_response_is_sent():
    """Depends(get_conn) without scope="function" commits AFTER the response: a client could then
    act on a 200 whose write its next request cannot see yet (seen as a flaky name check)."""
    from pathlib import Path

    offenders = [str(p) for p in Path(__file__).parents[1].joinpath("app").rglob("*.py")
                 if "Depends(get_conn)" in p.read_text(encoding="utf-8")]
    assert offenders == []
