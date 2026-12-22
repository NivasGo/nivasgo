"""Errors as RFC 9457 / RFC 7807 problem details (`application/problem+json`).

Every error response has a stable machine-readable `code` (snake_case). Clients switch on `code`,
never on `detail` (human text, may change, never contains personal data).

    {"type": "https://docs.nivasgo.in/errors/bed_conflict", "title": "Conflict", "status": 409,
     "code": "bed_conflict", "detail": "Conflicts with an existing stay for this bed"}

Codes in use are listed in ERROR_CODES; tests check that every raised code is registered.
"""
import logging
from http import HTTPStatus
from typing import Any

import psycopg
import psycopg_pool
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from starlette.exceptions import HTTPException as StarletteHTTPException

log = logging.getLogger(__name__)

PROBLEM_JSON = "application/problem+json"
TYPE_BASE = "https://docs.nivasgo.in/errors/"

# code -> meaning. Add new codes here (and only here).
ERROR_CODES: dict[str, str] = {
    # generic
    "validation_failed": "Request body, path or query is invalid (see `errors`).",
    "not_found": "The resource does not exist or belongs to another operator.",
    "method_not_allowed": "HTTP method not supported on this path.",
    "conflict": "Conflicts with existing data.",
    "data_rule_violated": "A database rule rejected the change.",
    "reference_missing": "A referenced record does not exist.",
    "record_immutable": "This record cannot be changed (append-only).",
    "rate_limited": "Too many requests; retry after `retry_after` seconds.",
    "internal_error": "Unexpected server error.",
    # auth
    "unauthenticated": "Missing or invalid access token.",
    "token_expired": "Access token expired; refresh it.",
    "forbidden": "Authenticated, but this role may not do this.",
    "otp_invalid": "The code is wrong, expired or already used.",
    "otp_attempts_exceeded": "Too many wrong codes; request a new one.",
    "refresh_invalid": "Refresh token is invalid, expired or revoked.",
    "refresh_reused": "Refresh token was already used; the whole session was revoked.",
    "refresh_superseded": "A parallel request already refreshed this session; use the newer tokens.",
    "session_idle_timeout": "Session idle for too long; log in again.",
    "totp_required": "This role needs a TOTP code (or enrolment) to continue.",
    "totp_invalid": "The authenticator code is wrong.",
    "totp_already_enrolled": "TOTP is already enrolled for this account.",
    "totp_not_enrolled": "There is no authenticator app on this account.",
    "totp_required_for_role": "Your role needs the authenticator app; it cannot be removed.",
    "file_scan_pending": "The file is still being checked for viruses. Try again in a minute.",
    "file_quarantined": "The file failed the virus check and was removed. Upload a clean copy.",
    "file_scan_failed": "We could not check this file for viruses, so it can't be used. Upload it again.",
    "terms_not_accepted": "New accounts must accept the current terms and privacy notice.",
    "link_invalid": "This link has expired or was already used. Ask for a new one.",
    "password_changed_recently": "Your password was changed in the last 24 hours. For your safety, confirm this "
                                 "payout account change after 24 hours.",
    "link_other_account": "This link was sent to another account. Log in as the person it was sent to.",
    "login_failed": "Email or password is incorrect",
    "password_required": "Choose a password to go with your email.",
    "password_too_short": "Use at least 8 characters.",
    "password_too_long": "Use at most 128 characters.",
    "password_common": "This password is too common. Choose another one.",
    "password_personal": "Don't use your email, mobile number or name as your password.",
    "password_incorrect": "The current password is wrong.",
    "reauth_required": "Confirm it's you: enter your password, or a code sent to your mobile.",
    "signup_expired": "This sign-up took too long. Ask for a new code and start again.",
    "email_in_use": "Another account already uses this email.",
    "phone_in_use": "Another account already uses this mobile number.",
    "email_verify_by_link": "Open the link we emailed you to verify this email address.",
    "phone_not_verified": "This mobile number is not verified. Use your password instead.",
    "phone_ambiguous": "More than one account has this mobile number and none has verified it. Find the person "
                       "by email instead.",
    "phone_needs_code": "Mobile login is on: change your mobile number with the code we send to it.",
    "mobile_login_off": "Log in with your email and password. Mobile login and SMS codes are not available yet.",
    "email_not_verified": "Verify your email first: open the link we sent you, or ask for a new one.",
    "grant_invalid": "The role/scope combination is not allowed.",
    # inventory / stays / money / compliance
    "property_not_found": "Property not found.",
    "stay_not_found": "Stay not found.",
    "bed_not_found": "Bed not found.",
    "bed_conflict": "Conflicts with an existing stay for this bed.",
    "bed_not_available": "The bed is not available.",
    "location_incomplete": "Send both lat and lng, or neither.",
    "contact_required": "Give a mobile number or an email so we can reply.",
    "captcha_failed": "The check that you are a person did not pass. Try again.",
    "captcha_unavailable": "We could not run the check that you are a person. Try again in a minute.",
    "confirm_invalid": "That link or code is wrong or has expired. Ask again to get a new one.",
    "ticket_not_found": "No open ticket with that id.",
    "beds_available": "That room has a bed available now: request it instead of waiting.",
    "saved_places_full": "You can save up to 5 places. Remove one first.",
    "veg_only_menu_has_non_veg": "A veg-only listing cannot have non-veg dishes (meat, fish or egg) on its menu: "
                                 "change those dishes or turn veg-only off.",
    "electricity_terms": "Send the electricity terms with their amount: a monthly amount for 'fixed'.",
    "consent_required": "Consent recorded at move-in needs a verified code or the signed paper form (or record none: "
                        "it stays pending and the invite link asks for it).",
    "consent_already_given": "This resident's consent is already recorded.",
    "future_move_in": "Future move-ins are bookings (not supported yet).",
    "gender_policy_mismatch": "The property's girls/boys policy does not allow this resident.",
    "stay_closed": "Stay already closed.",
    "electricity_not_metered": "This property doesn't charge electricity by meter (or has no rate per unit): set "
                               "metered electricity and its rate in the listing first.",
    "meter_reading_decreased": "A meter reading can't be lower than the previous one.",
    "meter_reading_exists": "A reading for this month (or a later one) is already recorded; correct it instead.",
    "meter_reading_month_invalid": "The reading date must be today or earlier (and, for a resident's own meter, not "
                                   "before the move-in).",
    "meter_reading_not_latest": "Only the latest reading can be corrected.",
    "stay_open": "The resident has not moved out yet; the settlement exists only after move-out.",
    "deposit_mismatch": "Deductions + refund must equal the deposit held.",
    "payment_ref_conflict": "external_ref already used for a different payment.",
    "ledger_entry_not_found": "Ledger entry not found.",
    "reversal_of_reversal": "A reversal cannot be reversed; post a new entry.",
    "document_not_found": "Compliance document not found.",
    # search & listings
    "city_not_found": "No active city with this slug.",
    # authority access (docs/adr/0023)
    "authority_org_inactive": "This authority organisation is not active on NivasGo.",
    "authority_request_not_found": "No such request for your organisation.",
    "authority_property_required": "A hostel register request needs the hostel.",
    "authority_person_required": "A request about one person needs their full name.",
    "authority_confidential_reason_required": "Say why the hostel owner should not be told.",
    "authority_access_closed": "This request is not approved, or its access window has ended.",
    "authority_request_closed": "This request was already decided, revoked or has expired.",
    "authority_already_approved_by_you": "You already approved this request; a second officer must approve it.",
    "authority_approver_is_requester": "The person who made a request cannot approve it.",
    "idempotency_key_reused": "This Idempotency-Key was already used for a different request.",
    "too_many_matches": "More than one person matches this name. Make a new request that adds the mobile or "
                        "the hostel.",
    "authority_email_not_government": "The officer needs a verified email on a government domain (for example "
                                      "gov.in or nic.in). They add it in their account first.",
    "authority_verification_note_required": "Say how the officer was verified (5 to 300 characters).",
    "authority_role_conflict": "An authority user cannot also hold a NivasGo team role.",
    "authority_email_required": "Ask a NivasGo admin to change your official email.",
    "locality_not_found": "No locality with this slug in the city.",
    "landmark_not_found": "No landmark with this slug in the city.",
    "transit_point_not_found": "This transit point is not one of the nearest points measured for the property.",
    "listing_not_found": "No listed property with this slug.",
    "sort_needs_location": "Sorting by distance needs a locality, landmark or location.",
    "shortlist_full": "The shortlist holds at most 500 listings; remove some first.",
    "place_not_found": "The place could not be resolved (provider unavailable or unknown reference).",
    # visits & bookings
    "request_not_found": "No such visit or booking request (or not yours).",
    "request_link_expired": "This link has expired.",
    "request_wrong_state": "The request is not in a state that allows this.",
    "request_already_open": "You already have an open request of this kind for this PG.",
    "too_many_open_requests": "You can have at most 5 open requests; cancel one first.",
    "slot_unavailable": "That visit time is not available; pick one of the offered times.",
    "video_visit_unavailable": "This PG does not offer video visits.",
    "move_in_out_of_range": "Move-in date must be between today and 90 days from now.",
    "booking_request_too_early": "This bed can be requested from 30 days (`counts.window_days`) before the move-in "
                                 "date: until then the booking amount can't be paid.",
    "room_type_not_found": "This PG has no room of that type.",
    "undo_window_passed": "The accept can no longer be undone (more than a minute ago, or the tenant was told).",
    "booking_payment_started": "The tenant started paying the booking amount, so the accept cannot be undone.",
    "consent_to_share_required": "Agree to share your name, phone and occupation with the owner to send a request.",
    # owner console
    "consent_not_found": "No such consent code request (or not yours).",
    "room_not_found": "Room not found.",
    # uploads / files
    "upload_not_found": "Upload not found.",
    "upload_type_not_allowed": "File type not allowed for this purpose.",
    "upload_too_large": "File is larger than allowed for this purpose.",
    "upload_incomplete": "The file was not uploaded, or does not match what was declared.",
    "upload_wrong_state": "The upload is not in a state that allows this.",
    "upload_purpose_mismatch": "The upload was created for a different purpose or property.",
    "aadhaar_not_masked": "Only UIDAI masked Aadhaar may be uploaded; full Aadhaar images are refused.",
    "photo_not_found": "Photo not found.",
    "photo_not_editable": "This photo cannot be edited yet.",
    "photo_crop_invalid": "The crop must be a 4:3 window inside the photo.",
    "photo_limit_reached": "This listing already has 20 photos, the most it can have. Remove one to add another.",
    "own_property_booking": "You can't book at your own property.",
    "own_property_visit": "You can't schedule a visit at your own property.",
    "payment_method_required": "Keep at least one way to pay on for each payment type.",
    "rent_fixed_day_required": "Choose a date from 1 to 28 for rent to fall due.",
    "upi_id_invalid": "Enter a UPI ID like name@bank.",
    "upi_name_invalid": "Enter the name your UPI app shows for this UPI ID.",
    "upi_id_unchanged": "This UPI ID and name are already saved.",
    "upi_id_not_found": "This property has no UPI ID of its own.",
    "upi_check_not_found": "This UPI ID check was not found.",
    "upi_check_wrong_state": "This UPI ID was already checked or replaced.",
    "upi_check_own": "You added this UPI ID, so someone else must check it.",
    "upi_not_offered": "Pay by UPI isn't available for this payment right now.",
    "upi_refund_by_owner": "This was paid by UPI to the owner, so the owner records the refund.",
    "payment_wrong_state": "This payment has already been answered.",
    "upi_payment_superseded": "A newer payment for this was already made or is waiting; answer that one instead.",
    "upi_id_changed": "The owner's UPI ID changed. Tap Pay by UPI again to pay the current one.",
    "booking_still_confirmed": ("This payment confirmed a booking that still stands. Cancel the booking first, "
                                "then record the refund."),
    "deposit_not_requested": "Your owner hasn't asked for a deposit payment yet.",
    "file_not_found": "File not found.",
    # notifications
    "template_missing": "No active template is registered for this event, channel and language.",
    # reviews
    "review_not_allowed": "Only residents who stayed 30+ days (or moved out in the last 12 months) can review.",
    "review_contains_contact": "Remove phone numbers, emails and links from the text.",
    "review_not_found": "Review not found.",
    "review_not_published": "Only a published review can get a reply.",
    "review_wrong_state": "The review is not in a state that allows this.",
    # payments
    "online_payments_unavailable": "Online payment is not set up for this PG; pay the PG directly.",
    "online_move_in_far": "A booking amount can be paid online only within 30 days of the move-in date.",
    "service_busy": "Every database connection is in use; try again in a few seconds (Retry-After).",
    "payments_unavailable": "The payment gateway is not reachable right now; try again shortly.",
    # owner pricing (docs/adr/0031)
    "plan_not_found": "No such plan.",
    "plan_limit_properties": "The plan allows no more properties (`counts`: limit, current). Upgrade to add one.",
    "plan_limit_beds": "The plan allows no more beds (`counts`: limit, current). Upgrade to add more.",
    "plan_limit_team": "The plan allows no more warden or staff logins (`counts`: limit, current). Upgrade to add one.",
    # invite links (docs/adr/0036 §7)
    "invite_not_found": "This invite link is not valid: unknown, already used, revoked or expired.",
    "invite_needs_email_account": "Accepting an invite needs an account with an email and a password.",
    "invite_resident_taken": "Another account already holds this resident's record.",
    "invite_already_on_team": "This account already works for this owner.",
    "resident_on_app": "The resident already joined the app with an invite.",
    "resident_not_linked": "No account holds this resident's record through an invite.",
    "invite_works_here": "An account that works for this owner can't take a resident invite of theirs.",
    "invite_consent_required": "Agree to the privacy notice to accept this invite.",
    "invite_conflict": "Another invite for this person was made at the same moment; try again.",
    "team_invite_required": "Owners add wardens and staff with an invite link (POST /team-invites).",
    "price_check_place_mismatch": "The city must be in the state, and the locality in the city.",
    "billing_invoice_due": "A bill is due: pay it before changing the plan.",
    "pricing_rule_not_found": "No such pricing rule.",
    "pricing_rule_not_draft": "Only a draft rule can be changed or activated.",
    "pricing_rule_not_active": "Only an active rule can be ended.",
    "promo_invalid": "That promo code does not apply to this plan.",
    "invoice_not_found": "No such bill.",
    # tasks (docs/adr/0032 §3)
    "task_not_found": "No such task, or it belongs to another operator.",
    "task_done": "This task is already done.",
    "task_assignee_invalid": "The assignee must be an owner, warden or staff member of this property's operator.",
    "task_system_locked": "Tasks made by NivasGo close by themselves; only the assignee and due date can change.",
    "task_not_done": "This task is not done, so there is nothing to undo.",
    "task_not_reopenable": "Tasks NivasGo made and closed stay closed; it opens a new one if the cause comes back.",
    "task_reopen_too_late": "Mark done can be undone only within 24 hours.",
    # complaints (docs/adr/0032 §4)
    "complaint_not_found": "No such complaint, or it is not yours to see.",
    "complaint_no_stay": "Raising a complaint needs a current stay with your verified mobile number.",
    "complaint_closed": "This complaint is already resolved or closed.",
    "complaint_not_reopenable": "A complaint can be reopened only within 7 days of being resolved.",
    "complaint_assignee_invalid": "The assignee must be an owner, warden or staff member of this operator.",
    # income & expenses (the money book, docs/adr/0032)
    "book_entry_not_found": "No such entry in the book.",
    "book_entry_reversed": "This entry has already been reversed.",
    "book_category_not_found": "No such category.",
    "book_category_mismatch": "That category is for the other direction (income vs expense).",
    "book_category_exists": "A category with that name already exists.",
    "book_date_in_future": "The date cannot be in the future.",
    "book_cash_negative": "This cash expense would take cash in hand below ₹0 (counts.cash_would_be_paise). "
                          "Was it paid from the bank or UPI? Send confirm_negative_cash to save it anyway.",
    "book_recurring_not_found": "No such recurring expense.",
    "book_bill_not_found": "No such due expense.",
    "book_bill_closed": "This due expense was already paid or skipped.",
    # staff and expense claims (docs/adr/0032 §2)
    "staff_member_not_found": "No such staff member.",
    "staff_login_invalid": "Choose a warden or staff login of this business (Team), or none.",
    "staff_recovery_too_large": "That is more than the advance still to recover.",
    "staff_salary_missing": "Set a monthly salary for this person (and keep them active) before posting it as a bill.",
    "expense_claim_not_found": "No such expense claim.",
    "expense_claim_decided": "This expense claim was already approved or rejected.",
    "invoice_not_due": "This bill is already paid or closed.",
    "bands_invalid": "Size categories must not overlap: Small up to N beds, Medium up to M beds, Large above.",
    "operator_not_found": "No such owner.",
    "booking_not_payable": "Only an accepted booking with its bed still held can be paid.",
    "payment_not_found": "Payment not found.",
    "payment_not_refundable": "Only a paid payment can be refunded.",
    "refund_exists": "This payment already has a refund.",
    "pay_link_not_found": "This payment link does not exist.",
    "pay_link_inactive": "This payment link was already paid, has expired or was replaced.",
    "nothing_to_pay": "There is nothing to pay right now.",
    # admin console, data rights, disputes, feature flags
    "feature_paused": "This is paused for a short while. Please try again later.",
    "document_wrong_state": "This document was already verified or rejected.",
    "listing_suspended": "NivasGo has suspended this listing. See the reason; contact support to reinstate it.",
    "dispute_exists": "You already reported a problem with this booking; support will reply.",
    "dispute_not_found": "This report was not found or is already resolved.",
    "account_change_not_found": "This account change was not found or is already decided.",
    "account_change_waiting": "A change of this account is already waiting for the owner or a second admin.",
    "second_admin_required": "Another admin has to approve this: you asked for the change.",
    "payment_account_in_use": "This linked account belongs to another owner's business.",
    "reauth_code_required": "Confirm it's you with a code sent to your mobile.",
    "escalation_not_found": "This overdue refund was not found or is already cleared.",
    "refund_amount_invalid": "A refund is the full amount, or part of a deposit, and never more than was paid.",
    "gateway_rule_not_found": "This online payment rule was not found or has already ended.",
    "gateway_rule_exists": "A rule for this place, owner and payment type is already active. End it first.",
    "deposit_not_paid_online": ("This deposit was not paid online, so it can't be refunded online. "
                                "Record how you returned it."),
    "data_request_exists": "You already asked for erasure; we will reply within 30 days.",
    "data_request_not_found": "This data request was not found or is already closed.",
    "data_request_closed": "This data request is already closed; record a new one.",
    "erasure_blocked": "Erasure must wait until open bookings, visits, payments or roles are closed.",
    "user_not_found": "No account with these details.",
    "flag_not_found": "Feature flag not found.",
    "test_send_unavailable": "A test message cannot be sent on this channel yet.",
    # webhooks
    "signature_invalid": "Webhook signature check failed.",
    "webhook_verification_failed": "Webhook verification challenge failed.",
}


class FieldError(BaseModel):
    loc: list[str | int]
    msg: str
    type: str


class Problem(BaseModel):
    """RFC 9457 problem details. `code` is stable; `detail` is for humans."""

    type: str
    title: str
    status: int
    code: str
    detail: str | None = None
    errors: list[FieldError] | None = None
    retry_after: int | None = None
    constraint: str | None = None  # database constraint name, when a DB rule rejected the change
    counts: dict[str, int] | None = None  # numbers only, never personal data (e.g. too_many_matches)


class ApiError(Exception):
    def __init__(self, status: int, code: str, detail: str | None = None, *, retry_after: int | None = None,
                 headers: dict[str, str] | None = None, counts: dict[str, int] | None = None):
        if code not in ERROR_CODES:
            raise ValueError(f"Unregistered error code: {code}")  # programming error
        super().__init__(detail or code)
        self.status, self.code, self.detail = status, code, detail or ERROR_CODES[code]
        self.retry_after, self.headers, self.counts = retry_after, headers or {}, counts


def problem_response(status: int, code: str, detail: str | None = None, *, errors=None,
                     retry_after: int | None = None, headers: dict[str, str] | None = None,
                     constraint: str | None = None, counts: dict[str, int] | None = None) -> JSONResponse:
    body = Problem(type=TYPE_BASE + code, title=HTTPStatus(status).phrase, status=status, code=code,
                   detail=detail, errors=errors, retry_after=retry_after, constraint=constraint, counts=counts)
    hdrs = dict(headers or {})
    if retry_after is not None:
        hdrs["Retry-After"] = str(retry_after)
    return JSONResponse(body.model_dump(exclude_none=True), status_code=status, media_type=PROBLEM_JSON,
                        headers=hdrs)


# Database constraints are the last line of defence; translate them into stable codes.
PG_ERRORS = {
    "23P01": (409, "bed_conflict"),        # exclusion violation (only stays use EXCLUDE today)
    "23505": (409, "conflict"),            # unique violation
    "23514": (422, "data_rule_violated"),  # check violation
    "23503": (422, "reference_missing"),   # FK violation
    "23001": (409, "record_immutable"),    # restrict (append-only ledger)
}

_STATUS_CODES = {401: "unauthenticated", 403: "forbidden", 404: "not_found", 405: "method_not_allowed",
                 409: "conflict", 422: "validation_failed", 429: "rate_limited"}

# Response schema for OpenAPI: every route documents the problem shape for these statuses.
PROBLEM_RESPONSES: dict[int | str, dict[str, Any]] = {
    s: {"model": Problem, "description": HTTPStatus(s).phrase}
    for s in (400, 401, 403, 404, 409, 422, 429)
}


def problem_openapi(schema: dict) -> dict:
    """FastAPI documents `model=` responses as application/json; ours are application/problem+json."""
    for item in schema.get("paths", {}).values():
        for op in item.values():
            for status, resp in op.get("responses", {}).items():
                if status[0] not in "45":
                    continue
                refs = [c.get("schema", {}).get("$ref", "") for c in resp.get("content", {}).values()]
                if any(r.endswith(("/Problem", "/HTTPValidationError")) for r in refs):
                    resp["content"] = {PROBLEM_JSON: {"schema": {"$ref": "#/components/schemas/Problem"}}}
    # FastAPI's default 422 model is replaced by Problem everywhere.
    for name in ("HTTPValidationError", "ValidationError"):
        schema.get("components", {}).get("schemas", {}).pop(name, None)
    return schema


def _forbidden_event(request: Request, code: str) -> None:
    """Every 403 is a security event (the route template, never the URL with its values)."""
    from app.auth import client_ip  # app.auth imports this module
    from app.security.events import security_event

    route = getattr(request.scope.get("route"), "path", None)
    if route and request.url.path.startswith("/v1/") and not route.startswith("/v1/"):
        route = "/v1" + route  # the route of an included router lacks the /v1 prefix
    authority = bool(route and route.startswith("/v1/authority"))
    security_event("authority_access_denied" if authority else "forbidden",
                   user_id=getattr(request.state, "user_id", None), ip=client_ip(request), error=code,
                   method=request.method, route=route)


def install(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def api_error(request: Request, exc: ApiError):
        if exc.status == 403:
            _forbidden_event(request, exc.code)
        return problem_response(exc.status, exc.code, exc.detail, retry_after=exc.retry_after, headers=exc.headers,
                                counts=exc.counts)

    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, exc: RequestValidationError):
        # Echo locations and messages only, never the submitted values (may contain personal data).
        errors = [{"loc": list(e.get("loc", ())), "msg": e.get("msg"), "type": e.get("type")} for e in exc.errors()]
        return problem_response(422, "validation_failed", ERROR_CODES["validation_failed"], errors=errors)

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_: Request, exc: StarletteHTTPException):
        code = _STATUS_CODES.get(exc.status_code, "internal_error" if exc.status_code >= 500 else "conflict")
        return problem_response(exc.status_code, code, ERROR_CODES[code], headers=getattr(exc, "headers", None))

    @app.exception_handler(psycopg.errors.IntegrityError)
    async def integrity_error(_: Request, exc: psycopg.errors.IntegrityError):
        status, code = PG_ERRORS.get(exc.sqlstate or "", (400, "data_rule_violated"))
        # The constraint name is safe and useful to clients; the message (may echo values) is not.
        constraint = getattr(exc.diag, "constraint_name", None)
        return problem_response(status, code, ERROR_CODES[code], constraint=constraint)

    @app.exception_handler(psycopg_pool.PoolTimeout)
    async def pool_timeout(_: Request, exc: psycopg_pool.PoolTimeout):
        # The pool stayed full for DB_POOL_TIMEOUT_SECONDS (app/db.py logs the ops_event that alarms on it).
        return problem_response(503, "service_busy", ERROR_CODES["service_busy"], retry_after=5)

    @app.exception_handler(Exception)
    async def unexpected(_: Request, exc: Exception):
        log.exception("unhandled error: %s", type(exc).__name__)
        return problem_response(500, "internal_error", ERROR_CODES["internal_error"])
