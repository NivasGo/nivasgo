"""Email sign-in (docs/adr/0036 §1-6): MOBILE_LOGIN_ENABLED gates every SMS way in, the admin console never takes a
code, sign-up by email (no account fishing), the verify link, Resend link, the email-verified gate on requests and
publishing, and guest requests held until their emailed link is opened."""
import hashlib
import logging
from datetime import date, timedelta
from urllib.parse import parse_qs, urlparse

import psycopg
import pytest
from psycopg.rows import dict_row

from app.config import settings
from tests.conftest import TEST_DSN, make_user
from tests.test_bookings import booking_body, slots

PASSWORD = "monsoon kite garden 42"
PHONE = "+919000946001"


def signup(c, email="kiran@example.com", **over):
    return c.post("/v1/auth/signup", json={"name": "Kiran Rao", "email": email, "password": PASSWORD,
                                           "phone": PHONE, "accept_terms": True, "client": "web"} | over)


@pytest.fixture()
def pg(client, db, world, girls_pg):
    """The girls' PG, listed with fresh availability (as tests/test_bookings.py sets it up)."""
    pid = girls_pg["property"]["id"]
    client.post(f"/v1/properties/{pid}/vacancy/confirm", headers=world["owner"]["h"])
    slug = db.execute("SELECT slug FROM properties WHERE id = %s", (pid,)).fetchone()[0]
    return {"id": pid, "slug": slug, **girls_pg}


def outbox(db, email, event):
    row = db.execute("""SELECT variables FROM notifications_outbox WHERE event_key = %s AND to_address = %s
                        ORDER BY id DESC LIMIT 1""", (event, email)).fetchone()
    return row[0] if row else None


def link_token(db, email, event="account.verify_email"):
    return parse_qs(urlparse(outbox(db, email, event)["link"]).query)["token"][0]


def bearer(auth):
    return {"Authorization": f"Bearer {auth['access_token']}"}


# --- MOBILE_LOGIN_ENABLED --------------------------------------------------------------------------

SMS_ROUTES = [
    ("/v1/auth/otp/request", {"phone": PHONE}),
    ("/v1/auth/otp/verify", {"phone": PHONE, "code": "123456", "client": "web"}),
    ("/v1/auth/signup/finish", {"signup_token": "x" * 30, "name": "Kiran", "client": "web", "accept_terms": True}),
    ("/v1/auth/password/reset-code", {"phone": PHONE, "code": "123456", "password": PASSWORD, "client": "web"}),
    ("/v1/auth/password/forgot", {"phone": PHONE}),
    ("/v1/auth/password/login", {"phone": PHONE, "password": PASSWORD, "client": "web"}),
]


def test_options_say_whether_mobile_login_is_on(client, monkeypatch):
    assert client.get("/v1/auth/options").json() == {"mobile_login": False}
    monkeypatch.setattr(settings, "mobile_login_enabled", True)
    assert client.get("/v1/auth/options").json() == {"mobile_login": True}


@pytest.mark.parametrize(("path", "body"), SMS_ROUTES)
def test_mobile_login_off_refuses_every_sms_way_in(client, db, path, body):
    make_user(db, PHONE, "Kiran", password=PASSWORD)
    r = client.post(path, json=body)
    assert r.status_code == 403 and r.json()["code"] == "mobile_login_off", r.text
    assert db.execute("SELECT count(*) FROM otp_challenges").fetchone()[0] == 0  # nothing was sent


@pytest.mark.parametrize(("path", "body"), SMS_ROUTES)
def test_mobile_login_on_lets_them_through(client, db, path, body, mobile_login_on):
    make_user(db, PHONE, "Kiran", password=PASSWORD)
    r = client.post(path, json=body)
    assert r.json().get("code") != "mobile_login_off", r.text


def test_confirm_its_you_by_sms_follows_the_setting_and_a_password_always_works(client, db, monkeypatch):
    u = make_user(db, PHONE, "Kiran", password=PASSWORD)
    r = client.post("/v1/me/reauth/code", headers=u["h"])
    assert r.status_code == 403 and r.json()["code"] == "mobile_login_off"
    r = client.post("/v1/me/reauth", headers=u["h"], json={"phone_code": "123456"})
    assert r.status_code == 403 and r.json()["code"] == "mobile_login_off"
    r = client.post("/v1/me/contact/code", headers=u["h"], json={"phone": "+919000946002"})
    assert r.status_code == 403 and r.json()["code"] == "mobile_login_off"
    assert client.post("/v1/me/reauth", headers=u["h"], json={"password": PASSWORD}).status_code == 200
    monkeypatch.setattr(settings, "mobile_login_enabled", True)
    assert client.post("/v1/me/reauth/code", headers=u["h"]).status_code == 202


def test_the_admin_console_never_signs_in_or_confirms_by_mobile(client, db, mobile_login_on):
    admin = make_user(db, PHONE, "Srini", [("platform_admin", None)], client="admin", mfa=True, password=PASSWORD)
    for path, body in SMS_ROUTES:
        if "client" in body:
            r = client.post(path, json=body | {"client": "admin"})
            if path.endswith("reset-code") or path.endswith("finish"):
                assert r.status_code == 422, (path, r.text)  # not even a valid client there
            else:
                assert r.status_code == 403 and r.json()["code"] == "mobile_login_off", (path, r.text)
    r = client.post("/v1/me/reauth/code", headers=admin["h"])
    assert r.status_code == 403 and r.json()["code"] == "mobile_login_off"
    # Email + password is the admin console's one way in.
    r = client.post("/v1/auth/password/login", json={"email": f"user{PHONE[1:]}@example.com", "password": PASSWORD,
                                                     "client": "admin"})
    assert r.status_code == 200, r.text


# --- sign-up by email -------------------------------------------------------------------------------

def test_sign_up_logs_in_at_once_with_an_unverified_email_and_sends_the_link(client, db, caplog):
    caplog.set_level(logging.DEBUG)
    r = signup(client, email="Kiran@Example.com", business_name="Sri  Sai Hostels")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["status"] == "signed_in"
    me = body["auth"]["me"]
    assert me["email"] == "kiran@example.com" and not me["email_verified"] and me["has_password"]
    assert me["phone"] == PHONE and me["signup_business_name"] == "Sri Sai Hostels"
    assert [g["role"] for g in me["grants"]] == ["tenant"]
    row = db.execute("SELECT phone_verified_at, password_hash, terms_accepted_at FROM users WHERE email = %s",
                     ("kiran@example.com",)).fetchone()
    assert row[0] is None and row[1].startswith("$argon2id$") and row[2] is not None  # mobile: a contact only
    token = link_token(db, "kiran@example.com")
    # Only a hash of the link is stored, never the token.
    stored = db.execute("SELECT link_hash FROM otp_challenges WHERE email = %s", ("kiran@example.com",)).fetchone()[0]
    assert token not in stored and hashlib.sha256(token.encode()).hexdigest() != token
    logged = "\n".join(rec.getMessage() for rec in caplog.records)
    audits = " ".join(str(d[0]) for d in db.execute("SELECT detail FROM audit_log"))
    for secret in (PASSWORD, token, row[1], body["auth"]["refresh_token"]):
        assert secret not in logged and secret not in audits
    # Email + password logs in before the email is verified.
    r = client.post("/v1/auth/password/login", json={"email": "kiran@example.com", "password": PASSWORD,
                                                     "client": "mobile"})
    assert r.status_code == 200 and r.json()["me"]["email_verified"] is False


def test_sign_up_with_a_used_email_signs_nobody_in_and_tells_that_inbox(client, db):
    existing = make_user(db, "+919000946009", "Asha", email="asha@example.com", password="another fine password 7")
    r = signup(client, email="ASHA@example.com")
    assert r.status_code == 200 and r.json() == {"status": "check_email", "auth": None}
    assert set(r.json()) == set(signup(client, email="new@example.com").json())  # same shape as a new sign-up
    assert outbox(db, "asha@example.com", "account.exists")["link"] == f"{settings.web_base_url}/forgot-password"
    assert db.execute("SELECT count(*) FROM users WHERE email = 'asha@example.com'").fetchone()[0] == 1
    assert db.execute("SELECT count(*) FROM auth_sessions WHERE user_id = %s",
                      (existing["id"],)).fetchone()[0] == 1  # only the fixture's session
    pw = db.execute("SELECT password_hash FROM users WHERE id = %s", (existing["id"],)).fetchone()[0]
    assert not __import__("app.security.passwords", fromlist=["verify"]).verify(pw, PASSWORD)  # untouched


def test_sign_up_needs_terms_a_good_password_and_is_rate_limited(client, db):
    assert signup(client, accept_terms=False).json()["code"] == "terms_not_accepted"
    assert signup(client, password="short").json()["code"] == "password_too_short"
    assert signup(client, client="admin").status_code == 422  # the admin console has no sign-up
    codes = [signup(client, email="burst@example.com").status_code for _ in range(4)]
    assert codes[:3] == [200, 200, 200] and codes[3] == 429


def test_owner_sign_up_name_becomes_the_business_name(client, db):
    auth = signup(client, business_name="Krishna Residency")
    me = auth.json()["auth"]
    r = client.post("/v1/onboarding", headers=bearer(me), json={
        "your_name": "Kiran Rao", "accept_owner_terms": True, "language": "en",
        "property": {"name": "Krishna Residency Madhapur", "gender_policy": "boys", "kind": "pg",
                     "address": "Road 5, Madhapur", "city_slug": "hyderabad", "locality_slug": "ameerpet",
                     "food_included": True}})
    assert r.status_code == 201, r.text
    name = db.execute("SELECT name FROM operators WHERE id = %s", (r.json()["operator_id"],)).fetchone()[0]
    assert name == "Krishna Residency"


# --- the verify link and Resend link ----------------------------------------------------------------

def test_verify_link_is_single_use_and_expires(client, db):
    auth = signup(client).json()["auth"]
    token = link_token(db, "kiran@example.com")
    assert client.post("/v1/auth/email/verify-link", json={"token": token}).json() == {"status": "verified"}
    again = client.post("/v1/auth/email/verify-link", json={"token": token})
    assert again.status_code == 401 and again.json()["code"] == "link_invalid"
    assert client.get("/v1/me", headers=bearer(auth)).json()["email_verified"] is True

    auth2 = signup(client, email="late@example.com").json()["auth"]
    late = link_token(db, "late@example.com")
    db.execute("UPDATE otp_challenges SET link_expires_at = now() - interval '1 second' WHERE email = %s",
               ("late@example.com",))
    assert client.post("/v1/auth/email/verify-link", json={"token": late}).json()["code"] == "link_invalid"
    assert client.get("/v1/me", headers=bearer(auth2)).json()["email_verified"] is False


def test_resend_link_replaces_the_old_one_and_is_rate_limited(client, db):
    auth = signup(client).json()["auth"]
    first = link_token(db, "kiran@example.com")
    # The per-inbox limit on codes is not what this test is about.
    db.execute("DELETE FROM rate_limit_events WHERE bucket LIKE 'otp_request%%'")
    r = client.post("/v1/auth/email/resend", headers=bearer(auth))
    assert r.status_code == 202 and r.json() == {"status": "sent"}
    second = link_token(db, "kiran@example.com")
    assert second != first
    assert client.post("/v1/auth/email/verify-link", json={"token": first}).json()["code"] == "link_invalid"
    db.execute("DELETE FROM rate_limit_events WHERE bucket LIKE 'otp_request%%'")
    codes = [client.post("/v1/auth/email/resend", headers=bearer(auth)).status_code for _ in range(3)]
    assert codes == [202, 202, 429]  # 3 per 15 minutes per account
    assert client.post("/v1/auth/email/resend").status_code == 401


def test_forgot_password_link_works_for_an_unverified_email_and_verifies_it(client, db):
    signup(client)
    assert client.post("/v1/auth/password/forgot", json={"email": "kiran@example.com"}).status_code == 202
    token = link_token(db, "kiran@example.com", "account.password_reset")
    r = client.post("/v1/auth/password/reset", json={"token": token, "password": "a brand new password 9"})
    assert r.status_code == 200, r.text
    row = db.execute("SELECT email_verified_at FROM users WHERE email = 'kiran@example.com'").fetchone()
    assert row[0] is not None


# --- the email-verified gate ----------------------------------------------------------------------

def test_unverified_tenant_cannot_book_or_visit_until_verified(client, db, pg):
    auth = signup(client).json()["auth"]
    h = bearer(auth)
    slot = slots(client, pg)[0]
    for path, body in (("/v1/visits", {"property_id": pg["id"], "slot_at": slot}),
                       ("/v1/bookings", booking_body(pg))):
        r = client.post(path, headers=h, json=body)
        assert r.status_code == 403 and r.json()["code"] == "email_not_verified", r.text
    client.post("/v1/auth/email/verify-link", json={"token": link_token(db, "kiran@example.com")})
    assert client.post("/v1/visits", headers=h, json={"property_id": pg["id"], "slot_at": slot}).status_code == 201
    assert client.post("/v1/bookings", headers=h, json=booking_body(pg)).status_code == 201


def test_unverified_owner_cannot_publish_until_verified(client, db, world, girls_pg):
    pid = girls_pg["property"]["id"]
    owner = world["owner"]
    client.post(f"/v1/properties/{pid}/publish", params={"listed": "false"}, headers=owner["h"])
    db.execute("UPDATE users SET email_verified_at = NULL WHERE id = %s", (owner["id"],))
    r = client.post(f"/v1/properties/{pid}/publish", headers=owner["h"])
    assert r.status_code == 403 and r.json()["code"] == "email_not_verified"
    hide = client.post(f"/v1/properties/{pid}/publish", params={"listed": "false"}, headers=owner["h"])
    assert hide.status_code == 200  # hiding never needs it
    db.execute("UPDATE users SET email_verified_at = now() WHERE id = %s", (owner["id"],))
    r = client.post(f"/v1/properties/{pid}/publish", headers=owner["h"])
    assert r.status_code == 200 and "owner_email" not in r.json()["missing"], r.text  # on to the photo rule


# --- guest requests -------------------------------------------------------------------------------

GUEST = {"name": "Meena K", "email": "meena@example.com", "phone": "+919000946005", "accept_terms": True}


def test_guest_visit_is_held_until_the_emailed_link_confirms_it(client, db, pg):
    slot = slots(client, pg)[0]
    r = client.post("/v1/guest/visits", json={"property_id": pg["id"], "slot_at": slot, "guest": GUEST})
    assert r.status_code == 202 and r.json()["status"] == "check_email", r.text
    assert db.execute("SELECT count(*) FROM visits").fetchone()[0] == 0  # nothing reaches the owner yet
    assert db.execute("SELECT count(*) FROM users WHERE email = 'meena@example.com'").fetchone()[0] == 0
    token = link_token(db, "meena@example.com", "guest.visit_confirm")
    stored = db.execute("SELECT token_hash FROM guest_requests").fetchone()[0]
    assert stored == hashlib.sha256(token.encode()).hexdigest() and token not in stored

    r = client.post("/v1/guest/confirm", json={"token": token})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["kind"] == "visit" and out["ref"].startswith("VS-") and out["has_password"] is False
    assert "access_token" not in r.text  # the link logs nobody in
    u = db.execute("""SELECT id, name, phone, phone_verified_at, email_verified_at FROM users
                      WHERE email = 'meena@example.com'""").fetchone()
    assert u[1] == "Meena K" and u[2] == GUEST["phone"] and u[3] is None and u[4] is not None
    assert db.execute("SELECT tenant_user_id FROM visits").fetchone()[0] == u[0]
    again = client.post("/v1/guest/confirm", json={"token": token})
    assert again.status_code == 401 and again.json()["code"] == "link_invalid"
    assert db.execute("SELECT count(*) FROM visits").fetchone()[0] == 1


def test_guest_booking_for_an_existing_email_answers_the_same_and_joins_that_account(client, db, pg):
    existing = make_user(db, "+919000946006", "Meena Kumari", email="meena@example.com", password=PASSWORD)
    r = client.post("/v1/guest/bookings", json=booking_body(pg) | {"guest": GUEST})
    assert r.status_code == 202 and r.json()["status"] == "check_email"
    token = link_token(db, "meena@example.com", "guest.booking_confirm")
    r = client.post("/v1/guest/confirm", json={"token": token})
    assert r.status_code == 200 and r.json()["ref"].startswith("BK-") and r.json()["has_password"] is True
    assert db.execute("SELECT tenant_user_id FROM bookings").fetchone()[0] == existing["id"]
    assert db.execute("SELECT count(*) FROM users WHERE email = 'meena@example.com'").fetchone()[0] == 1


def test_guest_link_expires_and_sends_no_sms(client, db, pg):
    slot = slots(client, pg)[0]
    client.post("/v1/guest/visits", json={"property_id": pg["id"], "slot_at": slot, "guest": GUEST})
    token = link_token(db, "meena@example.com", "guest.visit_confirm")
    db.execute("UPDATE guest_requests SET created_at = created_at - interval '25 hours', "
               "expires_at = expires_at - interval '25 hours'")
    r = client.post("/v1/guest/confirm", json={"token": token})
    assert r.status_code == 401 and r.json()["code"] == "link_invalid"
    assert db.execute("SELECT count(*) FROM visits").fetchone()[0] == 0
    channels = {r[0] for r in db.execute("SELECT channel FROM notifications_outbox")}
    assert channels <= {"email_ses"}
    assert db.execute("SELECT count(*) FROM otp_challenges").fetchone()[0] == 0


def test_guest_request_needs_terms_and_a_live_listing(client, db, pg):
    slot = slots(client, pg)[0]
    r = client.post("/v1/guest/visits", json={"property_id": pg["id"], "slot_at": slot,
                                              "guest": GUEST | {"accept_terms": False}})
    assert r.json()["code"] == "terms_not_accepted"
    r = client.post("/v1/guest/bookings", json=booking_body(pg, move_in_date=str(date.today() + timedelta(days=3)),
                                                            share_consent=False) | {"guest": GUEST})
    assert r.json()["code"] == "consent_to_share_required"
    db.execute("UPDATE properties SET listed = false WHERE id = %s", (pg["id"],))
    r = client.post("/v1/guest/bookings", json=booking_body(pg) | {"guest": GUEST})
    assert r.status_code == 404


def test_messages_go_by_email_first_unless_a_real_sms_provider_is_set(db, monkeypatch):
    """With the dev/QA "log" SMS adapter an SMS always 'succeeds', so email would never go: a verified email
    comes first then. With a real provider (msg91, gupshup) SMS stays first, email last."""
    from app import requests as rq

    monkeypatch.setattr(rq, "sms_available", lambda: rq.settings.sms_adapter in rq.REAL_SMS_ADAPTERS)
    user = make_user(db, "+919000700101", "Kiran", [("tenant", None)])  # a verified email (conftest)
    no_email = make_user(db, "+919000700102", "Ravi", [("tenant", None)], email=False)

    def first(uid, dedupe):
        with psycopg.connect(TEST_DSN, row_factory=dict_row, autocommit=True) as c:
            rq.send_to_user(c, uid, "booking.declined", {"property": "PG", "reason": "Full", "link": "x"},
                            dedupe=dedupe)
        return db.execute("""SELECT channel::text, fallback_channels::text[] FROM notifications_outbox
                             WHERE dedupe_key = %s ORDER BY id LIMIT 1""", (dedupe,)).fetchone()

    monkeypatch.setattr(settings, "sms_adapter", "log")
    assert first(user["id"], "t1") == ("email_ses", ["sms_dlt", "whatsapp"])
    assert first(no_email["id"], "t2")[0] == "sms_dlt"
    monkeypatch.setattr(settings, "sms_adapter", "msg91")
    assert first(user["id"], "t3") == ("sms_dlt", ["whatsapp", "email_ses"])


def test_guest_link_takes_over_an_unverified_sign_up_with_that_email(client, db, pg):
    """Pre-registration hijack: someone signs up with the victim's address (never verified, their own password).
    When the real inbox confirms a guest request, the request must not land in an account the signer-up can use."""
    attacker = signup(client, email="meena@example.com").json()["auth"]
    assert client.get("/v1/me", headers=bearer(attacker)).status_code == 200
    client.post("/v1/guest/bookings", json=booking_body(pg) | {"guest": GUEST})
    r = client.post("/v1/guest/confirm", json={"token": link_token(db, "meena@example.com", "guest.booking_confirm")})
    assert r.status_code == 200 and r.json()["has_password"] is False, r.text

    # The signer-up is out: their session ended and their password no longer works.
    assert client.get("/v1/me", headers=bearer(attacker)).status_code == 401
    login = client.post("/v1/auth/password/login",
                        json={"email": "meena@example.com", "password": PASSWORD, "client": "web"})
    assert login.status_code == 401 and login.json()["code"] == "login_failed"
    u = db.execute("""SELECT id, name, phone, phone_verified_at, email_verified_at, password_hash FROM users
                      WHERE email = 'meena@example.com'""").fetchone()
    assert u[1] == GUEST["name"] and u[2] == GUEST["phone"] and u[3] is None and u[4] is not None and u[5] is None
    assert db.execute("SELECT tenant_user_id FROM bookings").fetchone()[0] == u[0]
    detail = db.execute("SELECT detail FROM audit_log WHERE action = 'account.claimed_by_inbox' AND actor_id = %s",
                        (u[0],)).fetchone()[0]
    assert detail == {"via": "guest_link", "sessions_ended": 1}  # no personal data

    # The inbox gets a set-password link, and it works.
    token = link_token(db, "meena@example.com", "account.password_reset")
    assert client.post("/v1/auth/password/reset", json={"token": token, "password": "a brand new password 9"}
                       ).status_code == 200
    assert client.post("/v1/auth/password/login", json={"email": "meena@example.com",
                                                        "password": "a brand new password 9",
                                                        "client": "web"}).status_code == 200


def test_login_cool_down_notice_goes_only_to_a_verified_email(client, db):
    signup(client)  # unverified
    db.execute("DELETE FROM rate_limit_events")
    for _ in range(5):
        client.post("/v1/auth/password/login",
                    json={"email": "kiran@example.com", "password": "not my password", "client": "web"})
    assert outbox(db, "kiran@example.com", "account.login_cooldown") is None
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'auth.password_cooldown'").fetchone()[0] == 1
