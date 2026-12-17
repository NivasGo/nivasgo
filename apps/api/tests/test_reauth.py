"""Step-up re-authentication, "Confirm it's you" (docs/adr/0022): a stolen session cannot change the
mobile, the email or the password, or ask for erasure, without proving its user again in the last 10
minutes (the password, or a code to the account's current mobile)."""
from urllib.parse import parse_qs, urlparse

import pytest

from tests.conftest import make_user
from tests.test_accounts import EMAIL, PASSWORD, PHONE, audits, bearer, email_message, pw_login, stale, with_email
from tests.test_auth import latest_code

# The SMS ways in are tested with mobile login on (MOBILE_LOGIN_ENABLED, docs/adr/0036 §2); off is tested in
# tests/test_email_signup.py.
pytestmark = pytest.mark.usefixtures("mobile_login_on")

NEW_PHONE = "+919000800011"
OTHER_PHONE = "+919000300077"


def reauth(client, user, **proof):
    return client.post("/v1/me/reauth", headers=user["h"], json=proof)


def by_code(client, db, user):
    assert client.post("/v1/me/reauth/code", headers=user["h"]).status_code == 202
    return reauth(client, user, phone_code=latest_code(db, user["phone"]))


# Each sensitive change: (user setup, path, body). Users with no password confirm by mobile code.
NEW_PW = "a brand new phrase"
CASES = {
    "change mobile": (dict(password=PASSWORD, email=True), "/v1/me/contact/code", {"phone": NEW_PHONE}),
    "replace verified email": (dict(password=PASSWORD, email=True), "/v1/me/contact/code",
                               {"email": "new@example.com"}),
    "add email with the first password": (dict(password=None, email=False), "/v1/me/contact/code",
                                          {"email": "new@example.com", "password": NEW_PW}),
    "set the first password": (dict(password=None, email=True), "/v1/me/password", {"password": NEW_PW}),
    "change the password": (dict(password=PASSWORD, email=True), "/v1/me/password", {"password": NEW_PW}),
    "request erasure": (dict(password=PASSWORD, email=True), "/v1/me/data-requests", {"kind": "erasure"}),
}


def _user(db, password, email):
    user = make_user(db, PHONE, "Priya Reddy", [("tenant", None)], password=password,
                     email=None if email else False)
    return with_email(db, user) if email else user


@pytest.mark.parametrize("case", list(CASES))
def test_a_session_without_a_recent_reauth_gets_403_then_works_after_one(client, db, case):
    setup, path, body = CASES[case]
    user = stale(db, _user(db, **setup))
    r = client.post(path, headers=user["h"], json=body)
    assert r.status_code == 403 and r.json()["code"] == "reauth_required", r.text
    proved = reauth(client, user, password=PASSWORD) if setup["password"] else by_code(client, db, user)
    assert proved.status_code == 200, proved.text
    assert proved.json()["reauth_until"]
    r = client.post(path, headers=user["h"], json=body)
    assert r.status_code in (200, 201, 202), r.text
    assert audits(db, "auth.reauth") == 1


def test_a_fresh_login_counts_and_the_window_is_10_minutes(client, db):
    user = _user(db, PASSWORD, True)  # just logged in
    r = client.post("/v1/me/contact/code", headers=user["h"], json={"phone": NEW_PHONE})
    assert r.status_code == 202
    db.execute("UPDATE auth_sessions SET reauth_at = now() - interval '9 minutes' WHERE id = %s",
               (user["session_id"],))
    assert client.post("/v1/me/contact/code", headers=user["h"], json={"phone": NEW_PHONE}).status_code == 202
    stale(db, user)
    assert client.post("/v1/me/contact/code", headers=user["h"], json={"phone": NEW_PHONE}).status_code == 403


def test_verifying_a_new_mobile_also_needs_a_recent_reauth(client, db):
    user = _user(db, PASSWORD, True)
    client.post("/v1/me/contact/code", headers=user["h"], json={"phone": NEW_PHONE})
    code = latest_code(db, NEW_PHONE)
    stale(db, user)  # e.g. a stolen session finishing a change someone else started
    r = client.post("/v1/me/contact/verify", headers=user["h"], json={"phone": NEW_PHONE, "code": code})
    assert r.status_code == 403 and r.json()["code"] == "reauth_required"
    assert reauth(client, user, password=PASSWORD).status_code == 200
    r = client.post("/v1/me/contact/verify", headers=user["h"], json={"phone": NEW_PHONE, "code": code})
    assert r.status_code == 200 and r.json()["phone"] == NEW_PHONE


def test_a_first_email_on_an_account_with_a_password_needs_no_reauth(client, db):
    user = stale(db, _user(db, PASSWORD, False))
    r = client.post("/v1/me/contact/code", headers=user["h"], json={"email": EMAIL})
    assert r.status_code == 202, r.text
    code = email_message(db, EMAIL)["code"]
    r = client.post("/v1/me/contact/verify", headers=user["h"], json={"email": EMAIL, "code": code})
    assert r.status_code == 200 and r.json()["email_verified"]


def test_the_reauth_code_goes_only_to_the_users_own_mobile(client, db):
    user = stale(db, _user(db, PASSWORD, True))
    other = make_user(db, OTHER_PHONE, "Divya", [("tenant", None)])
    # No number is taken from the request: the code goes to the account's current mobile.
    assert client.post("/v1/me/reauth/code", headers=user["h"], json={"phone": OTHER_PHONE}).status_code == 202
    sent = db.execute("""SELECT to_address FROM notifications_outbox WHERE event_key = 'auth.otp'""").fetchall()
    assert sent == [(PHONE,)]
    own = latest_code(db, PHONE)

    # A login code to another number is not a reauth code.
    client.post("/v1/auth/otp/request", json={"phone": OTHER_PHONE})
    r = reauth(client, user, phone_code=latest_code(db, OTHER_PHONE))
    assert r.status_code == 401 and r.json()["code"] == "otp_invalid"
    # Nor is a code proving a new number for this account.
    db.execute("UPDATE auth_sessions SET reauth_at = now() WHERE id = %s", (user["session_id"],))
    client.post("/v1/me/contact/code", headers=user["h"], json={"phone": NEW_PHONE})
    stale(db, user)
    r = reauth(client, user, phone_code=latest_code(db, NEW_PHONE))
    assert r.status_code == 401 and r.json()["code"] == "otp_invalid"
    # Another person's session cannot use this user's reauth code, and it never logs anyone in.
    assert reauth(client, other, phone_code=own).status_code == 401
    login = client.post("/v1/auth/otp/verify", json={"phone": PHONE, "code": own, "client": "web"})
    assert login.status_code == 401
    assert audits(db, "auth.reauth_failed") == 3
    # The right code, from the right session, works once.
    assert reauth(client, user, phone_code=own).status_code == 200
    assert reauth(client, user, phone_code=own).status_code == 401


def test_reauth_is_rate_limited_and_audited_without_the_password(client, db):
    user = stale(db, _user(db, PASSWORD, True))
    for _ in range(5):
        r = reauth(client, user, password="not my password")
        assert r.status_code == 401 and r.json()["code"] == "password_incorrect"
    assert reauth(client, user, password=PASSWORD).status_code == 429  # even the right one, for a while
    details = db.execute("SELECT detail::text FROM audit_log WHERE action LIKE 'auth.reauth%'").fetchall()
    assert len(details) == 5
    assert all("not my password" not in d and "argon2" not in d for (d,) in details)
    assert reauth(client, user).status_code == 422  # one proof is required
    assert reauth(client, user, password=PASSWORD, phone_code="123456").status_code == 422


def test_changing_the_mobile_ends_every_other_session(client, db):
    user = _user(db, PASSWORD, True)
    other = pw_login(client).json()
    client.post("/v1/me/contact/code", headers=user["h"], json={"phone": NEW_PHONE})
    r = client.post("/v1/me/contact/verify", headers=user["h"],
                    json={"phone": NEW_PHONE, "code": latest_code(db, NEW_PHONE)})
    assert r.status_code == 200
    assert client.get("/v1/me", headers=user["h"]).status_code == 200
    assert client.get("/v1/me", headers=bearer(other)).status_code == 401
    assert client.post("/v1/auth/refresh", json={"refresh_token": other["refresh_token"]}).status_code == 401
    detail = db.execute("SELECT detail FROM audit_log WHERE action = 'account.phone_changed'").fetchone()[0]
    assert detail["sessions_ended"] == 1


@pytest.mark.parametrize("via", ["code", "link"])
def test_changing_the_email_ends_every_other_session_and_tells_the_old_one(client, db, via):
    user = _user(db, PASSWORD, True)
    other = pw_login(client).json()
    client.post("/v1/me/contact/code", headers=user["h"], json={"email": "new@example.com"})
    msg = email_message(db, "new@example.com")
    if via == "code":
        r = client.post("/v1/me/contact/verify", headers=user["h"], json={"email": "new@example.com",
                                                                           "code": msg["code"]})
    else:  # the link proves the inbox without a session; the session that asked is the one kept
        token = parse_qs(urlparse(msg["link"]).query)["token"][0]
        r = client.post("/v1/auth/email/verify-link", json={"token": token})
    assert r.status_code == 200, r.text
    assert client.get("/v1/me", headers=user["h"]).json()["email"] == "new@example.com"
    assert client.get("/v1/me", headers=bearer(other)).status_code == 401
    told = db.execute("SELECT to_address FROM notifications_outbox WHERE event_key = 'account.email_changed'"
                      ).fetchall()
    assert told == [(EMAIL,)]
    detail = db.execute("SELECT detail FROM audit_log WHERE action = 'account.email_changed'").fetchone()[0]
    assert detail == {"via": via, "sessions_ended": 1}


def test_sign_up_and_onboarding_never_replace_a_verified_email(client, db):
    """Only the Account page (with "Confirm it's you") replaces a verified email."""
    user = stale(db, _user(db, PASSWORD, True))
    client.post("/v1/auth/otp/request", json={"phone": PHONE})
    r = client.post("/v1/auth/otp/verify", json={"phone": PHONE, "code": latest_code(db, PHONE), "client": "web",
                                                 "profile": {"name": "Priya", "email": "attacker@example.com",
                                                             "purpose": "guest"}})
    assert r.status_code == 200, r.text
    assert email_message(db, "attacker@example.com") is None
    assert client.get("/v1/me", headers=user["h"]).json()["email"] == EMAIL
