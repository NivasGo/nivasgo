"""Access sweep (docs/adr/0029; docs/PLAYBOOK.md rules 12, 13, 25, 34).

Every route either declares a permission (`require("residents.read")`), serves the caller's own account
(`require_authenticated`, listed in SELF_SERVICE with the reason), or is public (PUBLIC, with the reason).
For every route with a permission the sweep builds and runs three checks:

1. no token -> 401;
2. a logged-in user whose roles lack the permission -> 403;
3. another scope's resource -> 404 (a resource of operator A / tenant A / organisation A, requested by
   operator B / tenant B / organisation B), or, for an operator route without a resource in its path,
   `X-Operator-Id` naming an operator the caller doesn't work for -> 403. Platform permissions cover the
   whole platform, and self/authority routes without an id act only on the caller's own records or
   organisation; the plan records that reason.

A route for which a check can't be built (e.g. a path parameter whose owner the scope check doesn't know)
fails CI. A canary plants such a route and an unpoliced one; the sweep must catch both.
"""
import re
from datetime import date, timedelta
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi import APIRouter, Depends, FastAPI
from fastapi.routing import APIRoute

from app.auth import SCOPED_PARAMS, current_user, require, require_authenticated
from app.main import app
from app.permissions import AUTHORITY, OPERATOR, PLATFORM, ROLES, SELF, scopes_of
from tests.conftest import consent_for, make_user, resident
from tests.test_authority import ask, zone  # noqa: F401  (fixture)

# Public on purpose, by operation id. Each must say why it needs no login and what protects it instead.
PUBLIC = {
    # Logging in: these create the session. OTP / password rate limits and cool-downs (app/otp.py, accounts.py).
    "request_otp": "starts a login; rate-limited per phone and IP",
    "verify_otp": "finishes a login with the code",
    "finish_signup": "finishes sign-up with the verified code's token",
    "verify_email_link": "single-use, expiring email link token",
    "password_login": "mobile or email + password login; cool-down after failures",
    "forgot_password": "always answers the same; the link goes to the verified inbox",
    "reset_password": "single-use, expiring reset token",
    "reset_password_with_code": "reset code bound to the account's own mobile (5 tries, per-IP limit)",
    "refresh": "rotates the refresh token it is given (reuse revokes the family)",
    "logout_with_refresh_token": "ends only the session of the refresh token it is given; same answer always",
    "auth_options": "which login screens to show; no data",
    "sign_up": "creates an account; rate-limited per IP and email, same answer for a used email",
    "request_visit_as_guest": "held until the emailed link is opened; rate-limited per IP and email",
    "request_booking_as_guest": "held until the emailed link is opened; rate-limited per IP and email",
    "confirm_guest_request": "single-use, expiring link token from the guest's email",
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
    "liveness": "liveness for the reverse proxy (/api/health); no data",
    "readiness": "readiness for the reverse proxy (/api/ready): database and storage up or down; no data",
    # Pay links: the unguessable link token is the credential (resident pays without logging in).
    "get_pay_link": "pay-link token",
    "start_link_payment": "pay-link token",
    "pay_link_by_upi": "pay-link token: that link's one payment (no login, ADR 0024)",
    "say_link_paid": "pay-link token: that link's one payment (no login, ADR 0024)",
    "get_link_upi_payment": "pay-link token: that link's one payment, read only (no login, ADR 0024)",
    "pay_link_receipt": "pay-link token",
    "payment_status": "unguessable payment reference; status only",
    # Invite links (ADR 0036 §7): the property's public name and the role only; unknown/used/expired look alike.
    "get_invite_link": "invite-link token (32 random bytes); no personal data; rate-limited per IP",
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

# Logged in, no permission: the caller's own account. Each says why no role or other-scope check applies.
_OWN = "the caller's own account; nothing in the request names another person"
SELF_SERVICE = {
    **{name: _OWN for name in (
        "logout", "totp_enroll", "totp_confirm", "totp_verify", "totp_disable", "me", "update_me",
        "send_contact_code", "verify_contact", "edit_contact_phone", "set_my_password",
        "dismiss_password_prompt", "send_reauth_code", "reauthenticate", "resend_verify_link",
        "get_notification_settings", "update_notification_settings", "register_push_token",
        "unregister_push_token")},
    **{name: "the caller's own shortlist of public listings" for name in (
        "list_shortlist", "shortlist_ids", "add_to_shortlist", "merge_shortlist", "remove_from_shortlist")},
    "onboard_owner": "anyone logged in may list a PG; it creates their own operator",
    **{name: "the caller's own list (WHERE tenant_user_id = caller); empty for an account with none, e.g. an "
             "owner-only account (test_bookings.py)" for name in ("my_bookings", "my_visits")},
    # Request to book: any signed-in account (Srini, 2026-12-11), never at its own property (works_at in
    # app/requests.py: owner/warden/staff of that operator -> 403 own_property_booking); test_bookings.py.
    "request_booking": "any signed-in account books as itself; 403 own_property_booking at its own property",
    # Schedule visit follows the same rule (Srini, 2026-12-11): 403 own_property_visit at its own property;
    # cancel / accept time / reschedule act only on the caller's own visit (visit_for_tenant, else 404).
    "request_visit": "any signed-in account asks as itself; 403 own_property_visit at its own property",
    **{name: "only the caller's own visit (visit_for_tenant: tenant_user_id = caller, else 404)"
       for name in ("cancel_visit", "accept_visit_time", "reschedule_visit")},
    "my_open_requests": "the caller's own count (WHERE tenant_user_id = caller)",
    "accept_invite": "the invite-link token is the credential; it links only the caller's own account "
                     "(single use, test_invites.py)",
    **{name: "only the caller's own booking (booking_for_tenant: tenant_user_id = caller, else 404)"
       for name in ("cancel_booking", "pay_booking_amount", "pay_booking_amount_by_upi")},
    # Pay by UPI (ADR 0034): the payer's own orders only (payer_user_id = caller, else 404); rent only for the
    # caller's own current stay (resident phone = caller's); test_upi_payments.py.
    **{name: "only the caller's own Pay by UPI orders / own current stay (payer_user_id or resident phone = caller)"
       for name in ("pay_rent_by_upi", "pay_deposit_by_upi", "pay_options", "say_upi_paid",
                    "my_upi_payees",
                    "my_upi_payments")},
    # Uploads check a permission per purpose (PurposeRule.permission / read_permission in app/uploads.py) and
    # the uploader / operator of the file; tests/test_uploads.py covers each purpose, other operators included.
    "create_upload": "permission per purpose, checked in app/uploads.py",
    "complete_upload": "only the uploader's own upload (app/uploads.py)",
    "read_file": "read permission per purpose + the file's operator, or platform reviewers (app/uploads.py)",
}

# Path parameters that carry no ownership in a scope (none today). Adding one needs a reason.
UNSCOPED_OK: dict[tuple[str, str], str] = {
    (OPERATOR, "landmark_id"): "a public station or landmark, not operator data; the transit row is looked up "
                               "together with property_id, which is scoped",
    (OPERATOR, "code"): "a short link code is not an id: it is looked up together with the caller's operator ids "
                        "(WHERE operator_id = ANY(...)), so another operator's code is a 404 (test_bookings.py)",
}

NO_ID_REASON = {
    SELF: "no id in the path: acts only on the caller's own records",
    AUTHORITY: "no id in the path: queries are filtered to the officer's organisation and jurisdiction",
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


def permission_of(route: APIRoute) -> str | None:
    return next((c.permission for c in _calls(route.dependant) if getattr(c, "permission", None)), None)


def url_of(route: APIRoute) -> str:
    return route.path if route.path.startswith("/v1") else f"/v1{route.path}"


def plan(route: APIRoute, public: dict, self_service: dict) -> tuple[dict | None, list[str]]:
    """The three checks for a route, or the problems that stop them being built."""
    name = route.name
    calls = set(_calls(route.dependant))
    permission = permission_of(route)
    if name in public:
        return None, []
    if permission is None:
        if current_user in calls and name in self_service:
            return {"no_token": True, "wrong_role": self_service[name], "other_scope": [self_service[name]]}, []
        return None, ["no access policy: neither a permission, nor listed as public or self-service"]
    problems, cross = [], []
    params = [p.name for p in route.dependant.path_params]
    for scope in sorted(scopes_of(permission) - {PLATFORM}):
        unknown = [p for p in params if (scope, p) not in SCOPED_PARAMS and (scope, p) not in UNSCOPED_OK]
        if unknown:
            problems.append(f"{scope} scope can't check who owns path parameter(s) {unknown}")
            continue
        scoped = [p for p in params if (scope, p) in SCOPED_PARAMS]
        if scoped:
            cross += [("resource", scope, p) for p in scoped]
        elif scope == OPERATOR:
            cross.append(("operator_header", scope, None))
        else:
            cross.append(NO_ID_REASON[scope])
    if not cross:
        cross.append("platform-wide permission: every platform user with it covers the whole platform")
    return {"no_token": True, "wrong_role": permission, "other_scope": cross}, problems


# --- the world the checks run against ---------------------------------------------------------------------
@pytest.fixture()
def access(client, db, world, girls_pg, zone):  # noqa: F811
    owner, h = world["owner"], world["owner"]["h"]
    pid = girls_pg["property"]["id"]
    client.post(f"/v1/properties/{pid}/vacancy/confirm", headers=h)
    db.execute("UPDATE properties SET contact_phone = '+919000200077', listed = true WHERE id = %s", (pid,))
    slug = db.execute("SELECT slug FROM properties WHERE id = %s", (pid,)).fetchone()[0]
    tenant_a = make_user(db, "+919000300001", "Priya Tenant", [("tenant", None)])
    tenant_b = make_user(db, "+919000300002", "Other Tenant", [("tenant", None)])

    slot = client.get(f"/v1/public/listings/{slug}/visit-slots").json()["slots"][0]
    visit = client.post("/v1/visits", headers=tenant_a["h"], json={"property_id": pid, "slot_at": slot})
    assert visit.status_code == 201, visit.text
    booking = client.post("/v1/bookings", headers=tenant_a["h"], json={
        "property_id": pid, "sharing": 3, "ac": False, "attached_bath": False,
        "move_in_date": str(date.today() + timedelta(days=5)), "stay_months": 6, "occupation": "IT employee",
        "employer_or_institute": "Infosys", "share_consent": True})
    assert booking.status_code == 201, booking.text
    stay = client.post("/v1/stays/move-in", headers=h, json={
        "bed_id": girls_pg["r102"]["beds"][0]["id"], "resident": resident(phone=tenant_a["phone"]),
        "move_in_date": str(date.today() - timedelta(days=40))})
    assert stay.status_code == 201, stay.text
    review = client.post("/v1/reviews", headers=tenant_a["h"], json={
        "stay_id": stay.json()["id"], "safety": 5, "cleanliness": 4, "food": 4, "owner_warden": 5, "value": 4,
        "body": "Clean rooms and the warden is strict about gate time. Sunday biryani is good."})
    assert review.status_code == 201, review.text
    assert client.post("/v1/billing/run", headers=h, json={"period": date.today().strftime("%Y-%m")}).status_code == 200
    entry = db.execute("SELECT id FROM ledger_entries ORDER BY id LIMIT 1").fetchone()[0]
    photo = db.execute("""INSERT INTO photos (property_id, label, status, width, height, uploaded_by)
                          VALUES (%s, 'room', 'pending', 10, 10, %s) RETURNING id""", (pid, owner["id"])).fetchone()[0]
    # A consent code (SMS is off by default, so made as POST /move-in/consent + verify would make it).
    challenge = consent_for(db, girls_pg["r101"]["beds"][0]["id"], "+919000400055")
    grant = db.execute("SELECT id FROM role_grants WHERE user_id = %s", (world["warden"]["id"],)).fetchone()[0]
    waitlist_entry = db.execute("""INSERT INTO room_waitlist (user_id, property_id, sharing, ac, attached_bath)
                                   VALUES (%s, %s, 3, false, false) RETURNING id""",
                                (tenant_a["id"], pid)).fetchone()[0]
    place = db.execute("""INSERT INTO saved_places (user_id, city_slug, label, lat, lng)
                          VALUES (%s, 'hyderabad', 'Office', 17.44, 78.38) RETURNING id""",
                       (tenant_a["id"],)).fetchone()[0]
    invoice = client.post("/v1/owner/plan", headers=h, json={"plan_key": "basic"}).json()["invoice"]["id"]
    # Income & expenses (docs/adr/0032): an owner category, an entry, a recurring expense and its due.
    category = client.post("/v1/book/categories", headers=h, json={"direction": "out", "name": "Pest control"})
    assert category.status_code == 201, category.text
    book_entry = client.post("/v1/book/entries", headers=h, json={
        "property_id": pid, "direction": "out", "amount_paise": 50000, "method": "cash",
        "category_id": category.json()["id"]})
    assert book_entry.status_code == 201, book_entry.text
    recurring = client.post("/v1/book/recurring", headers=h, json={
        "property_id": pid, "category_id": category.json()["id"], "amount_paise": 120000, "method": "upi",
        "frequency": "monthly", "day_of_month": 1, "starts_on": str(date.today() - timedelta(days=40))})
    assert recurring.status_code == 201, recurring.text
    due = db.execute("""INSERT INTO book_bills (recurring_id, operator_id, property_id, due_on, amount_paise)
                        SELECT id, operator_id, property_id, current_date, amount_paise FROM book_recurring
                        WHERE id = %s RETURNING id""", (recurring.json()["id"],)).fetchone()[0]
    # Staff (docs/adr/0032 §2): a staff member and an expense claim.
    staff_member = client.post("/v1/staff", headers=h, json={
        "property_id": pid, "name": "Ramu", "job": "cleaner", "salary_paise": 600000,
        "joined_on": str(date.today() - timedelta(days=30))})
    assert staff_member.status_code == 201, staff_member.text
    claim = client.post("/v1/expense-claims", headers=h, json={
        "property_id": pid, "amount_paise": 64000, "category_id": category.json()["id"]})
    assert claim.status_code == 201, claim.text
    request = ask(client, zone["officer_a"], property_id=pid)
    assert request.status_code == 201, request.text
    task = db.execute("SELECT id FROM tasks WHERE property_id = %s LIMIT 1", (pid,)).fetchone()[0]  # a starter task
    complaint = client.post("/v1/me/complaints", headers=tenant_a["h"], json={
        "category": "water", "description": "No water in the bathroom since morning."})
    assert complaint.status_code == 201, complaint.text
    account_change = db.execute(
        """INSERT INTO payment_account_changes (operator_id, provider, provider_account_id, status, requested_by)
           VALUES (%s, 'razorpay', 'acc_Sweep001', 'active', %s) RETURNING id""",
        (world["operator_id"], world["admin"]["id"])).fetchone()[0]
    invite = db.execute("""INSERT INTO invites (operator_id, kind, role, name, phone, token_hash, created_by,
                                                expires_at)
                           VALUES (%s, 'team', 'staff', 'Ravi', '+919000400066', repeat('a', 64), %s,
                                   now() + interval '7 days') RETURNING id""",
                        (world["operator_id"], owner["id"])).fetchone()[0]
    other_operator = db.execute("SELECT operator_id FROM role_grants WHERE user_id = %s",
                                (world["other_owner"]["id"],)).fetchone()[0]
    return {
        # Resources of operator A, tenant A and organisation A.
        OPERATOR: {"property_id": pid, "stay_id": stay.json()["id"], "room_id": girls_pg["r101"]["id"],
                   "bed_id": girls_pg["r101"]["beds"][0]["id"], "booking_id": booking.json()["id"],
                   "visit_id": visit.json()["id"], "entry_id": entry, "photo_id": photo,
                   "review_id": review.json()["id"], "challenge_id": challenge,
                   "grant_id": grant, "invoice_id": invoice, "book_entry_id": book_entry.json()["id"],
                   "category_id": category.json()["id"], "recurring_id": recurring.json()["id"], "bill_id": due,
                   "staff_member_id": staff_member.json()["id"], "claim_id": claim.json()["id"],
                   "task_id": task, "complaint_id": complaint.json()["id"], "account_change_id": account_change,
                   "invite_id": invite},
        SELF: {"booking_id": booking.json()["id"], "visit_id": visit.json()["id"],
               "review_id": review.json()["id"], "entry_id": waitlist_entry, "place_id": place,
               "complaint_id": complaint.json()["id"]},
        AUTHORITY: {"request_id": request.json()["id"]},
        # Who asks: someone in the other scope, holding the permission.
        "outsider": {OPERATOR: world["other_owner"], SELF: tenant_b, AUTHORITY: zone["officer_b"]},
        "owner_a": owner, "other_operator": other_operator,
        # Wrong-role candidates, in order: staff (operator), a tenant only, a moderator (TOTP-verified).
        "wrong": [("staff", world["staff"]), ("tenant", tenant_b),
                  ("moderator", make_user(db, "+919000200031", "Mod", [("moderator", None)], mfa=True))],
    }


def _url(route: APIRoute, values: dict) -> str:
    url = url_of(route)
    for p in route.dependant.path_params:
        url = url.replace("{" + p.name + "}", str(values.get(p.name, 1 if p.field_info.annotation is int else uuid4())))
    return url


def _call(client, route: APIRoute, url: str, headers: dict):
    method = sorted(route.methods)[0]
    body = {"json": {}} if method in ("POST", "PUT", "PATCH") else {}
    return client.request(method, url, headers=headers, **body)


def test_every_route_has_all_three_access_checks_and_they_hold(client, access):
    routes = api_routes(app.routes)
    assert len(routes) > 150, len(routes)  # a sweep that finds nothing checks nothing (PLAYBOOK 25)
    failures, problems, counts = [], [], {"no_token": 0, "wrong_role": 0, "other_scope": 0}

    def expect(route, check, response, status):
        counts[check] += 1
        if response.status_code != status:
            failures.append(f"{route.name} {check}: {response.status_code} (expected {status}) {response.text[:120]}")

    for route in routes:
        checks, route_problems = plan(route, PUBLIC, SELF_SERVICE)
        problems += [f"{route.name}: {p}" for p in route_problems]
        if checks is None:
            continue
        expect(route, "no_token", _call(client, route, _url(route, {}), {}), 401)
        permission = permission_of(route)
        if permission is None:
            continue  # self-service: the reasons are recorded in the plan
        role, wrong = next((r, u) for r, u in access["wrong"] if permission not in ROLES[r].permissions)
        expect(route, "wrong_role", _call(client, route, _url(route, {}), wrong["h"]), 403)
        for item in checks["other_scope"]:
            if isinstance(item, str):
                continue  # a recorded reason (platform-wide, own records)
            kind, scope, param = item
            if kind == "resource":
                asker = access["outsider"][scope]
                expect(route, "other_scope", _call(client, route, _url(route, access[scope]), asker["h"]), 404)
            else:
                headers = access["owner_a"]["h"] | {"X-Operator-Id": str(access["other_operator"])}
                expect(route, "other_scope", _call(client, route, _url(route, {}), headers), 403)

    assert not problems, "Routes without all three checks:\n" + "\n".join(problems)
    assert not failures, "Access checks that failed:\n" + "\n".join(failures)
    # Measure that the sweep did something (PLAYBOOK 39).
    print("access sweep checks:", counts)
    assert counts["no_token"] > 150 and counts["wrong_role"] > 120 and counts["other_scope"] > 60, counts


def test_the_lists_have_no_stale_entries_and_every_entry_has_a_reason():
    routes = {r.name: r for r in api_routes(app.routes)}
    for listed in (PUBLIC, SELF_SERVICE):
        assert not set(listed) - set(routes), sorted(set(listed) - set(routes))
        assert all(reason.strip() for reason in listed.values())
    # Public routes ask for no login; self-service routes ask for one but no permission.
    assert not [n for n in PUBLIC if current_user in set(_calls(routes[n].dependant))]
    assert not [n for n in SELF_SERVICE if current_user not in set(_calls(routes[n].dependant))
                or permission_of(routes[n])]


def test_canary_the_sweep_catches_unpoliced_and_unscoped_routes():
    """PLAYBOOK 34: plant routes the sweep must refuse (inside an included router, as in the app)."""
    canary = FastAPI()
    router = APIRouter(prefix="/v1")

    @router.get("/canary/open")
    def canary_open() -> dict:
        return {}

    @router.get("/canary/things/{thing_id}")  # an operator permission over an id the scope check doesn't know
    def canary_unscoped(thing_id: str, user=Depends(require("properties.read"))) -> dict:
        return {}

    @router.get("/canary/properties/{property_id}")  # scoped correctly
    def canary_scoped(property_id: str, user=Depends(require("properties.read"))) -> dict:
        return {}

    @router.get("/canary/me")
    def canary_me(user=Depends(require_authenticated)) -> dict:
        return {}

    canary.include_router(router)
    found = {r.name: plan(r, {}, {}) for r in api_routes(canary.routes)}
    assert len(found) == 4
    assert found["canary_open"][1] and found["canary_me"][1]  # no policy / not listed as self-service
    assert any("thing_id" in p for p in found["canary_unscoped"][1]), found["canary_unscoped"]
    assert found["canary_scoped"] == ({"no_token": True, "wrong_role": "properties.read",
                                       "other_scope": [("resource", OPERATOR, "property_id")]}, [])
    # Listed with a reason, the self-service route passes; the unscoped one still fails.
    assert plan(api_routes(canary.routes)[3], {}, {"canary_me": "own account"})[1] == []


def test_the_semgrep_route_rule_allows_exactly_the_public_list():
    """semgrep/nivasgo.yml (nivasgo-route-without-access-policy) is the static twin of this sweep; its list of
    public operations must be this file's PUBLIC, no more and no fewer."""
    rules = (Path(__file__).parent.parent / "semgrep" / "nivasgo.yml").read_text(encoding="utf-8")
    m = re.search(r"regex: \^\(\?!\(([a-z_|]+)\)\$\)", rules)
    assert m, "public list not found in semgrep/nivasgo.yml"
    allowed = set(m.group(1).split("|"))
    assert allowed == set(PUBLIC), {"only in semgrep": sorted(allowed - set(PUBLIC)),
                                    "only in PUBLIC": sorted(set(PUBLIC) - allowed)}
