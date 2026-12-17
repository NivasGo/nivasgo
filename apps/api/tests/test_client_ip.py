"""Client IP for rate limits (app/auth.py: client_ip). X-Forwarded-For counts only when the connection comes from
TRUSTED_PROXY_CIDRS (our web/admin servers, the load balancer, Cloudflare); from anywhere else it is ignored, so a
visitor cannot pick their own rate-limit bucket. Visitors behind our web server each get their own limit."""
import ipaddress

import pytest
from fastapi.testclient import TestClient
from starlette.requests import Request

from app.auth import client_ip
from app.config import _cidrs, check_production_settings, settings
from app.main import app

# The SMS ways in are tested with mobile login on (MOBILE_LOGIN_ENABLED, docs/adr/0036 §2); off is tested in
# tests/test_email_signup.py.
pytestmark = pytest.mark.usefixtures("mobile_login_on")

WEB_SERVER = "10.0.3.7"        # inside the trusted VPC range below
CLOUDFLARE = "173.245.48.9"     # a Cloudflare edge (trusted)
STRANGER = "203.0.113.50"       # anyone else on the internet


@pytest.fixture()
def trusted(monkeypatch):
    monkeypatch.setattr(settings, "trusted_proxy_cidrs", _cidrs("10.0.0.0/16, 173.245.48.0/20"))


def _req(peer: str, *xff: str) -> Request:
    headers = [(b"x-forwarded-for", v.encode()) for v in xff]
    return Request({"type": "http", "method": "GET", "path": "/", "headers": headers, "client": (peer, 1234)})


def test_forwarded_ip_is_used_only_from_trusted_sources(trusted):
    assert client_ip(_req(WEB_SERVER, "198.51.100.1")) == "198.51.100.1"
    # A visitor talking to the API directly cannot choose their IP.
    assert client_ip(_req(STRANGER, "198.51.100.1")) == STRANGER
    # Through Cloudflare and the load balancer: hops are read from the right, skipping our proxies; anything a
    # visitor put at the left is ignored.
    assert client_ip(_req(WEB_SERVER, "1.1.1.1, 198.51.100.2, " + CLOUDFLARE)) == "198.51.100.2"
    assert client_ip(_req(WEB_SERVER, "1.1.1.1", "198.51.100.3")) == "198.51.100.3"
    assert client_ip(_req(WEB_SERVER, "not-an-ip")) == WEB_SERVER  # malformed: no guessing
    assert client_ip(_req(WEB_SERVER)) == WEB_SERVER


def test_nothing_is_trusted_by_default(monkeypatch):
    monkeypatch.setattr(settings, "trusted_proxy_cidrs", ())
    assert client_ip(_req("10.0.3.7", "198.51.100.1")) == "10.0.3.7"


def _otp(c: TestClient, phone: str, xff: str | None = None) -> int:
    headers = {"X-Forwarded-For": xff} if xff else {}
    return c.post("/v1/auth/otp/request", json={"phone": phone, "language": "en"}, headers=headers).status_code


def test_two_visitors_behind_the_web_server_do_not_share_a_limit(db, trusted, monkeypatch):
    monkeypatch.setattr(settings, "otp_request_per_ip", (2, 3600))
    with TestClient(app, client=(WEB_SERVER, 50000)) as web:
        assert _otp(web, "+919000300001", "198.51.100.10") == 202
        assert _otp(web, "+919000300002", "198.51.100.10") == 202
        assert _otp(web, "+919000300003", "198.51.100.10") == 429   # visitor A is at the limit
        assert _otp(web, "+919000300004", "198.51.100.20") == 202   # visitor B is not


def test_a_spoofed_header_from_an_untrusted_source_is_ignored(db, trusted, monkeypatch):
    monkeypatch.setattr(settings, "otp_request_per_ip", (2, 3600))
    with TestClient(app, client=(STRANGER, 50000)) as direct:
        assert _otp(direct, "+919000300011", "198.51.100.31") == 202
        assert _otp(direct, "+919000300012", "198.51.100.32") == 202
        # A new made-up address each time does not reset the limit: the socket address counts.
        assert _otp(direct, "+919000300013", "198.51.100.33") == 429


def test_production_needs_a_narrow_trusted_list():
    from app.config import Settings
    assert any("TRUSTED_PROXY_CIDRS must list" in p
               for p in check_production_settings(Settings(app_env="production", trusted_proxy_cidrs=())))
    everyone = Settings(app_env="production", trusted_proxy_cidrs=(ipaddress.ip_network("0.0.0.0/0"),))
    assert any("must not trust every address" in p for p in check_production_settings(everyone))
