"""Admin "Find a person" by email (Srini, 17 Dec 2026): exact match only (any case, no partial or prefix search), the
same permission (users.read) and audit row as the phone lookup, rate limited per admin, no personal data logged."""
import logging

from app.routers import admin as admin_router
from tests.conftest import make_user

EMAIL = "priya.reddy@example.com"


def find(client, who, **params):
    return client.post("/v1/admin/users/find", json=params, headers=who["h"])


def lookups(db):
    return [r[0] for r in db.execute("SELECT detail FROM audit_log WHERE action = 'user.lookup' ORDER BY id")]


def test_only_an_exact_email_finds_a_person_and_every_lookup_is_audited(client, db, caplog):
    caplog.set_level(logging.DEBUG)
    person = make_user(db, "+919000500001", "Priya Reddy", [("tenant", None)], email=EMAIL)
    support = make_user(db, "+919000200111", "Support", [("support", None)], mfa=True)
    r = find(client, support, email="Priya.Reddy@EXAMPLE.com")
    assert r.status_code == 200 and [u["id"] for u in r.json()] == [str(person["id"])]
    # No partial, prefix, suffix or wildcard match.
    for near in ("priya.reddy@example.co", "riya.reddy@example.com", "priya.reddy@example.com.in",
                 "%@example.com", "priya%@example.com", "_riya.reddy@example.com"):
        r = find(client, support, email=near)
        assert r.status_code in (200, 422) and (r.status_code == 422 or r.json() == []), near
    assert find(client, support, email="priya").status_code == 422  # not an address: refused, not searched
    # Same audit row as the phone lookup; the address itself is never in it.
    assert find(client, support, phone="+919000500001").json()[0]["id"] == str(person["id"])
    rows = lookups(db)
    assert rows[0] == {"found": True, "by": "email"} and rows[-1] == {"found": True, "by": "phone"}
    assert all(not d["found"] for d in rows[1:-1]) and len(rows) == 8
    audit_text = str(db.execute("SELECT array_agg(detail::text) FROM audit_log").fetchone()[0])
    assert "priya" not in audit_text.lower()
    # The API's own log lines (the test client's request lines are not the API's).
    logged = "\n".join(rec.getMessage() for rec in caplog.records if not rec.name.startswith("httpx"))
    assert "priya" not in logged.lower()


def test_a_role_without_users_read_is_refused_as_for_the_phone(client, db, world):
    make_user(db, "+919000500001", "Priya Reddy", [("tenant", None)], email=EMAIL)
    finance = make_user(db, "+919000200006", "Asha", [("finance", None)], mfa=True)
    for who in (finance, world["owner"], world["warden"]):
        assert find(client, who, email=EMAIL).status_code == find(client, who, phone="+919000500001").status_code
        assert find(client, who, email=EMAIL).status_code == 403
    assert client.post("/v1/admin/users/find", json={"email": EMAIL}).status_code == 401
    assert lookups(db) == []


def test_lookups_are_rate_limited_per_admin(client, db, monkeypatch):
    monkeypatch.setattr(admin_router, "USER_LOOKUPS_PER_ADMIN", (3, 3600))
    support = make_user(db, "+919000200111", "Support", [("support", None)], mfa=True)
    other = make_user(db, "+919000200112", "Support Two", [("support", None)], mfa=True)
    for i in range(3):
        assert find(client, support, email=f"guess{i}@example.com").status_code == 200
    r = find(client, support, phone="+919000500009")
    assert r.status_code == 429 and r.json()["code"] == "rate_limited"
    assert find(client, other, email=EMAIL).status_code == 200  # per admin


def test_the_email_or_mobile_is_never_part_of_a_url(client, db):
    """QA run 18 Dec: Find a person put ?person=<email> in the URL. The lookup is a POST body now; the old GET
    with a query string is gone, and no admin operation takes a phone or email as a query parameter."""
    spec = client.get("/openapi.json").json()
    for path, ops in spec["paths"].items():
        if not path.startswith("/v1/admin"):
            continue
        for op in ops.values():
            names = {p["name"] for p in op.get("parameters", []) if p.get("in") == "query"}
            assert not names & {"phone", "email", "person"}, (path, names)
    assert "get" not in spec["paths"].get("/v1/admin/users", {})
