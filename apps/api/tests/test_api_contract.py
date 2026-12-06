"""API contract: typed responses, problem+json errors with stable codes, cursor pagination,
and log redaction. CI fails if any operation has an untyped 2xx response."""
import ast
import logging
import pathlib

from app.errors import ERROR_CODES, PROBLEM_JSON
from app.logging_setup import RedactingFilter, redact
from app.main import app
from app.pagination import decode_cursor, encode_cursor
from tests.conftest import resident

APP_DIR = pathlib.Path(__file__).resolve().parent.parent / "app"


def _resolve(spec: dict, schema: dict) -> dict:
    while "$ref" in schema:
        name = schema["$ref"].rsplit("/", 1)[-1]
        schema = spec["components"]["schemas"][name]
    return schema


def test_every_2xx_response_is_typed():
    spec = app.openapi()
    untyped = []
    for path, item in spec["paths"].items():
        for method, op in item.items():
            ok = {s: r for s, r in op["responses"].items() if s.startswith("2")}
            assert ok, f"{method.upper()} {path} documents no 2xx response"
            for status, resp in ok.items():
                if status == "204":
                    continue
                content = resp.get("content") or {}
                schemas = [_resolve(spec, c.get("schema") or {}) for c in content.values()]
                if not schemas or any(not s or s == {"title": s.get("title")} for s in schemas):
                    untyped.append(f"{method.upper()} {path} -> {status}")
    assert not untyped, "Untyped 2xx responses: " + ", ".join(untyped)


def test_every_route_documents_problem_errors():
    spec = app.openapi()
    for path, item in spec["paths"].items():
        for method, op in item.items():
            assert "422" in op["responses"], f"{method.upper()} {path}"
            assert PROBLEM_JSON in op["responses"]["422"]["content"], f"{method.upper()} {path}"


def test_every_raised_error_code_is_registered():
    """Static check: every ApiError(..., "code") in app/ uses a code from ERROR_CODES."""
    used = set()
    for py in APP_DIR.rglob("*.py"):
        for node in ast.walk(ast.parse(py.read_text(encoding="utf-8"))):
            if isinstance(node, ast.Call) and getattr(node.func, "id", None) == "ApiError":
                if len(node.args) >= 2 and isinstance(node.args[1], ast.Constant):
                    used.add(node.args[1].value)
    assert used, "expected some ApiError calls"
    assert used <= set(ERROR_CODES), used - set(ERROR_CODES)


def test_errors_are_problem_json_with_code(client, world, girls_pg):
    h = world["owner"]["h"]
    r = client.get("/v1/properties/00000000-0000-0000-0000-000000000000/beds", headers=h)
    assert r.status_code == 404
    assert r.headers["content-type"].startswith(PROBLEM_JSON)
    body = r.json()
    assert body["code"] == "property_not_found" and body["status"] == 404
    assert body["type"].endswith("/property_not_found")

    unauth = client.get("/v1/pending-rent")
    assert unauth.status_code == 401 and unauth.json()["code"] == "unauthenticated"

    bad = client.post("/v1/properties", headers=h, json={"name": "x"})
    assert bad.status_code == 422 and bad.json()["code"] == "validation_failed"
    assert all("loc" in e and "input" not in e for e in bad.json()["errors"])  # never echo input

    bed = girls_pg["r101"]["beds"][0]["id"]
    body = {"bed_id": bed, "resident": resident(), "move_in_date": "2026-11-01"}
    assert client.post("/v1/stays/move-in", headers=h, json=body).status_code == 201
    clash = client.post("/v1/stays/move-in", headers=h, json=body | {"resident": resident(phone="+919000400002")})
    assert clash.json()["code"] == "bed_not_available"


def test_pending_rent_cursor_pagination(client, world, girls_pg):
    h = world["owner"]["h"]
    beds = girls_pg["r101"]["beds"] + girls_pg["r102"]["beds"]
    for i, b in enumerate(beds):
        client.post("/v1/stays/move-in", headers=h, json={
            "bed_id": b["id"], "resident": resident(phone=f"+91900040{1000 + i}"), "move_in_date": "2026-10-01"})
    client.post("/v1/billing/run", headers=h, json={"period": "2026-11"})

    seen, cursor, pages = [], None, 0
    while True:
        params = {"limit": 2} | ({"cursor": cursor} if cursor else {})
        page = client.get("/v1/pending-rent", headers=h, params=params).json()
        seen += [r["stay_id"] for r in page["items"]]
        pages += 1
        cursor = page["next_cursor"]
        if not cursor:
            break
    assert len(seen) == len(beds) == len(set(seen)) and pages == 3

    tampered = encode_cursor([1, "00000000-0000-0000-0000-000000000000"], scope="listings")
    bad = client.get("/v1/pending-rent", headers=h, params={"cursor": tampered})
    assert bad.status_code == 422 and bad.json()["code"] == "validation_failed"


def test_cursor_round_trip_and_tamper_detection():
    c = encode_cursor([5, "abc"], scope="x")
    assert decode_cursor(c, scope="x") == [5, "abc"]
    token, sig = c.rsplit(".", 1)
    for forged in (token + ".deadbeef", c.replace(token[:4], "AAAA")):
        try:
            decode_cursor(forged, scope="x")
            raise AssertionError("forged cursor accepted")
        except Exception as e:  # noqa: BLE001
            assert getattr(e, "code", None) == "validation_failed"


def test_logs_redact_secrets():
    samples = {
        "Authorization: Bearer abcdefghijklmnop": "abcdefghijklmnop",
        'payload {"otp": "123456", "phone": "x"}': "123456",
        "refresh_token=Zm9vYmFyYmF6cXV4": "Zm9vYmFyYmF6cXV4",
        "token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl here": "eyJhbGciOiJIUzI1NiJ9",
        "uri otpauth://totp/NivasGo:x?secret=JBSWY3DPEHPK3PXP": "JBSWY3DPEHPK3PXP",
    }
    for text, secret in samples.items():
        assert secret not in redact(text), text
    rec = logging.LogRecord("t", logging.INFO, __file__, 1, "code=%s", ("654321",), None)
    RedactingFilter().filter(rec)
    assert "654321" not in rec.getMessage()
