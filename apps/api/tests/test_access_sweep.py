"""Access sweep (docs/PLAYBOOK.md rules 12, 25, 34): every route either requires a logged-in user (it depends
on `current_user`, which `require(...)` and `require_authenticated` both do) or is listed below as public, with
the reason. A new route with neither fails CI. Role, operator and ownership checks are tested per feature
(another operator -> 404); this sweep makes sure no route is left with no policy at all."""
import re
from pathlib import Path

from fastapi import APIRouter, Depends, FastAPI
from fastapi.routing import APIRoute

from app.auth import current_user, require
from app.main import app

# Public on purpose, by operation id. Each must say why it needs no login and what protects it instead.
PUBLIC = {
    # Logging in: these create the session. OTP / password rate limits and cool-downs (app/otp.py, accounts.py).
    "request_otp": "starts a login; rate-limited per phone and IP",
    "verify_otp": "finishes a login with the code",
    "finish_signup": "finishes sign-up with the verified code's token",
    "verify_email_link": "single-use, expiring email link token",
    "password_login": "email + password login; cool-down after failures",
    "forgot_password": "always answers the same; the link goes to the verified inbox",
    "reset_password": "single-use, expiring reset token",
    "refresh": "rotates the refresh token it is given (reuse revokes the family)",
    # Public listings: locality only, no personal data, fuzzed location (ADR 0016).
    "list_cities": "public catalogue",
    "list_property_types": "public catalogue (property types and their labels)",
    "list_shortcuts": "public catalogue (offices and colleges people search by, with nearby areas)",
    "record_help_feedback": "anonymous 'Was this helpful?' answer on a help article (no personal data, capped)",
    "create_support_ticket": "Contact us / grievance form: anyone may write (rate-limited; returns the ticket number)",
    "join_app_waitlist": "owner-app waitlist (Turnstile, rate-limited; same answer for new and known contacts)",
    "confirm_app_waitlist": "waitlist double opt-in: the emailed token or the SMS code (5 tries, per-IP limit)",
    "list_localities": "public catalogue",
    "search_places": "public place search (locality names)",
    "resolve_place": "public place lookup",
    "search_listings": "public search; locality only",
    "listing_cards": "public cards; locality only",
    "get_listing": "public listing; no address until a visit or booking is accepted",
    "listing_reviews": "published reviews; first names only",
    "visit_slots": "public visit slots of a listing",
    "sitemap_data": "public URLs for the sitemap",
    "transparency_reports": "published authority-request statistics",
    "health": "liveness; no data",
    # Pay links: the unguessable link token is the credential (resident pays without logging in).
    "get_pay_link": "pay-link token",
    "start_link_payment": "pay-link token",
    "pay_link_receipt": "pay-link token",
    "payment_status": "unguessable payment reference; status only",
    # Simulated gateway: the dev adapter's checkout page; production refuses the simulated adapter at startup.
    "simulated_order": "dev-only simulated gateway",
    "simulated_complete": "dev-only simulated gateway",
    # Provider webhooks: signature-verified and idempotent (provider id unique).
    "whatsapp_verify_webhook": "Meta's verify-token handshake",
    "whatsapp_receive_webhook": "X-Hub-Signature-256 verified",
    "ses_events_webhook": "SNS signature verified",
    "razorpay_webhook": "X-Razorpay-Signature verified",
    "cashfree_webhook": "x-webhook-signature verified",
    "simulated_webhook": "dev-only simulated gateway; HMAC verified",
}


def api_routes(routes) -> list[APIRoute]:
    """Every APIRoute, including those inside included routers (FastAPI wraps them in _IncludedRouter)."""
    found = []
    for r in routes:
        if isinstance(r, APIRoute):
            found.append(r)
        elif hasattr(r, "original_router"):
            found.extend(api_routes(r.original_router.routes))
        elif hasattr(r, "routes"):
            found.extend(api_routes(r.routes))
    return found


def _calls(dependant):
    for d in dependant.dependencies:
        yield d.call
        yield from _calls(d)


def unpoliced(routes, public: dict[str, str]) -> list[str]:
    return sorted(f"{r.name} ({', '.join(sorted(r.methods))} {r.path})" for r in api_routes(routes)
                  if current_user not in set(_calls(r.dependant)) and r.name not in public)


def test_every_route_requires_login_or_is_listed_public_with_a_reason():
    routes = api_routes(app.routes)
    # A sweep that finds nothing checks nothing (PLAYBOOK 25): the API has well over 150 operations.
    assert len(routes) > 150, len(routes)
    missing = unpoliced(app.routes, PUBLIC)
    assert not missing, "Routes with no access policy: " + "; ".join(missing)


def test_the_public_list_has_no_stale_entries_or_empty_reasons():
    names = {r.name for r in api_routes(app.routes)}
    assert not set(PUBLIC) - names, f"PUBLIC lists routes that no longer exist: {sorted(set(PUBLIC) - names)}"
    assert all(reason.strip() for reason in PUBLIC.values())
    # A public route must not also ask for a login (then it is not public: remove it from the list).
    logged_in = {r.name for r in api_routes(app.routes) if current_user in set(_calls(r.dependant))}
    assert not set(PUBLIC) & logged_in, sorted(set(PUBLIC) & logged_in)


def test_canary_the_sweep_catches_an_unpoliced_route():
    """PLAYBOOK 34: plant a route with no policy (inside an included router, as in the app) and one that uses
    require(); the sweep must flag the first and only the first."""
    canary = FastAPI()
    router = APIRouter(prefix="/v1")

    @router.get("/canary/open")
    def canary_open() -> dict:
        return {}

    @router.get("/canary/owner")
    def canary_owner(user=Depends(require("owner"))) -> dict:
        return {}

    canary.include_router(router)
    assert len(api_routes(canary.routes)) == 2
    flagged = unpoliced(canary.routes, {})
    assert flagged == ["canary_open (GET /v1/canary/open)"], flagged
    assert unpoliced(canary.routes, {"canary_open": "planted"}) == []


def test_the_semgrep_route_rule_allows_exactly_the_public_list():
    """semgrep/nivasgo.yml (nivasgo-route-without-access-policy) is the static twin of this sweep; its list of
    public operations must be this file's PUBLIC, no more and no fewer."""
    rules = (Path(__file__).parent.parent / "semgrep" / "nivasgo.yml").read_text(encoding="utf-8")
    m = re.search(r"regex: \^\(\?!\(([a-z_|]+)\)\$\)", rules)
    assert m, "public list not found in semgrep/nivasgo.yml"
    allowed = set(m.group(1).split("|"))
    assert allowed == set(PUBLIC), {"only in semgrep": sorted(allowed - set(PUBLIC)),
                                    "only in PUBLIC": sorted(set(PUBLIC) - allowed)}
