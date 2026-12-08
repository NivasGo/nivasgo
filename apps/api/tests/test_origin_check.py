"""The API's origin check (app/origin.py): behind Cloudflare, a request that did not come through Cloudflare
gets 403, whatever host name, path or headers it uses. The bypass this closes: calling the hosting provider's
edge (Railway, or the AWS load balancer) directly with the API's host name, which skips Cloudflare's WAF, rate
limits and bot checks."""
import dataclasses

import pytest

from app.config import check_origin_settings, settings
from app.origin import origin_allowed

SECRET = "o" * 48


@pytest.fixture
def behind_cloudflare(monkeypatch):
    monkeypatch.setattr(settings, "origin_shared_secret", SECRET)


def test_without_the_header_every_route_is_refused(client, behind_cloudflare):
    for method, path in (("GET", "/v1/public/listings?city=hyderabad"), ("POST", "/v1/auth/otp/request"),
                         ("GET", "/v1/me"), ("POST", "/webhooks/razorpay"), ("GET", "/openapi.json"),
                         ("GET", "/v1/does-not-exist")):
        r = client.request(method, path, json={})
        assert r.status_code == 403, (path, r.status_code)
        assert r.headers["content-type"].startswith("application/problem+json")
        assert r.json()["code"] == "forbidden"


def test_the_api_host_name_does_not_get_around_it(client, behind_cloudflare):
    """Calling the provider's edge with our host name (the bypass): still 403 without Cloudflare's header."""
    for host in ("api.nivasgo.in", "nivasgo-api.up.railway.app", "localhost"):
        r = client.get("/v1/public/listings?city=hyderabad", headers={"Host": host})
        assert r.status_code == 403, host


def test_a_wrong_or_doubled_header_is_refused(client, behind_cloudflare):
    for value in ("", "wrong", SECRET[:-1], SECRET + "x", SECRET.upper()):
        r = client.get("/v1/public/cities", headers={"X-Origin-Auth": value})
        assert r.status_code == 403, value
    # A forged header next to the real one (header smuggling) is refused too.
    assert not origin_allowed("/v1/public/cities", [(b"x-origin-auth", b"forged"), (b"x-origin-auth", SECRET.encode())],
                              SECRET)


def test_with_cloudflare_s_header_the_request_goes_through(client, behind_cloudflare):
    r = client.get("/v1/public/cities", headers={"X-Origin-Auth": SECRET})
    assert r.status_code == 200, r.text
    r = client.get("/v1/me", headers={"x-origin-auth": SECRET})
    assert r.status_code == 401  # reached the route: normal auth applies


def test_the_health_check_stays_open_and_returns_no_data(client, behind_cloudflare):
    r = client.get("/v1/health")
    assert r.status_code == 200 and set(r.json()) == {"status", "version", "database"}


def test_off_when_no_secret_is_set(client):
    assert settings.origin_shared_secret == ""
    assert client.get("/v1/public/cities").status_code == 200


def test_staging_and_production_refuse_to_start_without_it():
    for env in ("staging", "production"):
        s = dataclasses.replace(settings, app_env=env, origin_shared_secret="")
        assert check_origin_settings(s) == ["ORIGIN_SHARED_SECRET must be set (Cloudflare adds it; requests "
                                            "without it get 403)"]
        s = dataclasses.replace(settings, app_env=env, origin_shared_secret="short")
        assert "at least 32" in check_origin_settings(s)[0]
        assert check_origin_settings(dataclasses.replace(settings, app_env=env, origin_shared_secret=SECRET)) == []
    for env in ("development", "test"):
        assert check_origin_settings(dataclasses.replace(settings, app_env=env, origin_shared_secret="")) == []


def test_origin_check_off_lets_every_request_through(client, monkeypatch):
    """ORIGIN_CHECK=off (the AWS boxes have no Cloudflare in front): the secret is not required, and staging or
    production start without it."""
    monkeypatch.setattr(settings, "origin_shared_secret", SECRET)
    monkeypatch.setattr(settings, "origin_check", "off")
    assert client.get("/v1/public/cities").status_code == 200
    for env in ("staging", "production"):
        s = dataclasses.replace(settings, app_env=env, origin_shared_secret="")
        assert check_origin_settings(s) == []
    s = dataclasses.replace(settings, app_env="staging", origin_shared_secret="", origin_check="on")
    assert check_origin_settings(s)


def test_unversioned_health_routes_are_open_behind_the_origin_check(client, behind_cloudflare):
    assert client.get("/health").status_code == 200
    r = client.get("/ready")
    assert r.status_code == 200 and r.json() == {"status": "ready", "database": "ok", "storage": "ok"}
    assert client.get("/v1/me").status_code == 403


def test_ready_is_503_when_storage_is_down(client, monkeypatch):
    from app import main

    monkeypatch.setattr(main, "_storage_ok", lambda: False)
    r = client.get("/ready")
    assert r.status_code == 503 and r.json()["storage"] == "unavailable" and r.json()["database"] == "ok"
