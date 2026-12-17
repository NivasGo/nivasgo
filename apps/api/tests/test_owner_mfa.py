"""Owners, wardens and staff: an optional authenticator app (TOTP), and "New device logged in" notices for owners
and wardens (docs/adr/0026)."""
import psycopg
import pyotp
import pytest
from psycopg.rows import dict_row

from app.security.tokens import create_session
from tests.conftest import TEST_DSN
from tests.test_auth import latest_code, request

# The SMS ways in are tested with mobile login on (MOBILE_LOGIN_ENABLED, docs/adr/0036 §2); off is tested in
# tests/test_email_signup.py.
pytestmark = pytest.mark.usefixtures("mobile_login_on")

DEVICE_A = "device-a-0123456789abcdef"
DEVICE_B = "device-b-0123456789abcdef"


def login(client, db, phone, device=None, client_name="web"):
    request(client, phone)
    headers = {"X-Device-Id": device} if device else {}
    r = client.post("/v1/auth/otp/verify", headers=headers,
                    json={"phone": phone, "code": latest_code(db, phone), "client": client_name})
    assert r.status_code == 200, r.text
    return r.json()["auth"]


def bearer(auth) -> dict:
    return {"Authorization": f"Bearer {auth['access_token']}"}


def notices(db, user_id) -> list[str]:
    return [r[0] for r in db.execute(
        """SELECT channel::text FROM notifications_outbox WHERE event_key = 'account.new_device'
           AND recipient_user_id = %s ORDER BY id""", (user_id,)).fetchall()]


def enrol(client, h) -> str:
    secret = client.post("/v1/auth/totp/enroll", headers=h).json()["secret"]
    r = client.post("/v1/auth/totp/confirm", headers=h, json={"code": pyotp.TOTP(secret).now()})
    assert r.status_code == 200, r.text
    return secret


def new_session(user_id, client_name="web") -> dict:
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        s = create_session(c, user_id, client_name, privileged=False)
    return {"Authorization": f"Bearer {s.access_token}"}


# --- authenticator app ----------------------------------------------------------------------------
def test_owner_authenticator_is_optional_and_then_required_for_operator_roles(client, db, world, girls_pg):
    owner = world["owner"]
    pid = girls_pg["property"]["id"]
    me = client.get("/v1/me", headers=owner["h"]).json()
    assert me["mfa"] == {"required": False, "optional": True, "enrolled": False, "satisfied": False, "qa_off": False}
    assert client.get(f"/v1/properties/{pid}/photos", headers=owner["h"]).status_code == 200  # SMS code is enough

    secret = enrol(client, owner["h"])
    assert client.get("/v1/me", headers=owner["h"]).json()["mfa"]["satisfied"] is True  # this session verified

    # A new login: owner screens need the authenticator code first.
    h2 = new_session(owner["id"])
    assert client.get("/v1/me", headers=h2).json()["mfa"] == {
        "required": True, "optional": True, "enrolled": True, "satisfied": False, "qa_off": False}
    blocked = client.get(f"/v1/properties/{pid}/photos", headers=h2)
    assert blocked.status_code == 403 and blocked.json()["code"] == "totp_required"
    assert client.get("/v1/me/shortlist", headers=h2).status_code != 403  # tenant features still work
    db.execute("UPDATE user_totp SET last_used_step = NULL WHERE user_id = %s", (owner["id"],))  # not a replay
    assert client.post("/v1/auth/totp/verify", headers=h2, json={"code": pyotp.TOTP(secret).now()}).json()[
        "satisfied"] is True
    assert client.get(f"/v1/properties/{pid}/photos", headers=h2).status_code == 200


def test_owner_can_remove_the_authenticator_with_a_code(client, db, world):
    owner = world["owner"]
    secret = enrol(client, owner["h"])
    other = new_session(owner["id"], "mobile")
    db.execute("UPDATE user_totp SET last_used_step = NULL WHERE user_id = %s", (owner["id"],))
    assert client.post("/v1/auth/totp/disable", headers=owner["h"], json={"code": "000000"}).json()["code"] == \
        "totp_invalid"
    r = client.post("/v1/auth/totp/disable", headers=owner["h"], json={"code": pyotp.TOTP(secret).now()})
    assert r.status_code == 200 and r.json() == {"required": False, "optional": True, "enrolled": False,
                                                 "satisfied": True, "qa_off": False}
    assert client.get("/v1/me", headers=other).status_code == 401  # other sessions ended
    assert db.execute("SELECT count(*) FROM user_totp WHERE user_id = %s", (owner["id"],)).fetchone()[0] == 0
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'auth.totp_removed'").fetchone()[0] == 1


def test_removing_needs_a_verified_session_and_platform_roles_must_keep_it(client, db, world):
    owner = world["owner"]
    enrol(client, owner["h"])
    unverified = new_session(owner["id"])
    r = client.post("/v1/auth/totp/disable", headers=unverified, json={"code": "123456"})
    assert r.status_code == 403 and r.json()["code"] == "totp_required"
    admin = world["admin"]
    r = client.post("/v1/auth/totp/disable", headers=admin["h"], json={"code": "123456"})
    assert r.status_code == 409 and r.json()["code"] == "totp_required_for_role"
    assert client.get("/v1/me", headers=admin["h"]).json()["mfa"]["optional"] is False


def test_wardens_and_staff_follow_the_same_rule(client, db, world, girls_pg):
    pid = girls_pg["property"]["id"]
    for who in ("warden", "staff"):
        enrol(client, world[who]["h"])
        h2 = new_session(world[who]["id"])
        r = client.get(f"/v1/properties/{pid}/beds", headers=h2)
        assert r.status_code == 403 and r.json()["code"] == "totp_required", who


# --- new device notices ---------------------------------------------------------------------------
def test_owner_is_told_about_a_new_device_but_not_a_known_one(client, db, world):
    owner = world["owner"]
    login(client, db, owner["phone"], DEVICE_A)  # first recorded login: nothing to compare with
    assert notices(db, owner["id"]) == []
    login(client, db, owner["phone"], DEVICE_A)  # same device
    assert notices(db, owner["id"]) == []
    login(client, db, owner["phone"], DEVICE_B, "mobile")
    assert notices(db, owner["id"]) == ["email_ses"]  # a verified email: no SMS (2026-12-05, SMS cost)
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'auth.new_device'").fetchone()[0] == 1
    stored = [r[0] for r in db.execute("SELECT device_hash FROM known_devices WHERE user_id = %s",
                                       (owner["id"],)).fetchall()]
    assert len(stored) == 2 and DEVICE_A not in str(stored) and DEVICE_B not in str(stored)  # only hashes


def test_no_device_id_or_a_long_unseen_device_counts_as_new(client, db, world):
    warden = world["warden"]
    login(client, db, warden["phone"], DEVICE_A)
    login(client, db, warden["phone"])  # no X-Device-Id
    assert notices(db, warden["id"]) == ["sms_dlt"]
    db.execute("UPDATE known_devices SET last_seen = now() - interval '91 days' WHERE user_id = %s",
               (warden["id"],))
    login(client, db, warden["phone"], DEVICE_A)
    assert notices(db, warden["id"]) == ["sms_dlt", "sms_dlt"]


def test_tenants_and_staff_are_not_sent_new_device_notices(client, db, world):
    staff = world["staff"]
    login(client, db, staff["phone"], DEVICE_A)
    login(client, db, staff["phone"], DEVICE_B)
    assert notices(db, staff["id"]) == []
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'auth.new_device'").fetchone()[0] == 1


def test_erasure_forgets_known_devices(client, db, world):
    from app.privacy import erase_user

    tenant = world["staff"]
    db.execute("DELETE FROM role_grants WHERE user_id = %s", (tenant["id"],))  # a plain account
    login(client, db, tenant["phone"], DEVICE_A)
    assert db.execute("SELECT count(*) FROM known_devices WHERE user_id = %s", (tenant["id"],)).fetchone()[0] == 1
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        erase_user(c, tenant["id"], world["admin"]["id"], files=[])
    assert db.execute("SELECT count(*) FROM known_devices WHERE user_id = %s", (tenant["id"],)).fetchone()[0] == 0
