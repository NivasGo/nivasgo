"""Cloudflare Turnstile: a bot check on the forms anyone can send without an account (Contact us, the grievance
form, the owner-app waitlist) and on sign-up, password login and guest requests (check_auth). The browser gets a
token from the widget (site key, TURNSTILE_SITE_KEY on the web and admin apps); the API checks it with Cloudflare
(secret, TURNSTILE_SECRET_KEY) before storing anything.

Dev and CI use Cloudflare's documented test keys (the "always passes" pair by default); production refuses
them at startup (app/config.py). Health goes to integration_events as codes only; the token, the visitor's IP
and the form never appear in logs. If Cloudflare cannot be reached the form is refused with
`captcha_unavailable` (try again): spam protection fails closed, but nothing crashes.
"""
import httpx2

from app.config import settings
from app.errors import ApiError
from app.integrations import health

VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
TIMEOUT = 5.0
# Cloudflare's published test secrets (always pass / always fail / token already spent). Never in production.
TEST_SECRETS = ("1x0000000000000000000000000000000AA", "2x0000000000000000000000000000000AA",
                "3x0000000000000000000000000000000AA")


def _post(data: dict) -> dict:
    r = httpx2.post(VERIFY_URL, data=data, timeout=TIMEOUT)
    r.raise_for_status()
    return r.json()


def check(token: str | None, ip: str) -> None:
    """Raise unless Cloudflare confirms the token: 400 captcha_failed, or 503 captcha_unavailable."""
    if not token or len(token) > 2048:
        raise ApiError(400, "captcha_failed")
    data = {"secret": settings.turnstile_secret_key, "response": token}
    if ip and ip != "unknown":
        data["remoteip"] = ip
    adapter = "test" if settings.turnstile_secret_key in TEST_SECRETS else "cloudflare"
    try:
        result = _post(data)
    except Exception as e:  # noqa: BLE001  network or Cloudflare trouble: refuse this once, never crash
        health.record("turnstile", adapter, False, health.code_for(e))
        raise ApiError(503, "captcha_unavailable") from None
    codes = result.get("error-codes") or []
    if any(c in ("missing-input-secret", "invalid-input-secret") for c in codes):
        health.record("turnstile", adapter, False, "bad_secret")  # our configuration, not the visitor
        raise ApiError(503, "captcha_unavailable")
    health.record("turnstile", adapter, True)
    if not result.get("success"):
        raise ApiError(400, "captcha_failed")


def check_auth(token: str | None, ip: str, client: str) -> None:
    """The check on sign-up, password login and guest requests (TURNSTILE_AUTH). The web site and admin console
    send the widget's token; the phone app has no widget and is exempt (its own limits per IP and per account
    still apply)."""
    if settings.turnstile_auth and client != "mobile":
        check(token, ip)
