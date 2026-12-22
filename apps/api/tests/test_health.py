"""Smoke tests for the platform foundations: health, versioning, and the public API contract
that the generated TypeScript client is built from."""
import json
import re

from app.main import app


def test_health_reports_database(client):
    r = client.get("/v1/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok", "version": "0.7.0", "database": "ok"}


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


def test_async_routes_keep_database_work_off_the_event_loop():
    """psycopg is synchronous. An async route that touches the database on the event loop freezes the whole API
    while it waits (QA, 2026-12-22: two Razorpay webhooks for one order, the second waited for the first's row lock,
    /api/health stopped answering). Async routes with a connection must hand their DB work to run_in_threadpool,
    directly or through a helper of the same module they await, and no async route may call blocking I/O (DB, urlopen,
    requests, sleep, boto3, files, subprocess) outside run_in_threadpool."""
    import inspect
    import re
    import sys

    from tests.test_access_sweep import api_routes

    BLOCKING = re.compile(r"\b(conn|cur)\.(execute|commit)\(|urlopen\(|requests\.(get|post|put|patch|delete|request)\(|"
                          r"httpx\.(get|post|Client)\(|time\.sleep\(|boto3\.|\.verify\(|\bopen\(|subprocess\.")
    offenders, checked = [], set()
    for route in api_routes(app.routes):
        fn = route.endpoint
        if not inspect.iscoroutinefunction(fn):
            continue
        if "psycopg.Connection" not in str(inspect.signature(fn)) and not BLOCKING.search(inspect.getsource(fn)):
            continue
        checked.add(fn.__name__)
        sources = [inspect.getsource(fn)]
        module = sys.modules[fn.__module__]
        for name in re.findall(r"await\s+(\w+)\(", sources[0]):
            helper = getattr(module, name, None)
            if callable(helper):
                sources.append(inspect.getsource(helper))
        if not any("run_in_threadpool(" in s for s in sources):
            offenders.append(f"{fn.__module__}.{fn.__name__}")
        # Blocking calls written straight into the route (or a helper it awaits) instead of handed to the threadpool.
        for line in "\n".join(sources).splitlines():
            if "run_in_threadpool(" not in line and BLOCKING.search(line) and not line.lstrip().startswith("#"):
                offenders.append(f"{fn.__module__}.{fn.__name__}: {line.strip()}")
    assert {"razorpay_webhook", "ses_events_webhook", "whatsapp_receive_webhook"} <= checked, checked
    assert offenders == []
