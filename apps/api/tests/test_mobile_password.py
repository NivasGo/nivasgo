"""Password login on mobile (docs/adr/0022, amended 2026-12-05): mobile + password logs in with no SMS; codes
only for the first check of a number, a reset and a fallback; the set-a-password prompt; the new-device notice
by email/push; the admin SMS counter."""
from urllib.parse import parse_qs, urlparse

import pytest

from app.config import settings
from app.devices import describe_device
from tests.conftest import make_user
from tests.test_accounts import PASSWORD, audits, bearer, request, stale, verify
from tests.test_auth import latest_code

# The SMS ways in are tested with mobile login on (MOBILE_LOGIN_ENABLED, docs/adr/0036 §2); off is tested in
# tests/test_email_signup.py.
pytestmark = pytest.mark.usefixtures("mobile_login_on")

PHONE = "+919000945678"


def phone_login(c, phone=PHONE, password=PASSWORD, client="web", device=None):
    headers = {"X-Device-Id": device} if device else {}
    return c.post("/v1/auth/password/login", json={"phone": phone, "password": password, "client": client},
                  headers=headers)


def sms_count(db, phone=None):
    if phone:
        return db.execute("SELECT count(*) FROM notifications_outbox WHERE channel = 'sms_dlt' AND to_address = %s",
                          (phone,)).fetchone()[0]
    return db.execute("SELECT count(*) FROM notifications_outbox WHERE channel = 'sms_dlt'").fetchone()[0]


def sign_up(client, db, phone=PHONE, password=PASSWORD, **profile):
    request(client, phone=phone)
    r = verify(client, latest_code(db, phone), phone=phone, accept_terms=True,
               profile={"name": "Priya Reddy"} | ({"password": password} if password else {}) | profile)
    assert r.status_code == 200, r.text
    return r.json()["auth"]


def test_sign_up_with_one_code_then_mobile_and_password_log_in_without_any_sms(client, db):
    auth = sign_up(client, db)  # a tenant: mobile + password, no email
    assert auth["me"]["has_password"] and auth["me"]["password_prompt"] is False
    assert sms_count(db, PHONE) == 1  # the one code that proved the number
    r = phone_login(client)
    assert r.status_code == 200 and r.json()["me"]["phone"] == PHONE
    r = phone_login(client, client="mobile", device="d" * 20)
    assert r.status_code == 200
    assert sms_count(db, PHONE) == 1  # logging in with the password sent no SMS (nor did the new device)


def test_wrong_number_or_password_is_the_same_401_and_five_failures_cool_down(client, db):
    sign_up(client, db)
    unknown = phone_login(client, phone="+919000200999")
    wrong = phone_login(client, password="not the password 1")
    assert unknown.status_code == wrong.status_code == 401
    assert unknown.json()["code"] == wrong.json()["code"] == "login_failed"
    for _ in range(4):
        assert phone_login(client, password="not the password 1").status_code == 401
    # Five failures: the right password is refused for 15 minutes, with the same answer.
    cooled = phone_login(client)
    assert cooled.status_code == 401 and cooled.json()["code"] == "login_failed"
    assert audits(db, "auth.password_cooldown") == 1


def test_password_attempts_are_limited_per_number(client, db, monkeypatch):
    from app.config import settings

    sign_up(client, db)
    monkeypatch.setattr(settings, "password_login_per_identifier", (3, 3600))
    for _ in range(3):
        phone_login(client, password="x" * 9)
    assert phone_login(client).status_code == 429


def test_no_password_yet_means_a_code_is_the_way_in(client, db):
    sign_up(client, db, password=None)  # a tenant who skipped the password
    assert phone_login(client).json()["code"] == "login_failed"


def test_forgot_password_by_mobile_sends_a_reset_code_and_logs_in(client, db):
    auth = sign_up(client, db)
    other = bearer(auth)
    before = sms_count(db, PHONE)
    assert client.post("/v1/auth/password/forgot", json={"phone": PHONE}).json() == {"status": "sent"}
    assert sms_count(db, PHONE) == before + 1
    # The same answer, and no SMS, for a number with no account.
    assert client.post("/v1/auth/password/forgot", json={"phone": "+919000200999"}).json() == {"status": "sent"}
    assert sms_count(db, "+919000200999") == 0
    code = latest_code(db, PHONE)
    # A login code is not a reset code, and a reset code is not a login code.
    bad = client.post("/v1/auth/password/reset-code",
                      json={"phone": PHONE, "code": "000000", "password": "new garden path 77", "client": "web"})
    assert bad.status_code == 401 and bad.json()["code"] == "otp_invalid"
    assert verify(client, code, phone=PHONE).status_code == 401
    r = client.post("/v1/auth/password/reset-code",
                    json={"phone": PHONE, "code": code, "password": "new garden path 77", "client": "web"})
    assert r.status_code == 200 and r.json()["me"]["has_password"]
    assert client.get("/v1/me", headers=other).status_code == 401  # every other session ended
    assert phone_login(client, password="new garden path 77").status_code == 200
    assert phone_login(client).status_code == 401
    # The code is used up.
    again = client.post("/v1/auth/password/reset-code",
                        json={"phone": PHONE, "code": code, "password": "another one 12345", "client": "web"})
    assert again.status_code == 401


def test_reset_code_checks_the_password_rules_before_spending_the_code(client, db):
    sign_up(client, db)
    client.post("/v1/auth/password/forgot", json={"phone": PHONE})
    code = latest_code(db, PHONE)
    weak = client.post("/v1/auth/password/reset-code",
                       json={"phone": PHONE, "code": code, "password": "password1", "client": "web"})
    assert weak.json()["code"] == "password_common"
    ok = client.post("/v1/auth/password/reset-code",
                     json={"phone": PHONE, "code": code, "password": "new garden path 77", "client": "web"})
    assert ok.status_code == 200


def test_the_set_a_password_prompt_after_a_code_login_and_not_now_for_7_days(client, db):
    user = make_user(db, PHONE, "Priya Reddy", [("tenant", None)])
    me = client.get("/v1/me", headers=user["h"]).json()
    assert me["has_password"] is False and me["password_prompt"] is True
    r = client.post("/v1/me/password-prompt/dismiss", headers=user["h"])
    assert r.status_code == 200 and r.json()["password_prompt"] is False
    db.execute("UPDATE users SET password_prompt_dismissed_at = now() - interval '6 days' WHERE id = %s",
               (user["id"],))
    assert client.get("/v1/me", headers=user["h"]).json()["password_prompt"] is False
    db.execute("UPDATE users SET password_prompt_dismissed_at = now() - interval '8 days' WHERE id = %s",
               (user["id"],))
    assert client.get("/v1/me", headers=user["h"]).json()["password_prompt"] is True
    # Right after a code login the session counts as confirmed, so setting one needs nothing more.
    r = client.post("/v1/me/password", headers=user["h"], json={"password": PASSWORD})
    assert r.status_code == 200 and r.json()["password_prompt"] is False
    assert phone_login(client).status_code == 200


def test_sign_up_with_a_password_sends_no_password_notice(client, db):
    sign_up(client, db)
    assert db.execute("SELECT count(*) FROM notifications_outbox WHERE event_key IN "
                      "('account.password_set', 'account.password_changed')").fetchone()[0] == 0


def new_device_channels(db, user_id) -> list[str]:
    return [r[0] for r in db.execute(
        """SELECT channel::text FROM notifications_outbox WHERE event_key = 'account.new_device'
           AND recipient_user_id = %s ORDER BY id""", (user_id,)).fetchall()]


def test_new_device_notice_goes_by_email_not_sms_when_there_is_one(client, db, world):
    owner = world["owner"]  # has a verified email
    client.post("/v1/me/password", headers=owner["h"], json={"password": PASSWORD})
    phone_login(client, phone=owner["phone"], device="a" * 20)
    before = sms_count(db, owner["phone"])
    assert phone_login(client, phone=owner["phone"], device="b" * 20).status_code == 200
    assert new_device_channels(db, owner["id"]) == ["email_ses"]
    assert sms_count(db, owner["phone"]) == before


CHROME_WINDOWS = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
                  "Chrome/131.0.0.0 Safari/537.36")


def test_new_device_email_names_the_device_and_time_and_its_reset_ends_every_session(client, db, world):
    """The email: browser/system (the BFF forwards the browser's User-Agent) and the time; no IP address, no city.
    Its button opens "Forgot password"; the reset that follows logs out every session, the new device's too."""
    owner = world["owner"]
    client.post("/v1/me/password", headers=owner["h"], json={"password": PASSWORD})
    first = phone_login(client, phone=owner["phone"], device="a" * 20)
    r = client.post("/v1/auth/password/login", json={"phone": owner["phone"], "password": PASSWORD, "client": "web"},
                    headers={"X-Device-Id": "b" * 20, "X-Client-User-Agent": CHROME_WINDOWS})
    assert r.status_code == 200
    row = db.execute("""SELECT to_address, variables FROM notifications_outbox WHERE event_key = 'account.new_device'
                        AND channel = 'email_ses' AND recipient_user_id = %s""", (owner["id"],)).fetchone()
    email, v = row
    assert set(v) == {"device", "when", "link"}  # no IP, no city
    assert v["device"] == "Chrome on Windows" and v["when"].endswith(("AM", "PM"))
    assert v["link"] == f"{settings.web_base_url}/forgot-password"
    assert "testclient" not in str(v) and "127.0.0.1" not in str(v)

    sessions = [owner["h"], bearer(first.json()), bearer(r.json())]
    assert all(client.get("/v1/me", headers=h).status_code == 200 for h in sessions)
    assert client.post("/v1/auth/password/forgot", json={"email": email}).status_code == 202
    link = db.execute("""SELECT variables->>'link' FROM notifications_outbox WHERE event_key = 'account.password_reset'
                         AND to_address = %s ORDER BY id DESC LIMIT 1""", (email,)).fetchone()[0]
    token = parse_qs(urlparse(link).query)["token"][0]
    assert client.post("/v1/auth/password/reset", json={"token": token, "password": "a brand new phrase"}
                       ).status_code == 200
    assert [client.get("/v1/me", headers=h).status_code for h in sessions] == [401, 401, 401]
    assert db.execute("SELECT count(*) FROM auth_sessions WHERE user_id = %s AND revoked_at IS NULL",
                      (owner["id"],)).fetchone()[0] == 0


def test_describe_device_in_each_language():
    edge_android = ("Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) "
                    "Chrome/131.0.0.0 Mobile Safari/537.36 EdgA/131.0.0.0")
    safari_iphone = ("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) "
                     "Version/18.1 Mobile/15E148 Safari/604.1")
    assert describe_device("web", CHROME_WINDOWS, "en") == "Chrome on Windows"
    assert describe_device("web", edge_android, "en") == "Edge on Android"
    assert describe_device("admin", safari_iphone, "en") == "Safari on iPhone"
    assert describe_device("mobile", "okhttp/4.12.0", "en") == "NivasGo app on Android"
    assert describe_device("mobile", "NivasGo/12 CFNetwork/1568.200.51 Darwin/24.1.0", "te") == "iPhoneలో NivasGo యాప్"
    assert describe_device("web", None, "en") == "Web browser"
    assert describe_device("web", CHROME_WINDOWS, "hi") == "Windows पर Chrome"


def test_new_device_notice_by_push_when_the_app_is_installed(client, db, world):
    warden = world["warden"]  # no email
    client.post("/v1/me/password", headers=warden["h"], json={"password": PASSWORD})
    client.post("/v1/me/push-tokens", headers=warden["h"],
                json={"token": "fcmtoken_abcdefghijklmnop:APA91bExampleExampleExample", "platform": "android"})
    phone_login(client, phone=warden["phone"], device="a" * 20)
    phone_login(client, phone=warden["phone"], device="b" * 20)
    assert new_device_channels(db, warden["id"]) == ["push_expo"]


def test_new_device_notice_falls_back_to_sms_without_email_or_app(client, db, world):
    warden = world["warden"]
    client.post("/v1/me/password", headers=warden["h"], json={"password": PASSWORD})
    phone_login(client, phone=warden["phone"], device="a" * 20)
    phone_login(client, phone=warden["phone"], device="b" * 20)
    assert new_device_channels(db, warden["id"]) == ["sms_dlt"]


def test_admin_sms_counter_per_day_and_template_at_25_paise(client, db):
    admin = make_user(db, "+919000200001", "Admin", [("platform_admin", None)], mfa=True)
    tenant = make_user(db, PHONE, "Priya", [("tenant", None)])
    db.execute("""INSERT INTO notifications_outbox (event_key, channel, language, template_id, to_address, priority,
                      status, sent_at)
                  SELECT e, 'sms_dlt', 'en', t.id, '+919000945678', 'urgent', s, now()
                  FROM (VALUES ('auth.otp', 'sent'), ('auth.otp', 'sent'), ('auth.otp', 'sent'),
                               ('booking.requested', 'sent'), ('auth.otp', 'failed')) v(e, s)
                  JOIN notification_templates t ON t.event_key = v.e AND t.channel = 'sms_dlt' AND t.language = 'en'""")
    r = client.get("/v1/admin/sms-usage", headers=admin["h"])
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["cost_per_sms_paise"] == 25 and body["count"] == 4 and body["cost_paise"] == 100
    today = body["days"][0]
    assert [(t["event_key"], t["count"], t["cost_paise"]) for t in today["by_template"]] == [
        ("auth.otp", 3, 75), ("booking.requested", 1, 25)]
    assert "+91" not in r.text  # counts only, never numbers
    assert client.get("/v1/admin/sms-usage", headers=tenant["h"]).status_code == 403


def test_platform_roles_still_need_totp_after_a_mobile_password(client, db, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "totp_required", True)
    admin = make_user(db, PHONE, "Admin", [("platform_admin", None)], password=PASSWORD,
                      email="admin@example.com")
    # The admin console never signs in by mobile, flag or not (docs/adr/0036 section 3): email + password.
    assert phone_login(client, client="admin").json()["code"] == "mobile_login_off"
    r = client.post("/v1/auth/password/login",
                    json={"email": "admin@example.com", "password": PASSWORD, "client": "admin"})
    assert r.status_code == 200
    assert r.json()["me"]["mfa"]["required"] is True and r.json()["me"]["mfa"]["satisfied"] is False
    assert client.get("/v1/admin/sms-usage", headers=bearer(r.json())).status_code == 403
    assert admin


def test_stale_session_cannot_set_a_password_without_confirming(client, db):
    user = stale(db, make_user(db, PHONE, "Priya", [("tenant", None)]))
    r = client.post("/v1/me/password", headers=user["h"], json={"password": PASSWORD})
    assert r.status_code == 403 and r.json()["code"] == "reauth_required"
