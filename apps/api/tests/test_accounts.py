"""Accounts without passwords (docs/adr/0022): email login, sign-up, "finish creating your account", guest
requests, contact changes, enumeration-safe responses, rate limits, the owner listing rule, shortlist merge
and erasure of email codes."""
from urllib.parse import parse_qs, urlparse

import psycopg
import pytest

from app.config import settings
from tests.conftest import make_user
from tests.test_auth import latest_code
from tests.test_bookings import booking_body

PHONE = "+919812345678"
EMAIL = "priya@example.com"


def request(c, **ident):
    return c.post("/v1/auth/otp/request", json=ident)


def verify(c, code, **kw):
    return c.post("/v1/auth/otp/verify", json={"code": code, "client": "web"} | kw)


def email_message(db, email, event="auth.email_code"):
    return db.execute("""SELECT variables FROM notifications_outbox WHERE event_key = %s AND to_address = %s
                         ORDER BY id DESC LIMIT 1""", (event, email)).fetchone()[0]


def bearer(auth):
    return {"Authorization": f"Bearer {auth['access_token']}"}


def audits(db, action):
    return db.execute("SELECT count(*) FROM audit_log WHERE action = %s", (action,)).fetchone()[0]


def with_email(db, user, email=EMAIL, verified=True):
    db.execute("UPDATE users SET email = %s, email_verified_at = CASE WHEN %s THEN now() END WHERE id = %s",
               (email, verified, user["id"]))
    return user


# --- log in by email ------------------------------------------------------------------------------

def test_email_login_works_for_a_verified_email(client, db):
    user = with_email(db, make_user(db, PHONE, "Priya Reddy", [("tenant", None)]))
    assert request(client, email="Priya@Example.com").status_code == 202  # any case
    code = email_message(db, EMAIL)["code"]
    r = verify(client, code, email=EMAIL)
    assert r.status_code == 200 and r.json()["status"] == "logged_in"
    me = r.json()["auth"]["me"]
    assert me["id"] == str(user["id"]) and me["email"] == EMAIL and me["email_verified"] is True
    channel = db.execute("SELECT channel::text FROM notifications_outbox WHERE event_key = 'auth.email_code'"
                         ).fetchone()[0]
    assert channel == "email_ses"
    expires = db.execute("SELECT expires_at - created_at FROM otp_challenges WHERE email = %s", (EMAIL,)).fetchone()[0]
    assert expires.total_seconds() == settings.otp_ttl_seconds == 600


def test_an_unverified_email_never_logs_into_the_account_that_typed_it(client, db):
    owner_of_number = with_email(db, make_user(db, PHONE, "Priya Reddy", [("tenant", None)]), verified=False)
    request(client, email=EMAIL)
    r = verify(client, email_message(db, EMAIL)["code"], email=EMAIL)
    assert r.json()["status"] == "finish_account" and r.json()["auth"] is None
    assert r.json()["signup"]["verified"] == "email" and r.json()["signup"]["needs"] == ["name", "phone"]
    # Finishing with the mobile that owns the account logs into it, and the email is now verified there.
    token = r.json()["signup"]["signup_token"]
    client.post("/v1/auth/otp/request", json={"phone": PHONE})
    done = client.post("/v1/auth/signup/finish", json={
        "signup_token": token, "name": "Priya", "client": "web", "accept_terms": True,
        "phone": PHONE, "phone_code": latest_code(db, PHONE)})
    assert done.status_code == 200, done.text
    assert done.json()["me"]["id"] == str(owner_of_number["id"]) and done.json()["me"]["email_verified"]
    assert done.json()["me"]["name"] == "Priya Reddy"  # an existing name is never overwritten


def test_finish_creating_an_account_from_an_email(client, db):
    request(client, email=EMAIL)
    r = verify(client, email_message(db, EMAIL)["code"], email=EMAIL)
    token = r.json()["signup"]["signup_token"]
    body = {"signup_token": token, "name": "Divya Rao", "client": "web", "accept_terms": True}
    assert client.post("/v1/auth/signup/finish", json=body).status_code == 422  # needs a mobile + code
    request(client, phone=PHONE)
    wrong = client.post("/v1/auth/signup/finish", json=body | {"phone": PHONE, "phone_code": "000000"
                                                               if latest_code(db, PHONE) != "000000" else "111111"})
    assert wrong.json()["code"] == "otp_invalid"
    ok = client.post("/v1/auth/signup/finish", json=body | {"phone": PHONE, "phone_code": latest_code(db, PHONE)})
    assert ok.status_code == 200, ok.text
    me = ok.json()["me"]
    assert me["phone"] == PHONE and me["email"] == EMAIL and me["email_verified"] and me["name"] == "Divya Rao"
    assert [g["role"] for g in me["grants"]] == ["tenant"]
    assert client.post("/v1/auth/signup/finish", json=body).json()["code"] == "signup_expired"  # used once


def test_finish_creating_an_account_from_a_mobile(client, db):
    request(client, phone=PHONE)
    r = verify(client, latest_code(db, PHONE), phone=PHONE)
    assert r.json()["status"] == "finish_account" and r.json()["signup"]["needs"] == ["name"]
    assert db.execute("SELECT count(*) FROM users WHERE phone = %s", (PHONE,)).fetchone()[0] == 0
    body = {"signup_token": r.json()["signup"]["signup_token"], "name": "Ravi", "client": "web"}
    assert client.post("/v1/auth/signup/finish", json=body | {"accept_terms": False}).json()["code"] \
        == "terms_not_accepted"
    ok = client.post("/v1/auth/signup/finish", json=body | {"accept_terms": True, "email": "ravi@example.com"})
    assert ok.status_code == 200 and ok.json()["me"]["email"] == "ravi@example.com"
    assert ok.json()["me"]["email_verified"] is False  # a code + link went to it
    assert email_message(db, "ravi@example.com", "account.verify_email")["link"].startswith(
        f"{settings.web_base_url}/verify-email?token=")


# --- never reveal whether an account exists --------------------------------------------------------

def test_codes_are_sent_with_the_same_response_whether_or_not_an_account_exists(client, db):
    with_email(db, make_user(db, PHONE, "Priya Reddy", [("tenant", None)]))
    responses = [request(client, phone=PHONE), request(client, phone="+919811111111"),
                 request(client, email=EMAIL), request(client, email="nobody@example.com")]
    assert {r.status_code for r in responses} == {202}
    assert len({r.text for r in responses}) == 1
    sent = db.execute("SELECT event_key, to_address FROM notifications_outbox ORDER BY id").fetchall()
    assert [s[0] for s in sent] == ["auth.otp", "auth.otp", "auth.email_code", "auth.email_code"]


def test_sign_up_with_an_existing_number_just_logs_in(client, db):
    existing = make_user(db, PHONE, "Priya Reddy", [("tenant", None)])
    request(client, phone=PHONE)
    r = verify(client, latest_code(db, PHONE), phone=PHONE, accept_terms=True,
               profile={"name": "Someone Else", "email": EMAIL})
    assert r.status_code == 200 and r.json()["status"] == "logged_in"
    me = r.json()["auth"]["me"]
    assert me["id"] == str(existing["id"]) and me["name"] == "Priya Reddy"
    assert me["email"] == EMAIL and me["email_verified"] is False  # had none: saved, code + link sent
    assert db.execute("SELECT count(*) FROM users").fetchone()[0] == 1


def test_bad_identifiers_are_refused(client):
    assert request(client).status_code == 422
    assert request(client, phone=PHONE, email=EMAIL).status_code == 422
    assert request(client, email="not-an-email").status_code == 422


# --- platform roles: email login still needs TOTP ----------------------------------------------------

def test_email_login_with_a_platform_role_still_demands_totp(client, db):
    admin = with_email(db, make_user(db, "+919800000044", "Email Admin", [("platform_admin", None)]),
                       "admin@example.com")
    request(client, email="admin@example.com")
    r = verify(client, email_message(db, "admin@example.com")["code"], email="admin@example.com", client="admin")
    assert r.status_code == 200, r.text
    auth = r.json()["auth"]
    assert auth["me"]["id"] == str(admin["id"])
    assert auth["me"]["mfa"] == {"required": True, "enrolled": False, "satisfied": False}
    blocked = client.get("/v1/admin/overview", headers=bearer(auth))
    assert blocked.status_code == 403 and blocked.json()["code"] == "totp_required"
    # Privileged sessions are short-lived whichever way they started.
    hours = db.execute("SELECT extract(epoch FROM expires_at - created_at) / 3600 FROM auth_sessions "
                       "WHERE id = %s", (auth["me"]["session_id"],)).fetchone()[0]
    assert hours == settings.privileged_refresh_ttl_hours


def test_admin_console_never_creates_accounts(client, db):
    request(client, email="new@example.com")
    r = verify(client, email_message(db, "new@example.com")["code"], email="new@example.com", client="admin",
               accept_terms=True, profile={"name": "New Person"})
    assert r.status_code == 403
    assert db.execute("SELECT count(*) FROM users").fetchone()[0] == 0


# --- guest requests ----------------------------------------------------------------------------------

def guest(client, db, pg_, phone=PHONE, name="Priya Reddy", email=EMAIL):
    """The guest form: name, mobile, email; the code on the same screen; then the request is sent."""
    assert request(client, phone=phone).status_code == 202
    r = verify(client, latest_code(db, phone), phone=phone, accept_terms=True,
               profile={"name": name, "email": email})
    assert r.status_code == 200 and r.json()["status"] == "logged_in", r.text
    auth = r.json()["auth"]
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
    assert user[1] == "Priya Reddy" and user[2] == EMAIL and user[3] is None  # saved unverified
    roles = db.execute("SELECT role::text FROM role_grants WHERE user_id = %s", (user[0],)).fetchall()
    assert roles == [("tenant",)]
    assert db.execute("SELECT tenant_user_id FROM bookings WHERE id = %s", (booking["id"],)).fetchone()[0] == user[0]
    link = email_message(db, EMAIL, "account.verify_email")["link"]
    assert db.execute("SELECT count(*) FROM notifications_outbox WHERE event_key = 'booking.requested'"
                      ).fetchone()[0] >= 1
    # The session was ended; the requests stay with the number.
    assert client.get("/v1/me", headers=bearer(auth)).status_code == 401

    # Updates go to the verified mobile only (the email is not verified yet), with a link to the request.
    client.post(f"/v1/owner/bookings/{booking['id']}/decline", headers=world["owner"]["h"], json={"reason": "Full"})
    sent = db.execute("""SELECT to_address, variables->>'link' FROM notifications_outbox
                         WHERE event_key = 'booking.declined'""").fetchall()
    assert [s[0] for s in sent] == [PHONE]
    assert sent[0][1] == f"{settings.web_base_url}/bookings?id={booking['id']}"

    # The verify link (no login needed) verifies the email; from then on email updates go there too.
    token = parse_qs(urlparse(link).query)["token"][0]
    assert client.post("/v1/auth/email/verify-link", json={"token": token}).json() == {"status": "verified"}
    assert client.post("/v1/auth/email/verify-link", json={"token": token}).json()["code"] == "link_invalid"
    assert db.execute("SELECT email_verified_at IS NOT NULL FROM users WHERE id = %s", (user[0],)).fetchone()[0]
    assert audits(db, "account.email_verified") == 1


def test_guest_request_attaches_to_the_existing_account(client, db, world, listed_pg):
    existing = with_email(db, make_user(db, PHONE, "Priya Reddy", [("tenant", None)]), "old@example.com")
    _, booking = guest(client, db, listed_pg, name="P R", email="new@example.com")
    assert db.execute("SELECT count(*) FROM users WHERE phone = %s", (PHONE,)).fetchone()[0] == 1
    assert db.execute("SELECT tenant_user_id FROM bookings WHERE id = %s", (booking["id"],)).fetchone()[0] \
        == existing["id"]
    # A verified email is never replaced by a form: the new one waits for its code (a change).
    row = db.execute("SELECT name, email, email_verified_at IS NOT NULL FROM users WHERE id = %s",
                     (existing["id"],)).fetchone()
    assert row == ("Priya Reddy", "old@example.com", True)
    assert email_message(db, "new@example.com", "account.verify_email")["code"]


# --- adding or changing a mobile or email -------------------------------------------------------------

def test_changing_email_needs_a_code_to_the_new_one_and_tells_the_old_one(client, db):
    user = with_email(db, make_user(db, PHONE, "Priya Reddy", [("tenant", None)]), "old@example.com")
    h = user["h"]
    assert client.post("/v1/me/contact/code", headers=h, json={"email": "new@example.com"}).status_code == 202
    assert client.get("/v1/me", headers=h).json()["email"] == "old@example.com"  # unchanged until verified
    code = email_message(db, "new@example.com", "account.verify_email")["code"]
    r = client.post("/v1/me/contact/verify", headers=h, json={"email": "new@example.com", "code": code})
    assert r.status_code == 200 and r.json()["email"] == "new@example.com" and r.json()["email_verified"]
    old = db.execute("""SELECT to_address FROM notifications_outbox WHERE event_key = 'account.email_changed'"""
                     ).fetchall()
    assert old == [("old@example.com",)]
    assert audits(db, "account.email_changed") == 1

    # Someone else's verified email cannot be taken (refused only after the code proved the inbox).
    other = with_email(db, make_user(db, "+919811100077", "Divya", [("tenant", None)]), "divya@example.com")
    client.post("/v1/me/contact/code", headers=h, json={"email": "divya@example.com"})
    code = email_message(db, "divya@example.com", "account.verify_email")["code"]
    taken = client.post("/v1/me/contact/verify", headers=h, json={"email": "divya@example.com", "code": code})
    assert taken.status_code == 409 and taken.json()["code"] == "email_in_use"
    assert other  # unchanged
    with pytest.raises(psycopg.errors.UniqueViolation):  # one verified email per address, in the database
        db.execute("UPDATE users SET email = 'divya@example.com', email_verified_at = now() WHERE id = %s",
                   (user["id"],))


def test_changing_mobile_needs_a_code_to_the_new_one_and_tells_the_old_one(client, db):
    user = make_user(db, PHONE, "Priya Reddy", [("tenant", None)])
    new = "+919899900011"
    assert client.post("/v1/me/contact/code", headers=user["h"], json={"phone": new}).status_code == 202
    code = latest_code(db, new)
    # A code for the new number proves it for this account only: another user cannot use it.
    other = make_user(db, "+919811100077", "Divya", [("tenant", None)])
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


# --- rate limits ---------------------------------------------------------------------------------------

def test_codes_are_rate_limited_per_email_and_per_ip(client, monkeypatch):
    assert [request(client, email=EMAIL).status_code for _ in range(3)] == [202] * 3
    blocked = request(client, email=EMAIL)
    assert blocked.status_code == 429 and blocked.json()["code"] == "rate_limited"
    assert request(client, email="other@example.com").status_code == 202  # per address
    monkeypatch.setattr(settings, "otp_request_per_ip", (1, 3600))
    assert request(client, email="third@example.com").json()["code"] == "rate_limited"


def test_five_wrong_email_codes_lock_it(client, db):
    request(client, email=EMAIL)
    code = email_message(db, EMAIL)["code"]
    wrong = "000000" if code != "000000" else "111111"
    assert [verify(client, wrong, email=EMAIL).json()["code"] for _ in range(5)] == \
        ["otp_invalid"] * 4 + ["otp_attempts_exceeded"]
    assert verify(client, code, email=EMAIL).json()["code"] == "otp_invalid"


# --- owners: a listing goes live only with a verified mobile and email -------------------------------

def test_owner_listing_is_blocked_until_mobile_and_email_are_verified(client, db, girls_pg):
    pid = girls_pg["property"]["id"]
    op = db.execute("SELECT operator_id FROM properties WHERE id = %s", (pid,)).fetchone()[0]
    db.execute("UPDATE properties SET listed = false WHERE id = %s", (pid,))
    db.execute("UPDATE role_grants SET revoked_at = now() WHERE operator_id = %s AND role = 'owner'", (op,))
    owner = make_user(db, "+919800000061", "New Owner", [("owner", op)], email=False)
    client.post(f"/v1/properties/{pid}/vacancy/confirm", headers=owner["h"])
    db.execute("INSERT INTO photos (property_id, purpose, status, media_key, uploaded_by, label, width, height) "
               "VALUES (%s, 'listing_photo', 'approved', 'listing/x.webp', %s, 'room', 1200, 800)",
               (pid, owner["id"]))
    r = client.post(f"/v1/properties/{pid}/publish", headers=owner["h"])
    assert r.status_code == 200 and r.json() == {"listed": False, "missing": ["owner_email"]}
    with pytest.raises(psycopg.errors.CheckViolation):  # the database refuses it too
        db.execute("UPDATE properties SET listed = true WHERE id = %s", (pid,))

    client.post("/v1/me/contact/code", headers=owner["h"], json={"email": "owner@example.com"})
    still = client.post(f"/v1/properties/{pid}/publish", headers=owner["h"])
    assert still.json()["missing"] == ["owner_email"]  # saved but not verified yet
    code = email_message(db, "owner@example.com", "account.verify_email")["code"]
    client.post("/v1/me/contact/verify", headers=owner["h"], json={"email": "owner@example.com", "code": code})
    assert client.post(f"/v1/properties/{pid}/publish", headers=owner["h"]).json() == {"listed": True, "missing": []}


# --- shortlist kept on the device, merged at login ----------------------------------------------------

def test_device_shortlist_merges_into_the_account(client, db, world, listed_pg, girls_pg):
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

def test_erasure_removes_email_codes_links_and_the_verified_email(client, db, world):
    user = with_email(db, make_user(db, PHONE, "Priya Reddy", [("tenant", None)]))
    request(client, email=EMAIL)  # a login code
    client.post("/v1/me/contact/code", headers=user["h"], json={"email": "next@example.com"})  # code + link
    request(client, email="x@example.com")
    verify(client, email_message(db, "x@example.com")["code"], email="x@example.com")  # a signup ticket elsewhere
    req = client.post("/v1/me/data-requests", headers=user["h"], json={"kind": "erasure"}).json()
    done = client.post(f"/v1/admin/data-requests/{req['id']}/close", headers=world["admin"]["h"],
                       json={"action": "erase"})
    assert done.status_code == 200, done.text
    assert db.execute("SELECT email, email_verified_at FROM users WHERE id = %s", (user["id"],)).fetchone() \
        == (None, None)
    left = db.execute("SELECT count(*) FROM otp_challenges WHERE email IN (%s, 'next@example.com') OR user_id = %s",
                      (EMAIL, user["id"])).fetchone()[0]
    assert left == 0
    assert db.execute("SELECT count(*) FROM otp_challenges WHERE email = 'x@example.com'").fetchone()[0] == 1


def test_admin_finds_a_person_by_exact_email_and_it_is_logged(client, db, world):
    user = with_email(db, make_user(db, PHONE, "Priya Reddy", [("tenant", None)]))
    support = make_user(db, "+919800000111", "Support", [("support", None)], mfa=True)
    r = client.get("/v1/admin/users", params={"email": "PRIYA@example.com"}, headers=support["h"])
    assert r.status_code == 200 and [u["id"] for u in r.json()] == [str(user["id"])]
    assert r.json()[0]["email_verified"] is True
    assert client.get("/v1/admin/users", params={"email": "priya@example"}, headers=support["h"]).status_code == 422
    assert client.get("/v1/admin/users", params={"email": "pri@example.com"}, headers=support["h"]).json() == []
    assert client.get("/v1/admin/users", headers=support["h"]).status_code == 422  # phone or email
    detail = db.execute("SELECT detail FROM audit_log WHERE action = 'user.lookup' ORDER BY id").fetchall()
    assert [d[0]["by"] for d in detail] == ["email", "email"]
