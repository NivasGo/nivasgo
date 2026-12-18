"""Cloudflare Turnstile on sign-up, password login and guest requests (TURNSTILE_AUTH, app/integrations/turnstile.py:
check_auth): the web site and admin console must send a passing token; the phone app is exempt; production refuses
TURNSTILE_AUTH=false."""
import pytest

from app.config import Settings, check_production_settings, settings
from app.integrations import turnstile
from tests.conftest import make_user
from tests.test_email_signup import GUEST, PASSWORD, pg, signup, slots  # noqa: F401  (pg is a fixture)


@pytest.fixture(autouse=True)
def cloudflare(monkeypatch):
    """TURNSTILE_AUTH on, siteverify stubbed: token "ok" passes, anything else fails."""
    monkeypatch.setattr(settings, "turnstile_auth", True)
    calls = []

    def fake_post(data):
        calls.append(data["response"])
        return {"success": data["response"] == "ok"}

    monkeypatch.setattr(turnstile, "_post", fake_post)
    return calls


def login(c, client="web", **over):
    return c.post("/v1/auth/password/login", json={"email": "anu@example.com", "password": PASSWORD,
                                                   "client": client} | over)


def test_sign_up_from_the_web_needs_a_passing_token(client, db, cloudflare):
    r = signup(client)
    assert r.status_code == 400 and r.json()["code"] == "captcha_failed"
    r = signup(client, turnstile_token="bad")
    assert r.status_code == 400 and r.json()["code"] == "captcha_failed"
    assert db.execute("SELECT count(*) FROM users WHERE email = 'kiran@example.com'").fetchone()[0] == 0
    r = signup(client, turnstile_token="ok")
    assert r.status_code == 200 and r.json()["status"] == "signed_in"
    assert cloudflare == ["bad", "ok"]


def test_password_login_from_web_and_admin_needs_a_token_before_the_password_is_checked(client, db, cloudflare):
    make_user(db, "+919000946101", email="anu@example.com", password=PASSWORD)
    for app in ("web", "admin"):
        r = login(client, app)
        assert r.status_code == 400 and r.json()["code"] == "captcha_failed"
        r = login(client, app, password="wrong password 99", turnstile_token="bad")
        assert r.status_code == 400 and r.json()["code"] == "captcha_failed"  # not login_failed: no password probe
    r = login(client, "web", turnstile_token="ok")
    assert r.status_code == 200 and r.json()["access_token"]


def test_the_phone_app_is_exempt(client, db, cloudflare):
    make_user(db, "+919000946102", email="anu@example.com", password=PASSWORD)
    assert login(client, "mobile").status_code == 200
    assert signup(client, email="ravi@example.com", client="mobile").status_code == 200
    assert cloudflare == []


def test_guest_requests_need_a_token_from_the_web(client, db, pg, cloudflare):  # noqa: F811
    slot = slots(client, pg)[0]
    body = {"property_id": pg["id"], "slot_at": slot, "guest": GUEST}
    r = client.post("/v1/guest/visits", json=body)
    assert r.status_code == 400 and r.json()["code"] == "captcha_failed"
    assert db.execute("SELECT count(*) FROM guest_requests").fetchone()[0] == 0
    r = client.post("/v1/guest/visits", json=body | {"guest": GUEST | {"turnstile_token": "ok"}})
    assert r.status_code == 202
    r = client.post("/v1/guest/visits", json=body | {"guest": GUEST | {"email": "b@example.com", "client": "mobile"}})
    assert r.status_code == 202


def test_production_refuses_turnstile_auth_off():
    off = Settings(app_env="production", turnstile_auth=False)
    assert any("TURNSTILE_AUTH" in p for p in check_production_settings(off))
    on = Settings(app_env="production", turnstile_auth=True)
    assert not any("TURNSTILE_AUTH" in p for p in check_production_settings(on))


def test_the_app_is_exempt_from_turnstile_but_not_from_rate_limits(client, db, pg, monkeypatch):  # noqa: F811
    """QA accepts the app's Turnstile exemption (Srini, 18 Dec 2026) because the per-IP and per-account limits still
    apply to app traffic: sign-up, password login and guest requests."""
    monkeypatch.setattr(settings, "password_login_per_ip", (2, 3600))
    for email in ("a@example.com", "b@example.com"):
        assert login(client, "mobile", email=email).json()["code"] == "login_failed"
    assert login(client, "mobile", email="c@example.com").json()["code"] == "rate_limited"

    codes = [signup(client, email="burst@example.com", client="mobile").status_code for _ in range(4)]
    assert codes[:3] == [200, 200, 200] and codes[3] == 429

    monkeypatch.setattr(settings, "otp_request_per_ip", (2, 3600))
    slot = slots(client, pg)[0]
    sent = [client.post("/v1/guest/visits", json={"property_id": pg["id"], "slot_at": slot,
                                                   "guest": GUEST | {"email": f"g{n}@example.com", "client": "mobile"}})
            for n in range(3)]
    assert [r.status_code for r in sent] == [202, 202, 429]
