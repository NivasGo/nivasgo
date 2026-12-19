"""Accounts (docs/adr/0022): mobile login by code, email + password login, sign-up, "finish creating your
account", guest requests, passwords (policy, cool-down, forgot/reset, change), contact changes,
enumeration-safe responses, the owner listing rule, shortlist merge and erasure."""
import logging
import time
import unicodedata
from urllib.parse import parse_qs, urlparse

import psycopg
import pytest

from app.config import settings
from tests.conftest import make_user, unlimited_plan
from tests.test_auth import latest_code
from tests.test_bookings import booking_body

# The SMS ways in are tested with mobile login on (MOBILE_LOGIN_ENABLED, docs/adr/0036 §2); off is tested in
# tests/test_email_signup.py.
pytestmark = pytest.mark.usefixtures("mobile_login_on")

PHONE = "+919000945678"
EMAIL = "priya@example.com"
PASSWORD = "monsoon kite garden 42"


def request(c, **ident):
    return c.post("/v1/auth/otp/request", json=ident)


def verify(c, code, **kw):
    return c.post("/v1/auth/otp/verify", json={"code": code, "client": "web"} | kw)


def email_message(db, email, event="account.verify_email"):
    row = db.execute("""SELECT variables FROM notifications_outbox WHERE event_key = %s AND to_address = %s
                        ORDER BY id DESC LIMIT 1""", (event, email)).fetchone()
    return row[0] if row else None


def bearer(auth):
    return {"Authorization": f"Bearer {auth['access_token']}"}


def audits(db, action):
    return db.execute("SELECT count(*) FROM audit_log WHERE action = %s", (action,)).fetchone()[0]


def with_email(db, user, email=EMAIL, verified=True):
    db.execute("UPDATE users SET email = %s, email_verified_at = CASE WHEN %s THEN now() END WHERE id = %s",
               (email, verified, user["id"]))
    return user


def stale(db, user):
    """The session last proved its user more than 10 minutes ago (no recent "Confirm it's you")."""
    db.execute("UPDATE auth_sessions SET reauth_at = now() - interval '11 minutes' WHERE id = %s",
               (user["session_id"],))
    return user


def pw_login(c, email=EMAIL, password=PASSWORD, client="web"):
    return c.post("/v1/auth/password/login", json={"email": email, "password": password, "client": client})


# --- email + password login ----------------------------------------------------------------------

def test_email_and_password_log_in_for_a_verified_email(client, db, caplog):
    caplog.set_level(logging.DEBUG)
    user = with_email(db, make_user(db, PHONE, "Priya Reddy", [("tenant", None)], password=PASSWORD))
    r = pw_login(client, email="Priya@Example.com")  # any case
    assert r.status_code == 200, r.text
    me = r.json()["me"]
    assert me["id"] == str(user["id"]) and me["email_verified"] and me["has_password"]
    assert "password" not in r.text.replace("has_password", "").replace("password_prompt", "")
    hash_ = db.execute("SELECT password_hash FROM users WHERE id = %s", (user["id"],)).fetchone()[0]
    assert hash_.startswith("$argon2id$")
    logged = "\n".join(rec.getMessage() for rec in caplog.records)
    assert PASSWORD not in logged and hash_ not in logged
    details = " ".join(str(d[0]) for d in db.execute("SELECT detail FROM audit_log"))
    assert PASSWORD not in details and "$argon2" not in details


def test_wrong_email_or_password_gives_the_same_answer_in_the_same_time(client, db):
    with_email(db, make_user(db, PHONE, "Priya Reddy", [("tenant", None)], password=PASSWORD))
    unverified = with_email(db, make_user(db, "+919000300077", "Divya", [("tenant", None)], password=PASSWORD),
                            "divya@example.com", verified=False)
    no_password = with_email(db, make_user(db, "+919000300078", "Ravi", [("tenant", None)]), "ravi@example.com")
    cases = [pw_login(client, password="wrong password here"), pw_login(client, email="nobody@example.com"),
             pw_login(client, email="ravi@example.com")]
    assert {r.status_code for r in cases} == {401}
    assert {r.json()["code"] for r in cases} == {"login_failed"}
    assert len({r.json()["detail"] for r in cases}) == 1
    assert unverified and no_password
    # An email not verified yet still logs in with its password (docs/adr/0036 section 4).
    assert pw_login(client, email="divya@example.com").status_code == 200
    # Same work either way: an unknown email is checked against a dummy hash.
    timings = []
    for email in (EMAIL, "nobody@example.com") * 3:
        start = time.perf_counter()
        pw_login(client, email=email, password="another wrong one")
        timings.append(time.perf_counter() - start)
    known, unknown = sorted(timings[0::2])[1], sorted(timings[1::2])[1]
    assert abs(known - unknown) < max(known, unknown) * 0.5 + 0.02


def test_five_failures_start_a_cool_down_and_tell_the_owner(client, db):
    with_email(db, make_user(db, PHONE, "Priya Reddy", [("tenant", None)], password=PASSWORD))
    for _ in range(5):
        assert pw_login(client, password="not my password").json()["code"] == "login_failed"
    assert email_message(db, EMAIL, "account.login_cooldown")["link"].endswith("/forgot-password")
    blocked = pw_login(client)  # the right password, during the cool-down: same answer
    assert blocked.status_code == 401 and blocked.json()["code"] == "login_failed"
    assert audits(db, "auth.password_cooldown") == 1
    # No permanent lockout: once 15 minutes have passed, it works again.
    db.execute("UPDATE rate_limit_events SET created_at = now() - interval '16 minutes' "
               "WHERE bucket = 'password_fail_email'")
    assert pw_login(client).status_code == 200


def test_password_login_is_rate_limited_per_ip(client, db, monkeypatch):
    monkeypatch.setattr(settings, "password_login_per_ip", (2, 3600))
    pw_login(client, email="a@example.com")
    pw_login(client, email="b@example.com")
    assert pw_login(client, email="c@example.com").json()["code"] == "rate_limited"


def test_password_alone_never_opens_the_admin_console(client, db):
    admin = with_email(db, make_user(db, "+919000200044", "Email Admin", [("platform_admin", None)],
                                     password=PASSWORD), "admin@example.com")
    for c in ("admin", "web"):
        r = pw_login(client, email="admin@example.com", client=c)
        assert r.status_code == 200, r.text
        auth = r.json()
        assert auth["me"]["id"] == str(admin["id"])
        assert auth["me"]["mfa"] == {"required": True, "optional": False, "enrolled": False,
                                      "satisfied": False, "qa_off": False}
        blocked = client.get("/v1/admin/overview", headers=bearer(auth))
        assert blocked.status_code == 403 and blocked.json()["code"] == "totp_required"
    hours = db.execute("SELECT extract(epoch FROM expires_at - created_at) / 3600 FROM auth_sessions "
                       "WHERE id = %s", (auth["me"]["session_id"],)).fetchone()[0]
    assert hours == settings.privileged_refresh_ttl_hours  # privileged sessions stay short


def test_a_hash_with_old_parameters_is_replaced_at_login(client, db, monkeypatch):
    user = with_email(db, make_user(db, PHONE, "Priya Reddy", [("tenant", None)], password=PASSWORD))
    old = db.execute("SELECT password_hash FROM users WHERE id = %s", (user["id"],)).fetchone()[0]
    monkeypatch.setattr(settings, "argon2_time_cost", 2)
    assert pw_login(client).status_code == 200
    new = db.execute("SELECT password_hash FROM users WHERE id = %s", (user["id"],)).fetchone()[0]
    assert new != old and "t=2" in new


# --- password rules -------------------------------------------------------------------------------

@pytest.mark.parametrize(("password", "code"), [
    ("short1", "password_too_short"), ("x" * 129, "password_too_long"), ("password123", "password_common"),
    ("Iloveyou123", "password_common"), ("priya@example.com", "password_personal"),
    ("9000945678", "password_personal"), ("Priya Reddy", "password_personal"),
])
def test_password_rules(client, db, password, code):
    user = with_email(db, make_user(db, PHONE, "Priya Reddy", [("tenant", None)]))
    r = client.post("/v1/me/password", headers=user["h"], json={"password": password})
    assert r.status_code == 422 and r.json()["code"] == code, r.text


def test_any_characters_and_no_composition_rules(client, db):
    user = with_email(db, make_user(db, PHONE, "Priya Reddy", [("tenant", None)]))
    r = client.post("/v1/me/password", headers=user["h"], json={"password": "చల్లని వాన"})
    assert r.status_code == 200 and r.json()["has_password"]
    assert pw_login(client, password="చల్లని వాన").status_code == 200


def test_passwords_are_nfkc_normalised_telugu_nfc_and_nfd_are_the_same(client, db):
    nfc = unicodedata.normalize("NFC", "హైదరాబాద్ వర్షం")  # ై is U+0C48, or U+0C46 U+0C56 when decomposed
    nfd = unicodedata.normalize("NFD", nfc)
    assert nfc != nfd
    user = with_email(db, make_user(db, PHONE, "Priya Reddy", [("tenant", None)]))
    assert client.post("/v1/me/password", headers=user["h"], json={"password": nfd}).status_code == 200
    assert pw_login(client, password=nfc).status_code == 200
    assert pw_login(client, password=nfd).status_code == 200
    # Compatibility forms too: full-width Latin typed on some keyboards is the same password.
    wide = "ｍｏｎｓｏｏｎ ｋｉｔｅ ｇａｒｄｅｎ ４２"
    with_email(db, make_user(db, "+919000300077", "Divya", [("tenant", None)], password=wide), "d@example.com")
    assert pw_login(client, email="d@example.com", password=PASSWORD).status_code == 200


# --- forgot / reset / change ------------------------------------------------------------------------

def test_forgot_password_link_resets_once_and_ends_every_session(client, db):
    user = with_email(db, make_user(db, PHONE, "Priya Reddy", [("tenant", None)], password=PASSWORD))
    same = [client.post("/v1/auth/password/forgot", json={"email": e}) for e in (EMAIL, "nobody@example.com")]
    assert {r.status_code for r in same} == {202} and len({r.text for r in same}) == 1
    link = email_message(db, EMAIL, "account.password_reset")["link"]
    assert email_message(db, "nobody@example.com", "account.password_reset") is None
    token = parse_qs(urlparse(link).query)["token"][0]
    assert len(token) >= 43  # 32 random bytes
    stored = db.execute("SELECT token_hash, expires_at - created_at FROM password_resets").fetchone()
    assert stored[0] != token and stored[1].total_seconds() == 30 * 60

    r = client.post("/v1/auth/password/reset", json={"token": token, "password": "a brand new phrase"})
    assert r.status_code == 200 and r.json() == {"status": "reset"}
    assert client.post("/v1/auth/password/reset", json={"token": token, "password": "another new phrase"}
                       ).json()["code"] == "link_invalid"  # single use
    assert client.get("/v1/me", headers=user["h"]).status_code == 401  # every session ended
    assert pw_login(client).status_code == 401
    assert pw_login(client, password="a brand new phrase").status_code == 200
    told = db.execute("SELECT channel::text, to_address, fallback_channels::text[] FROM notifications_outbox "
                      "WHERE event_key = 'account.password_changed'").fetchall()
    assert told == [("email_ses", EMAIL, [])]  # the verified email; no SMS (it costs money)
    assert audits(db, "account.password_changed") == 1


def test_reset_links_expire_and_requests_are_rate_limited(client, db):
    with_email(db, make_user(db, PHONE, "Priya Reddy", [("tenant", None)], password=PASSWORD))
    client.post("/v1/auth/password/forgot", json={"email": EMAIL})
    token = parse_qs(urlparse(email_message(db, EMAIL, "account.password_reset")["link"]).query)["token"][0]
    db.execute("UPDATE password_resets SET created_at = now() - interval '31 minutes', "
               "expires_at = now() - interval '1 minute'")
    assert client.post("/v1/auth/password/reset", json={"token": token, "password": "a brand new phrase"}
                       ).json()["code"] == "link_invalid"
    for _ in range(2):
        client.post("/v1/auth/password/forgot", json={"email": EMAIL})
    assert client.post("/v1/auth/password/forgot", json={"email": EMAIL}).json()["code"] == "rate_limited"


def test_changing_the_password_needs_reauth_and_ends_other_sessions(client, db):
    user = with_email(db, make_user(db, PHONE, "Priya Reddy", [("tenant", None)], password=PASSWORD))
    other = pw_login(client).json()  # another device
    url = "/v1/me/password"
    stale(db, user)
    nothing = client.post(url, headers=user["h"], json={"password": "a brand new phrase"})
    assert nothing.status_code == 403 and nothing.json()["code"] == "reauth_required"
    assert client.post(url, headers=user["h"], json={"password": "a brand new phrase",
                                                      "current_password": "wrong one!"}).json()["code"] \
        == "password_incorrect"
    r = client.post(url, headers=user["h"], json={"password": "a brand new phrase", "current_password": PASSWORD})
    assert r.status_code == 200
    assert client.get("/v1/me", headers=user["h"]).status_code == 200  # this session stays
    assert client.get("/v1/me", headers=bearer(other)).status_code == 401  # the other one ended
    assert client.post("/v1/auth/refresh", json={"refresh_token": other["refresh_token"]}).status_code == 401
    assert audits(db, "account.password_changed") == 1

    # Or with a code to the person's own mobile.
    stale(db, user)
    assert client.post("/v1/me/reauth/code", headers=user["h"]).status_code == 202
    code = latest_code(db, PHONE)
    r = client.post(url, headers=user["h"], json={"password": "third phrase here", "phone_code": code})
    assert r.status_code == 200, r.text


def password_notices(db, user_id):
    return db.execute("""SELECT event_key, channel::text, fallback_channels::text[] FROM notifications_outbox
                         WHERE event_key LIKE 'account.password_%%' AND event_key <> 'account.password_reset'
                         AND recipient_user_id = %s ORDER BY id""", (user_id,)).fetchall()


def test_setting_a_first_password_is_told_by_email_not_sms(client, db):
    """2026-12-05: a password set from the "Set a password" prompt sent nothing, so the person never heard."""
    user = with_email(db, make_user(db, PHONE, "Priya Reddy", [("tenant", None)]))
    assert client.post("/v1/me/password", headers=user["h"], json={"password": PASSWORD}).status_code == 200
    assert password_notices(db, user["id"]) == [("account.password_set", "email_ses", [])]
    row = db.execute("SELECT to_address, variables FROM notifications_outbox WHERE event_key = "
                     "'account.password_set'").fetchone()
    assert row == (EMAIL, {})  # nothing about the password in the message


def test_password_notices_go_by_push_with_the_app_and_by_sms_only_without_email_or_app(client, db):
    pushed = make_user(db, PHONE, "Priya Reddy", [("tenant", None)], password=PASSWORD, email=False)
    client.post("/v1/me/push-tokens", headers=pushed["h"],
                json={"token": "fcmtoken_abcdefghijklmnop:APA91bExampleExampleExample", "platform": "android"})
    assert client.post("/v1/me/password", headers=pushed["h"],
                       json={"password": "a brand new phrase", "current_password": PASSWORD}).status_code == 200
    assert password_notices(db, pushed["id"]) == [("account.password_changed", "push_expo", [])]

    neither = make_user(db, "+919000031771", "Divya", [("tenant", None)], email=False)
    assert client.post("/v1/me/password", headers=neither["h"], json={"password": PASSWORD}).status_code == 200
    assert password_notices(db, neither["id"]) == [("account.password_set", "sms_dlt", ["whatsapp"])]


def test_set_password_from_account_after_a_mobile_login(client, db):
    user = with_email(db, make_user(db, PHONE, "Priya Reddy", [("tenant", None)]))
    assert client.get("/v1/me", headers=user["h"]).json()["has_password"] is False
    r = client.post("/v1/me/password", headers=user["h"], json={"password": PASSWORD})
    assert r.status_code == 200 and r.json()["has_password"]
    assert audits(db, "account.password_set") == 1
    assert pw_login(client).status_code == 200


# --- sign-up and finish ---------------------------------------------------------------------------

def test_finish_creating_an_account_from_a_mobile(client, db):
    request(client, phone=PHONE)
    r = verify(client, latest_code(db, PHONE), phone=PHONE)
    assert r.json()["status"] == "finish_account" and r.json()["signup"]["needs"] == ["name"]
    assert db.execute("SELECT count(*) FROM users WHERE phone = %s", (PHONE,)).fetchone()[0] == 0
    body = {"signup_token": r.json()["signup"]["signup_token"], "name": "Ravi", "client": "web"}
    assert client.post("/v1/auth/signup/finish", json=body | {"accept_terms": False}).json()["code"] \
        == "terms_not_accepted"
    assert client.post("/v1/auth/signup/finish", json=body | {"accept_terms": True, "email": "ravi@example.com"}
                       ).json()["code"] == "password_required"  # an email comes with a password
    ok = client.post("/v1/auth/signup/finish", json=body | {"accept_terms": True, "email": "ravi@example.com",
                                                             "password": PASSWORD})
    assert ok.status_code == 200 and ok.json()["me"]["email"] == "ravi@example.com"
    assert ok.json()["me"]["email_verified"] is False and ok.json()["me"]["has_password"]
    assert email_message(db, "ravi@example.com")["link"].startswith(f"{settings.web_base_url}/verify-email?token=")
    assert client.post("/v1/auth/signup/finish", json=body | {"accept_terms": True}).json()["code"] \
        == "signup_expired"  # used once
    # Email login works before the email is verified (docs/adr/0036 section 4); requests wait for it.
    assert pw_login(client, email="ravi@example.com").status_code == 200


def test_sign_up_with_an_email_that_has_an_account_says_nothing_on_screen(client, db):
    existing = with_email(db, make_user(db, "+919000300077", "Priya Reddy", [("tenant", None)]))
    request(client, phone=PHONE)
    r = verify(client, latest_code(db, PHONE), phone=PHONE, accept_terms=True,
               profile={"name": "Someone", "email": EMAIL, "password": PASSWORD})
    assert r.status_code == 200 and r.json()["status"] == "logged_in"
    me = r.json()["auth"]["me"]
    assert me["id"] != str(existing["id"]) and me["email"] is None  # nothing attached, nothing revealed
    notice = email_message(db, EMAIL, "account.exists")
    assert notice["link"] == f"{settings.web_base_url}/forgot-password"
    assert email_message(db, EMAIL) is None  # no verify code to an address someone else owns


def test_sign_up_needs_a_password_with_an_email_but_guests_do_not(client, db):
    request(client, phone=PHONE)
    code = latest_code(db, PHONE)
    r = verify(client, code, phone=PHONE, accept_terms=True, profile={"name": "Divya", "email": EMAIL})
    assert r.json()["code"] == "password_required"
    weak = verify(client, code, phone=PHONE, accept_terms=True,
                  profile={"name": "Divya", "email": EMAIL, "password": "password1"})
    assert weak.json()["code"] == "password_common"
    guest_ok = verify(client, code, phone=PHONE, accept_terms=True,
                      profile={"name": "Divya", "email": EMAIL, "purpose": "guest"})
    assert guest_ok.status_code == 200 and guest_ok.json()["auth"]["me"]["has_password"] is False


def test_mobile_codes_answer_the_same_whether_or_not_an_account_exists(client, db):
    make_user(db, PHONE, "Priya Reddy", [("tenant", None)])
    responses = [request(client, phone=PHONE), request(client, phone="+919000911111")]
    assert {r.status_code for r in responses} == {202} and len({r.text for r in responses}) == 1
    assert request(client, email=EMAIL).status_code == 422  # email login uses a password, not a code


def test_sign_up_with_an_existing_number_just_logs_in(client, db):
    existing = make_user(db, PHONE, "Priya Reddy", [("tenant", None)], email=False)
    request(client, phone=PHONE)
    r = verify(client, latest_code(db, PHONE), phone=PHONE, accept_terms=True,
               profile={"name": "Someone Else", "email": EMAIL, "password": PASSWORD})
    assert r.status_code == 200 and r.json()["status"] == "logged_in"
    me = r.json()["auth"]["me"]
    assert me["id"] == str(existing["id"]) and me["name"] == "Priya Reddy"
    assert me["email"] == EMAIL and me["email_verified"] is False and me["has_password"]
    assert db.execute("SELECT count(*) FROM users").fetchone()[0] == 1


def test_admin_console_never_creates_accounts(client, db):
    request(client, phone=PHONE)
    r = verify(client, latest_code(db, PHONE), phone=PHONE, client="admin", accept_terms=True,
               profile={"name": "New Person"})
    assert r.status_code == 403
    assert db.execute("SELECT count(*) FROM users").fetchone()[0] == 0


# --- guest requests ----------------------------------------------------------------------------------

def guest(client, db, pg_, phone=PHONE, name="Priya Reddy", email=EMAIL):
    """The old guest form behind MOBILE_LOGIN_ENABLED: name, mobile, email; the code on the same screen; then the
    request, which waits for a verified email (docs/adr/0036 section 5: the verify link is opened first)."""
    assert request(client, phone=phone).status_code == 202
    r = verify(client, latest_code(db, phone), phone=phone, accept_terms=True,
               profile={"name": name, "email": email, "purpose": "guest"})
    assert r.status_code == 200 and r.json()["status"] == "logged_in", r.text
    auth = r.json()["auth"]
    b = client.post("/v1/bookings", headers=bearer(auth), json=booking_body(pg_))
    if b.status_code == 403:  # a new email: not verified yet
        assert b.json()["code"] == "email_not_verified"
        link = email_message(db, email, "account.verify_email")["link"]
        token = parse_qs(urlparse(link).query)["token"][0]
        assert client.post("/v1/auth/email/verify-link", json={"token": token}).json() == {"status": "verified"}
        assert client.post("/v1/auth/email/verify-link", json={"token": token}).json()["code"] == "link_invalid"
        b = client.post("/v1/bookings", headers=bearer(auth), json=booking_body(pg_))
    assert b.status_code == 201, b.text
    client.post("/v1/auth/logout", headers=bearer(auth))  # a guest keeps no session
    return auth, b.json()


@pytest.fixture()
def listed_pg(client, db, world, girls_pg):
    pid = girls_pg["property"]["id"]
    client.post(f"/v1/properties/{pid}/vacancy/confirm", headers=world["owner"]["h"])
    db.execute("UPDATE properties SET listed = true WHERE id = %s", (pid,))
    return {"id": pid, **girls_pg}


def test_guest_request_creates_a_tenant_and_the_owner_hears_about_it(client, db, world, listed_pg):
    auth, booking = guest(client, db, listed_pg)
    user = db.execute("SELECT id, name, email, email_verified_at FROM users WHERE phone = %s", (PHONE,)).fetchone()
    assert user[1] == "Priya Reddy" and user[2] == EMAIL and user[3] is not None  # verified by the link first
    roles = db.execute("SELECT role::text FROM role_grants WHERE user_id = %s", (user[0],)).fetchall()
    assert roles == [("tenant",)]
    assert db.execute("SELECT tenant_user_id FROM bookings WHERE id = %s", (booking["id"],)).fetchone()[0] == user[0]
    assert audits(db, "account.email_verified") == 1
    assert db.execute("SELECT count(*) FROM notifications_outbox WHERE event_key = 'booking.requested'"
                      ).fetchone()[0] >= 1
    # The session was ended; the requests stay with the account.
    assert client.get("/v1/me", headers=bearer(auth)).status_code == 401
    client.post(f"/v1/owner/bookings/{booking['id']}/decline", headers=world["owner"]["h"], json={"reason": "Full"})
    sent = db.execute("""SELECT variables->>'link' FROM notifications_outbox
                         WHERE event_key = 'booking.declined'""").fetchall()
    assert sent and sent[0][0] == f"{settings.web_base_url}/bookings?ref={booking['ref']}"


def test_guest_request_attaches_to_the_existing_account(client, db, world, listed_pg):
    existing = with_email(db, make_user(db, PHONE, "Priya Reddy", [("tenant", None)]), "old@example.com")
    _, booking = guest(client, db, listed_pg, name="P R", email="new@example.com")
    assert db.execute("SELECT count(*) FROM users WHERE phone = %s", (PHONE,)).fetchone()[0] == 1
    assert db.execute("SELECT tenant_user_id FROM bookings WHERE id = %s", (booking["id"],)).fetchone()[0] \
        == existing["id"]
    # A verified email is never replaced by a form (only from Account, after "Confirm it's you").
    row = db.execute("SELECT name, email, email_verified_at IS NOT NULL FROM users WHERE id = %s",
                     (existing["id"],)).fetchone()
    assert row == ("Priya Reddy", "old@example.com", True)
    assert email_message(db, "new@example.com", "account.verify_email") is None


# --- adding or changing a mobile or email -------------------------------------------------------------

def _open_verify_link(client, db, email):
    token = parse_qs(urlparse(email_message(db, email, "account.verify_email")["link"]).query)["token"][0]
    return client.post("/v1/auth/email/verify-link", json={"token": token})


def test_changing_email_needs_the_link_sent_to_the_new_one_and_tells_the_old_one(client, db):
    user = with_email(db, make_user(db, PHONE, "Priya Reddy", [("tenant", None)], password=PASSWORD),
                      "old@example.com")
    h = user["h"]
    assert client.post("/v1/me/contact/code", headers=h, json={"email": "new@example.com"}).status_code == 202
    assert client.get("/v1/me", headers=h).json()["email"] == "old@example.com"  # unchanged until verified
    message = email_message(db, "new@example.com", "account.verify_email")
    assert set(message) == {"link"}  # a link only: the email carries no code
    # The code route refuses emails: an email is verified only by opening its link.
    refused = client.post("/v1/me/contact/verify", headers=h, json={"email": "new@example.com", "code": "123456"})
    assert refused.status_code == 422 and refused.json()["code"] == "email_verify_by_link"
    assert _open_verify_link(client, db, "new@example.com").json() == {"status": "verified"}
    r = client.get("/v1/me", headers=h)
    assert r.json()["email"] == "new@example.com" and r.json()["email_verified"]
    old = db.execute("""SELECT to_address FROM notifications_outbox WHERE event_key = 'account.email_changed'"""
                     ).fetchall()
    assert old == [("old@example.com",)]
    assert audits(db, "account.email_changed") == 1

    # Someone else's email cannot be taken: the same answer on screen, no code; that inbox is told instead
    # (docs/adr/0036 section 4), and a guessed code is refused.
    other = with_email(db, make_user(db, "+919000300077", "Divya", [("tenant", None)]), "divya@example.com")
    assert client.post("/v1/me/contact/code", headers=h, json={"email": "divya@example.com"}).status_code == 202
    assert email_message(db, "divya@example.com", "account.verify_email") is None
    assert email_message(db, "divya@example.com", "account.exists") is not None
    taken = client.post("/v1/me/contact/verify", headers=h, json={"email": "divya@example.com", "code": "123456"})
    assert taken.status_code >= 400
    assert client.get("/v1/me", headers=h).json()["email"] == "new@example.com" and other
    with pytest.raises(psycopg.errors.UniqueViolation):  # one verified email per address, in the database
        db.execute("UPDATE users SET email = 'divya@example.com', email_verified_at = now() WHERE id = %s",
                   (user["id"],))


def test_changing_mobile_needs_a_code_to_the_new_one_and_tells_the_old_one(client, db):
    user = make_user(db, PHONE, "Priya Reddy", [("tenant", None)])
    new = "+919000800011"
    assert client.post("/v1/me/contact/code", headers=user["h"], json={"phone": new}).status_code == 202
    code = latest_code(db, new)
    # A code for the new number proves it for this account only: another user cannot use it.
    other = make_user(db, "+919000300077", "Divya", [("tenant", None)])
    assert client.post("/v1/me/contact/verify", headers=other["h"], json={"phone": new, "code": code}
                       ).json()["code"] == "otp_invalid"
    r = client.post("/v1/me/contact/verify", headers=user["h"], json={"phone": new, "code": code})
    assert r.status_code == 200 and r.json()["phone"] == new
    notice = db.execute("""SELECT to_address, variables->>'last4' FROM notifications_outbox
                           WHERE event_key = 'account.phone_changed'""").fetchall()
    assert notice == [(PHONE, "0011")]
    assert audits(db, "account.phone_changed") == 1
    client.post("/v1/me/contact/code", headers=other["h"], json={"phone": new})
    taken = client.post("/v1/me/contact/verify", headers=other["h"], json={"phone": new, "code": latest_code(db, new)})
    assert taken.json()["code"] == "phone_in_use"


# --- owners: a listing goes live only with a verified mobile and email -------------------------------

def test_owner_listing_is_blocked_until_mobile_and_email_are_verified(client, db, girls_pg):
    pid = girls_pg["property"]["id"]
    op = db.execute("SELECT operator_id FROM properties WHERE id = %s", (pid,)).fetchone()[0]
    db.execute("UPDATE properties SET listed = false WHERE id = %s", (pid,))
    db.execute("UPDATE role_grants SET revoked_at = now() WHERE operator_id = %s AND role = 'owner'", (op,))
    owner = make_user(db, "+919000200061", "New Owner", [("owner", op)], email=False)
    client.post(f"/v1/properties/{pid}/vacancy/confirm", headers=owner["h"])
    db.execute("INSERT INTO photos (property_id, purpose, status, media_key, uploaded_by, label, width, height) "
               "VALUES (%s, 'listing_photo', 'approved', 'listing/x.webp', %s, 'room', 1200, 800)",
               (pid, owner["id"]))
    r = client.post(f"/v1/properties/{pid}/publish", headers=owner["h"])
    assert r.status_code == 403 and r.json()["code"] == "email_not_verified"  # docs/adr/0036 section 5
    with pytest.raises(psycopg.errors.CheckViolation):  # the database refuses it too
        db.execute("UPDATE properties SET listed = true WHERE id = %s", (pid,))

    no_pw = client.post("/v1/me/contact/code", headers=owner["h"], json={"email": "owner@example.com"})
    assert no_pw.json()["code"] == "password_required"  # "Add email" asks for a password too
    client.post("/v1/me/contact/code", headers=owner["h"], json={"email": "owner@example.com", "password": PASSWORD})
    still = client.post(f"/v1/properties/{pid}/publish", headers=owner["h"])
    assert still.json()["code"] == "email_not_verified"  # saved but not verified yet
    _open_verify_link(client, db, "owner@example.com")
    assert client.post(f"/v1/properties/{pid}/publish", headers=owner["h"]).json() == {"listed": True, "missing": []}


# --- shortlist kept on the device, merged at login ----------------------------------------------------

def test_device_shortlist_merges_into_the_account(client, db, world, listed_pg, girls_pg):
    unlimited_plan(db, world["operator_id"])  # a second property: more than Free allows
    hidden = client.post("/v1/properties", headers=world["owner"]["h"], json={
        "name": "Hidden PG", "gender_policy": "boys", "address": "x", "locality": "Gachibowli",
        "city": "Hyderabad"}).json()["id"]
    db.execute("UPDATE properties SET listed = false WHERE id = %s", (hidden,))
    cards = client.get("/v1/public/listings/cards", params={"ids": [listed_pg["id"], hidden]})
    assert cards.status_code == 200 and [c["id"] for c in cards.json()] == [listed_pg["id"]]
    assert "Anjaiah" not in cards.text and "+91" not in cards.text  # public data only

    tenant = make_user(db, PHONE, "Priya Reddy", [("tenant", None)])
    r = client.post("/v1/me/shortlist/merge", headers=tenant["h"],
                    json={"property_ids": [listed_pg["id"], hidden, listed_pg["id"]]})
    assert r.status_code == 200 and r.json()["property_ids"] == [listed_pg["id"]]
    again = client.post("/v1/me/shortlist/merge", headers=tenant["h"], json={"property_ids": [listed_pg["id"]]})
    assert again.json()["property_ids"] == [listed_pg["id"]]  # idempotent
    assert client.post("/v1/me/shortlist/merge", json={"property_ids": []}).status_code == 401


# --- erasure and admin lookup ------------------------------------------------------------------------

def test_erasure_removes_password_codes_links_and_the_verified_email(client, db, world):
    user = with_email(db, make_user(db, PHONE, "Priya Reddy", [("tenant", None)], password=PASSWORD))
    client.post("/v1/me/contact/code", headers=user["h"], json={"email": "next@example.com"})  # code + link
    client.post("/v1/auth/password/forgot", json={"email": EMAIL})  # a reset token
    other = make_user(db, "+919000300077", "Divya", [("tenant", None)], password=PASSWORD)
    client.post("/v1/me/contact/code", headers=other["h"], json={"email": "x@example.com"})  # someone else's
    req = client.post("/v1/me/data-requests", headers=user["h"], json={"kind": "erasure"}).json()
    export = client.get("/v1/me/data-export", headers=user["h"])
    assert "argon2" not in export.text and PASSWORD not in export.text  # the export never has the hash
    done = client.post(f"/v1/admin/data-requests/{req['id']}/close", headers=world["admin"]["h"],
                       json={"action": "erase"})
    assert done.status_code == 200, done.text
    assert db.execute("SELECT email, email_verified_at, password_hash FROM users WHERE id = %s",
                      (user["id"],)).fetchone() == (None, None, None)
    left = db.execute("SELECT count(*) FROM otp_challenges WHERE email IN (%s, 'next@example.com') OR user_id = %s",
                      (EMAIL, user["id"])).fetchone()[0]
    assert left == 0
    assert db.execute("SELECT count(*) FROM password_resets WHERE user_id = %s", (user["id"],)).fetchone()[0] == 0
    assert db.execute("SELECT count(*) FROM otp_challenges WHERE email = 'x@example.com'").fetchone()[0] == 1
    assert pw_login(client).status_code == 401


def test_admin_finds_a_person_by_exact_email_and_it_is_logged(client, db, world):
    user = with_email(db, make_user(db, PHONE, "Priya Reddy", [("tenant", None)]))
    support = make_user(db, "+919000200111", "Support", [("support", None)], mfa=True)
    r = client.post("/v1/admin/users/find", json={"email": "PRIYA@example.com"}, headers=support["h"])
    assert r.status_code == 200 and [u["id"] for u in r.json()] == [str(user["id"])]
    assert r.json()[0]["email_verified"] is True
    find = "/v1/admin/users/find"
    assert client.post(find, json={"email": "priya@example"}, headers=support["h"]).status_code == 422
    assert client.post(find, json={"email": "pri@example.com"}, headers=support["h"]).json() == []
    assert client.post("/v1/admin/users/find", json={}, headers=support["h"]).status_code == 422  # phone or email
    detail = db.execute("SELECT detail FROM audit_log WHERE action = 'user.lookup' ORDER BY id").fetchall()
    assert [d[0]["by"] for d in detail] == ["email", "email"]
