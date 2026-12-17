"""Security events (app/security/events.py): every failed login, wrong code, wrong TOTP, 403 and access denial is
one structured log line with no personal data, rate-limited per key."""
import json
import logging

import pytest

from app.security import events, totp
from tests.conftest import TEST_DSN, make_user
from tests.test_auth import NEW_PHONE, request, verify

LOGGER = "app.security.events"


@pytest.fixture(autouse=True)
def fresh_windows():
    events.reset_for_tests()
    yield
    events.reset_for_tests()


def logged(caplog, name: str | None = None) -> list[dict]:
    out = []
    for r in caplog.records:
        if r.name == LOGGER and r.getMessage().startswith("security_event "):
            line = json.loads(r.getMessage().removeprefix("security_event "))
            if name is None or line["event"] == name:
                out.append(line)
    return out


def raw(caplog) -> str:
    return "\n".join(r.getMessage() for r in caplog.records)


@pytest.mark.usefixtures("mobile_login_on")  # login codes exist only with mobile login on
def test_wrong_login_code_is_a_security_event_without_the_phone(client, db, caplog):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    request(client, NEW_PHONE)
    assert verify(client, "000000", NEW_PHONE).status_code == 401
    [line] = logged(caplog, "code_invalid")
    assert line["purpose"] == "login" and line["attempts"] == 1 and len(line["subject"]) == 24
    assert line["subject"] == events.keyed_hash(NEW_PHONE)  # the same person always gets the same hash
    assert NEW_PHONE not in raw(caplog) and NEW_PHONE[3:] not in raw(caplog)
    assert "testclient" not in raw(caplog)  # the client address is hashed too


def test_failed_password_login_is_a_security_event_without_the_email(client, db, world, caplog):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    make_user(db, "+919000200077", "Asha", email="asha@example.com", password="correct horse battery")
    r = client.post("/v1/auth/password/login", json={"email": "asha@example.com", "password": "wrong password!",
                                                     "client": "web"})
    assert r.status_code == 401
    client.post("/v1/auth/password/login", json={"email": "nobody@example.com", "password": "x", "client": "web"})
    lines = logged(caplog, "login_failed")
    assert [x["reason"] for x in lines] == ["wrong_password", "unknown_email"]
    assert "user_id" in lines[0] and "user_id" not in lines[1]
    assert "asha@example.com" not in raw(caplog) and "nobody@example.com" not in raw(caplog)


def test_wrong_totp_is_a_security_event(client, db, caplog):
    import psycopg

    caplog.set_level(logging.WARNING, logger=LOGGER)
    admin = make_user(db, "+919000200066", "Admin", [("support", None)])
    with psycopg.connect(TEST_DSN) as c:
        totp.start_enrolment(c, admin["id"], "x")
        totp.confirm(c, admin["id"])
    assert client.post("/v1/auth/totp/verify", headers=admin["h"], json={"code": "000000"}).status_code == 401
    [line] = logged(caplog, "totp_invalid")
    assert line["user_id"] == str(admin["id"]) and line["session_failures"] == 1


def test_every_403_is_a_security_event_with_the_route_template(client, db, world, girls_pg, caplog):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    r = client.get("/v1/admin/photos", headers=world["owner"]["h"])
    assert r.status_code == 403
    [line] = logged(caplog, "forbidden")
    assert line == {"event": "forbidden", "user_id": str(world["owner"]["id"]), "error": "forbidden",
                    "method": "GET", "route": "/v1/admin/photos", "ip": line["ip"]}


def test_another_operators_property_is_an_access_denial(client, db, world, girls_pg, caplog):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    pid = girls_pg["property"]["id"]
    assert client.get(f"/v1/properties/{pid}/photos", headers=world["other_owner"]["h"]).status_code == 404
    [line] = logged(caplog, "operator_access_denied")
    assert line["user_id"] == str(world["other_owner"]["id"]) and line["entity"] == "property"
    # A property that does not exist is a plain 404, not a denial.
    client.get("/v1/properties/00000000-0000-0000-0000-000000000000/photos", headers=world["other_owner"]["h"])
    assert len(logged(caplog, "operator_access_denied")) == 1


def test_authority_route_denial_is_an_authority_event(client, db, world, caplog):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    r = client.get("/v1/authority/requests", headers=world["owner"]["h"])
    assert r.status_code == 403
    [line] = logged(caplog, "authority_access_denied")
    assert line["route"].startswith("/v1/authority") and line["user_id"] == str(world["owner"]["id"])


def test_events_are_rate_limited_per_key_and_the_rest_counted(caplog, monkeypatch):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    clock = [1000.0]
    monkeypatch.setattr(events.time, "monotonic", lambda: clock[0])
    written = [events.security_event("login_failed", identifier="a@example.com") for _ in range(15)]
    assert written.count(True) == 10 and written.count(False) == 5
    assert events.security_event("login_failed", identifier="b@example.com")  # another key is not limited
    clock[0] += 61
    assert events.security_event("login_failed", identifier="a@example.com")
    last = logged(caplog, "login_failed")[-1]
    assert last["suppressed"] == 5  # the spike stays visible
