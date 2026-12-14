"""Origin check: behind Cloudflare, only requests that came through Cloudflare reach the API.

Cloudflare adds `X-Origin-Auth: <ORIGIN_SHARED_SECRET>` to every request it forwards (Transform Rule, Terraform
edge module); the web and admin servers add the same header to their own calls (packages/web-session,
`apiFetch`). A request without it (someone calling the hosting provider's edge or load balancer with the API's
host name) gets 403 `forbidden`, before routing, auth or rate limits. `/v1/health` stays open for the load
balancer's health check; it returns no data. Off when ORIGIN_SHARED_SECRET is empty (local dev, tests);
staging and production refuse to start without it (`check_origin_settings`).
"""
import hmac

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.config import settings
from app.errors import problem_response

ORIGIN_AUTH_HEADER = b"x-origin-auth"
EXEMPT_PATHS = frozenset({"/v1/health", "/health", "/ready"})


def origin_allowed(path: str, headers: list[tuple[bytes, bytes]], secret: str) -> bool:
    if not secret or path in EXEMPT_PATHS:
        return True
    got = [v for k, v in headers if k.lower() == ORIGIN_AUTH_HEADER]
    # Exactly one header with the exact value; compare_digest keeps the comparison constant-time.
    return len(got) == 1 and hmac.compare_digest(got[0], secret.encode())


class OriginCheck:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and settings.origin_check_enabled and not origin_allowed(
                scope["path"], scope["headers"], settings.origin_shared_secret):
            await problem_response(403, "forbidden")(scope, receive, send)
            return
        await self.app(scope, receive, send)


class NoReferrer:
    """Every API response carries `Referrer-Policy: no-referrer`: pay-link tokens travel in the path
    (/v1/pay/<token>), and nothing the API serves should pass its address on to another site."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_with_policy(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = [(k, v) for k, v in message.get("headers", []) if k.lower() != b"referrer-policy"]
                message = {**message, "headers": [*headers, (b"referrer-policy", b"no-referrer")]}
            await send(message)

        await self.app(scope, receive, send_with_policy)
