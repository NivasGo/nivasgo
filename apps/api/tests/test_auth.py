"""Login and roles: OTP, refresh rotation and reuse detection, roles, TOTP, idle timeout, grants."""
import logging
from datetime import timedelta

import psycopg
import psycopg.rows
import pyotp
import pytest

from app.config import settings
from app.security import totp
from tests.conftest import TEST_DSN, completed_upload, make_user

# The SMS ways in are tested with mobile login on (MOBILE_LOGIN_ENABLED, docs/adr/0036 §2); off is tested in
# tests/test_email_signup.py.
pytestmark = pytest.mark.usefixtures("mobile_login_on")

NEW_PHONE = "+919000945678"


def latest_code(db, phone):
    """The OTP as queued for delivery (tests only; the worker scrubs it after sending)."""
    return db.execute("""SELECT variables->>'code' FROM notifications_outbox
                         WHERE event_key = 'auth.otp' AND to_address = %s ORDER BY id DESC LIMIT 1""",
                      (phone,)).fetchone()[0]


def request(client, phone=NEW_PHONE, **kw):
    return client.post("/v1/auth/otp/request", json={"phone": phone} | kw)


def verify(client, code, phone=NEW_PHONE, **kw):
    return client.post("/v1/auth/otp/verify", json={"phone": phone, "code": code, "client": "web"} | kw)


def login(client, db, phone=NEW_PHONE, **kw):
    """Sign up (or log in) with a mobile code; returns the tokens and `me`."""
    assert request(client, phone).status_code == 202
    r = verify(client, latest_code(db, phone), phone, accept_terms=True,
               **({"profile": {"name": "Priya Reddy"}} | kw))
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "logged_in"
    return r.json()["auth"]


# --- OTP ------------------------------------------------------------------------------------------
def test_otp_request_does_not_reveal_whether_the_account_exists(client, db, world):
    known = request(client, world["owner"]["phone"])
    unknown = request(client, NEW_PHONE)
    assert known.status_code == unknown.status_code == 202
    assert known.json() == unknown.json()
    rows = db.execute("""SELECT channel::text, fallback_channels::text[], priority FROM notifications_outbox
                         WHERE event_key = 'auth.otp' ORDER BY id""").fetchall()
    assert rows == [("sms_dlt", ["whatsapp"], "urgent")] * 2  # SMS first, WhatsApp fallback


def test_otp_and_tokens_never_logged(client, db, caplog):
    caplog.set_level(logging.DEBUG)
    request(client)
    code = latest_code(db, NEW_PHONE)
    body = verify(client, code, accept_terms=True, profile={"name": "Priya Reddy"}).json()["auth"]
    logged = "\n".join(r.getMessage() for r in caplog.records)
    for secret in (code, body["access_token"], body["refresh_token"]):
        assert secret not in logged


def test_new_phone_creates_tenant_account_with_terms_recorded(client, db):
    request(client)
    code = latest_code(db, NEW_PHONE)
    profile = {"name": "Priya Reddy"}
    no_terms = verify(client, code, profile=profile)
    assert no_terms.status_code == 422 and no_terms.json()["code"] == "terms_not_accepted"
    ok = verify(client, code, accept_terms=True, language="te", profile=profile)  # same code still valid
    assert ok.status_code == 200 and ok.json()["status"] == "logged_in"
    me = ok.json()["auth"]["me"]
    assert me["name"] == "Priya Reddy" and me["email"] is None
    assert [g["role"] for g in me["grants"]] == ["tenant"] and me["language"] == "te"
    user = db.execute("SELECT terms_version, privacy_version, terms_accepted_at FROM users WHERE phone = %s",
                      (NEW_PHONE,)).fetchone()
    assert user[0] == settings.terms_version and user[1] == settings.privacy_notice_version and user[2]
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'account.created'").fetchone()[0] == 1


def test_wrong_codes_lock_the_challenge_after_five_attempts(client, db):
    request(client)
    code = latest_code(db, NEW_PHONE)
    wrong = "000000" if code != "000000" else "111111"
    codes = [verify(client, wrong, accept_terms=True).json()["code"] for _ in range(5)]
    assert codes == ["otp_invalid"] * 4 + ["otp_attempts_exceeded"]
    assert verify(client, code, accept_terms=True).json()["code"] == "otp_invalid"  # locked for good


def test_expired_code_is_rejected(client, db):
    request(client)
    code = latest_code(db, NEW_PHONE)
    db.execute("UPDATE otp_challenges SET created_at = now() - interval '10 minutes', "
               "expires_at = now() - interval '1 second'")
    assert verify(client, code, accept_terms=True).json()["code"] == "otp_invalid"


def test_new_request_supersedes_the_old_code(client, db):
    request(client)
    first = latest_code(db, NEW_PHONE)
    request(client)
    second = latest_code(db, NEW_PHONE)
    if first != second:
        assert verify(client, first, accept_terms=True).json()["code"] == "otp_invalid"
    assert verify(client, second, accept_terms=True).status_code == 200


def test_rate_limit_per_phone(client):
    assert [request(client).status_code for _ in range(3)] == [202] * 3
    blocked = request(client)
    assert blocked.status_code == 429 and blocked.json()["code"] == "rate_limited"
    assert int(blocked.headers["Retry-After"]) > 0


def test_rate_limits_per_ip_on_request_and_verify(client, monkeypatch):
    monkeypatch.setattr(settings, "otp_request_per_ip", (2, 3600))
    monkeypatch.setattr(settings, "otp_verify_per_ip", (2, 3600))
    assert request(client, "+919000911111").status_code == 202
    assert request(client, "+919000922222").status_code == 202
    assert request(client, "+919000933333").status_code == 429  # third phone from the same IP
    assert verify(client, "123456", "+919000911111").status_code == 401
    assert verify(client, "123456", "+919000922222").status_code == 401
    assert verify(client, "123456", "+919000911111").json()["code"] == "rate_limited"


def test_rate_limit_rows_store_no_phone_or_ip(client, db):
    request(client)
    keys = [r[0] for r in db.execute("SELECT key_hash FROM rate_limit_events")]
    assert keys and all(NEW_PHONE not in k and "testclient" not in k for k in keys)


# --- tokens ---------------------------------------------------------------------------------------
def test_access_token_works_and_logout_revokes_it(client, db):
    tokens = login(client, db)
    h = {"Authorization": f"Bearer {tokens['access_token']}"}
    assert client.get("/v1/me", headers=h).json()["phone"] == NEW_PHONE
    assert client.post("/v1/auth/logout", headers=h).status_code == 200
    assert client.get("/v1/me", headers=h).json()["code"] == "unauthenticated"
    assert client.post("/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]}).status_code == 401


def test_expired_access_token(client, db, monkeypatch):
    monkeypatch.setattr(settings, "access_token_ttl_seconds", -10)
    tokens = login(client, db)
    r = client.get("/v1/me", headers={"Authorization": f"Bearer {tokens['access_token']}"})
    assert r.status_code == 401 and r.json()["code"] == "token_expired"


def test_refresh_rotates_and_reuse_revokes_the_whole_family(client, db):
    first = login(client, db)
    second = client.post("/v1/auth/refresh", json={"refresh_token": first["refresh_token"]}).json()
    assert second["refresh_token"] != first["refresh_token"] and second["me"]["phone"] == NEW_PHONE

    racing = client.post("/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    assert racing.json()["code"] == "refresh_superseded"  # within the 10 s grace: refused, nothing revoked
    assert client.get("/v1/me", headers={"Authorization": f"Bearer {second['access_token']}"}).status_code == 200
    db.execute("UPDATE refresh_tokens SET used_at = now() - interval '11 seconds' WHERE used_at IS NOT NULL")
    stolen = client.post("/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    assert stolen.status_code == 401 and stolen.json()["code"] == "refresh_reused"
    # The legitimate (newer) token is dead too, and so is the access token of that session.
    assert client.post("/v1/auth/refresh", json={"refresh_token": second["refresh_token"]}).json()["code"] \
        == "refresh_invalid"
    assert client.get("/v1/me", headers={"Authorization": f"Bearer {second['access_token']}"}).status_code == 401
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'auth.refresh_reuse_detected'").fetchone()[0] == 1


def test_tampered_or_foreign_tokens_rejected(client, world):
    token = world["owner"]["h"]["Authorization"].split()[1]
    head, payload, sig = token.split(".")
    for bad in (f"{head}.{payload}.{sig[:-2]}xx", "not-a-jwt"):
        assert client.get("/v1/me", headers={"Authorization": f"Bearer {bad}"}).json()["code"] == "unauthenticated"


# --- roles ----------------------------------------------------------------------------------------
def test_tenant_cannot_use_owner_endpoints(client, db):
    tokens = login(client, db)
    r = client.post("/v1/properties", headers={"Authorization": f"Bearer {tokens['access_token']}"}, json={
        "name": "Mine", "gender_policy": "boys", "address": "x", "locality": "x", "city": "Hyderabad"})
    assert r.status_code == 403 and r.json()["code"] == "forbidden"


def test_platform_roles_need_totp_in_the_session(client, db, world, girls_pg):
    no_mfa = make_user(db, "+919000200077", "Admin no MFA", [("platform_admin", None)])
    doc = client.post(f"/v1/properties/{girls_pg['property']['id']}/compliance-documents",
                      headers=world["owner"]["h"], json={"doc_type": "fire_noc", "doc_number": "F1",
                                                         "issued_on": "2026-01-01",
                                                         "upload_id": completed_upload(db, world["owner"]["id"],
                                                                                       girls_pg["property"]["id"])}).json()
    url = f"/v1/admin/compliance-documents/{doc['id']}/verify"
    r = client.post(url, headers=no_mfa["h"])
    assert r.status_code == 403 and r.json()["code"] == "totp_required"
    assert client.post(url, headers=world["admin"]["h"]).status_code == 200  # admin fixture has MFA


def test_admin_client_requires_a_privileged_role(client, db):
    request(client)
    r = client.post("/v1/auth/otp/verify", json={"phone": NEW_PHONE, "code": latest_code(db, NEW_PHONE),
                                                 "client": "admin", "accept_terms": True})
    assert r.status_code == 403


def test_operator_scoping_holds_with_jwt_and_multi_operator_users(client, db, world, girls_pg):
    pid = girls_pg["property"]["id"]
    assert client.get(f"/v1/properties/{pid}/beds", headers=world["other_owner"]["h"]).status_code == 404
    other_op = db.execute("SELECT operator_id FROM role_grants WHERE user_id = %s",
                          (world["other_owner"]["id"],)).fetchone()[0]
    both = make_user(db, "+919000200088", "Two PGs", [("warden", world["operator_id"]), ("warden", other_op)])
    assert client.get(f"/v1/properties/{pid}/beds", headers=both["h"]).status_code == 200
    ambiguous = client.get("/v1/pending-rent", headers=both["h"])
    assert ambiguous.status_code == 422  # which operator?
    scoped = client.get("/v1/pending-rent", headers=both["h"] | {"X-Operator-Id": str(world["operator_id"])})
    assert scoped.status_code == 200
    foreign = client.get("/v1/pending-rent", headers=world["owner"]["h"] | {"X-Operator-Id": str(other_op)})
    assert foreign.status_code == 403


# --- TOTP -----------------------------------------------------------------------------------------
def test_totp_enrol_confirm_verify_replay_and_recovery(client, db):
    admin = make_user(db, "+919000200066", "New admin", [("support", None)])
    h = admin["h"]
    assert client.get("/v1/me", headers=h).json()["mfa"] == {"required": True, "optional": False, "enrolled": False,
                                                               "satisfied": False, "qa_off": False}
    enrol = client.post("/v1/auth/totp/enroll", headers=h).json()
    secret = enrol["secret"]
    assert enrol["otpauth_uri"].startswith("otpauth://totp/")
    assert client.post("/v1/auth/totp/confirm", headers=h, json={"code": "000000"}).json()["code"] == "totp_invalid"
    confirmed = client.post("/v1/auth/totp/confirm", headers=h, json={"code": pyotp.TOTP(secret).now()}).json()
    assert len(confirmed["recovery_codes"]) == 10 and confirmed["mfa"]["satisfied"] is True
    stored = db.execute("SELECT secret_ciphertext FROM user_totp WHERE user_id = %s", (admin["id"],)).fetchone()[0]
    assert secret.encode() not in bytes(stored)  # encrypted at rest

    # A new session must verify again; the same 30-second code cannot be replayed.
    with psycopg.connect(TEST_DSN, row_factory=psycopg.rows.dict_row) as c:
        from app.security.tokens import create_session
        s2 = create_session(c, admin["id"], "admin", privileged=True)
    h2 = {"Authorization": f"Bearer {s2.access_token}"}
    assert client.get("/v1/me", headers=h2).json()["mfa"]["satisfied"] is False
    replay = client.post("/v1/auth/totp/verify", headers=h2, json={"code": pyotp.TOTP(secret).now()})
    assert replay.json()["code"] == "totp_invalid"
    recovery = confirmed["recovery_codes"][0]
    assert client.post("/v1/auth/totp/verify", headers=h2, json={"recovery_code": recovery}).json()["satisfied"]
    with psycopg.connect(TEST_DSN, row_factory=psycopg.rows.dict_row) as c:
        s3 = create_session(c, admin["id"], "admin", privileged=True)
    again = client.post("/v1/auth/totp/verify", headers={"Authorization": f"Bearer {s3.access_token}"},
                        json={"recovery_code": recovery})
    assert again.json()["code"] == "totp_invalid"  # recovery codes are single-use


def test_totp_lockout_after_five_failures(client, db):
    admin = make_user(db, "+919000200055", "x", [("finance", None)])
    with psycopg.connect(TEST_DSN, row_factory=psycopg.rows.dict_row) as c:
        totp.start_enrolment(c, admin["id"], "x")
        totp.confirm(c, admin["id"])
    for _ in range(5):
        client.post("/v1/auth/totp/verify", headers=admin["h"], json={"code": "000000"})
    assert client.get("/v1/me", headers=admin["h"]).status_code == 401  # session revoked


def test_totp_failures_count_per_person_across_new_sessions(client, db):
    """Logging in again must not buy fresh guesses (ASVS 2.2.1): 10 wrong codes in an hour, over any number
    of sessions, end every session of that person and refuse further attempts until the hour has passed."""
    from app.security.tokens import create_session

    admin = make_user(db, "+919000200056", "x", [("finance", None)])
    with psycopg.connect(TEST_DSN, row_factory=psycopg.rows.dict_row) as c:
        totp.start_enrolment(c, admin["id"], "x")
        totp.confirm(c, admin["id"])

    def new_session():
        with psycopg.connect(TEST_DSN, row_factory=psycopg.rows.dict_row) as c:
            tokens = create_session(c, admin["id"], "admin", privileged=True)
        return {"Authorization": f"Bearer {tokens.access_token}"}

    sessions = [new_session() for _ in range(3)]
    for h in sessions[:2]:  # 4 wrong codes in each of two sessions: under the per-session limit of 5
        for _ in range(4):
            assert client.post("/v1/auth/totp/verify", headers=h, json={"code": "000000"}).status_code == 401
    live = sessions[2]
    assert client.get("/v1/me", headers=live).status_code == 200
    for _ in range(2):  # the 9th and 10th wrong codes for this person, from a third session
        client.post("/v1/auth/totp/verify", headers=live, json={"code": "000000"})
    for h in sessions:  # every session ended
        assert client.get("/v1/me", headers=h).status_code == 401
    fresh = new_session()  # a new login cannot try again within the hour
    r = client.post("/v1/auth/totp/verify", headers=fresh, json={"code": "000000"})
    assert r.status_code == 429 and r.json()["code"] == "rate_limited"
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'auth.totp_lockout_user'").fetchone()[0] == 1


def test_privileged_sessions_time_out_after_30_idle_minutes(client, db, world):
    h = world["admin"]["h"]
    assert client.get("/v1/me", headers=h).status_code == 200
    db.execute("UPDATE auth_sessions SET last_activity_at = now() - interval '31 minutes' WHERE id = %s",
               (world["admin"]["session_id"],))
    r = client.get("/v1/me", headers=h)
    assert r.status_code == 401 and r.json()["code"] == "session_idle_timeout"
    # Tenants and owners are not subject to the idle timeout.
    db.execute("UPDATE auth_sessions SET last_activity_at = now() - interval '3 hours' WHERE id = %s",
               (world["owner"]["session_id"],))
    assert client.get("/v1/me", headers=world["owner"]["h"]).status_code == 200


def test_privileged_refresh_also_times_out(client, db, world):
    db.execute("UPDATE auth_sessions SET last_activity_at = now() - interval '31 minutes' WHERE id = %s",
               (world["admin"]["session_id"],))
    r = client.post("/v1/auth/refresh", json={"refresh_token": world["admin"]["refresh"]})
    assert r.json()["code"] == "session_idle_timeout"


def test_privileged_session_lifetime_is_short():
    assert timedelta(hours=settings.privileged_refresh_ttl_hours) < timedelta(days=settings.refresh_token_ttl_days)


# --- grants ---------------------------------------------------------------------------------------
def test_owner_revokes_staff_with_audit_and_adds_team_only_by_invite(client, db, world):
    h = world["owner"]["h"]
    # Owners add wardens and staff with an invite link (ADR 0036 §7), never a grant keyed by a typed mobile.
    r = client.post("/v1/role-grants", headers=h, json={
        "phone": "+919000200044", "role": "warden", "operator_id": str(world["operator_id"])})
    assert r.status_code == 409 and r.json()["code"] == "team_invite_required"
    grant_id = str(db.execute("SELECT id FROM role_grants WHERE user_id = %s", (world["warden"]["id"],)).fetchone()[0])
    team = client.get("/v1/role-grants", headers=h).json()
    mine = next(x for x in team if x["id"] == grant_id)
    assert mine["phone_last4"] == world["warden"]["phone"][-4:] and "phone" not in mine
    assert all(x["operator_id"] == str(world["operator_id"]) for x in team)
    assert client.post("/v1/role-grants", headers=h, json={
        "phone": "+919000200044", "role": "platform_admin"}).status_code == 403
    other_op = db.execute("SELECT id FROM operators WHERE name = 'Other PG'").fetchone()[0]
    assert client.post("/v1/role-grants", headers=h, json={
        "phone": "+919000200044", "role": "staff", "operator_id": str(other_op)}).status_code == 403
    r = client.post(f"/v1/role-grants/{grant_id}/revoke", headers=h, json={"reason": "Left the job"})
    assert r.status_code == 200 and r.json()["revoked_at"]
    actions = [a[0] for a in db.execute("SELECT action FROM audit_log WHERE entity = 'role_grant' ORDER BY id")]
    assert actions == ["role_grant.revoke"]


def test_db_enforces_role_scope(db, world):
    uid = world["owner"]["id"]
    for role, op in (("owner", None), ("tenant", world["operator_id"]), ("platform_admin", world["operator_id"]),
                     ("authority_user", None)):
        with pytest.raises(psycopg.errors.CheckViolation):
            db.execute("INSERT INTO role_grants (user_id, role, operator_id) VALUES (%s, %s, %s)", (uid, role, op))


def test_removing_a_platform_grant_revokes_all_their_sessions(client, db, world):
    support = make_user(db, "+919000200033", "Support", [("support", None)], mfa=True)
    assert client.get("/v1/me", headers=support["h"]).status_code == 200
    grant_id = db.execute("SELECT id FROM role_grants WHERE user_id = %s", (support["id"],)).fetchone()[0]
    r = client.post(f"/v1/role-grants/{grant_id}/revoke", headers=world["admin"]["h"],
                    json={"reason": "Contract ended"})
    assert r.status_code == 200
    assert client.get("/v1/me", headers=support["h"]).status_code == 401
    detail = db.execute("SELECT detail FROM audit_log WHERE action = 'role_grant.revoke'").fetchone()[0]
    assert detail["sessions_revoked"] == 1
