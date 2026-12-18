"""Guest requests: Schedule visit / Request to book without an account (docs/adr/0036 §6).

The guest gives name, email and mobile with the request. Nothing reaches the owner yet: the request is held in
`guest_requests` and a link (32 random bytes, only its SHA-256 stored, 24 hours, one use) is emailed to the guest.
Opening it (POST /guest/confirm) proves the inbox: the account for that email is found, or created with the email
verified and the mobile as an unverified contact, and the request is made as that account through the same code
as a signed-in request (app/requests.py). The answer to the form is the same whether or not the email has an
account, and the link logs nobody in (an account without a password sets one with "Forgot password?").
"""
import hashlib
import secrets
from datetime import datetime
from typing import Literal

import psycopg
from fastapi import APIRouter, Depends, Request
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field

from app import accounts
from app import requests as rq
from app.auth import audit, client_ip
from app.config import settings
from app.db import get_conn
from app.errors import ApiError
from app.flags import require_flag
from app.integrations import turnstile
from app.languages import Language
from app.notifications import notify
from app.routers.auth import EMAIL_PATTERN, Phone
from app.routers.requests import BookingIn, VisitIn
from app.security import ratelimit
from app.security.events import security_event

router = APIRouter(prefix="/guest", tags=["requests"])

LINK_TTL_SECONDS = 24 * 3600
PER_EMAIL = (3, 3600)


class GuestDetails(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    email: str = Field(pattern=EMAIL_PATTERN, max_length=254, description="The confirm link goes here")
    phone: str = Phone
    accept_terms: bool = Field(description="Must be true: accepts the current terms of use and privacy notice")
    language: Language = "en"
    client: Literal["web", "mobile"] = "web"
    turnstile_token: str | None = Field(default=None, max_length=2048,
                                        description="Cloudflare Turnstile token; required from web and admin")


class GuestVisitIn(VisitIn):
    guest: GuestDetails


class GuestBookingIn(BookingIn):
    guest: GuestDetails


class GuestRequestHeld(BaseModel):
    """Same answer whether or not the email has an account."""

    status: Literal["check_email"]
    expires_at: datetime = Field(description="The emailed link works until then (24 hours)")


class GuestConfirmIn(BaseModel):
    token: str = Field(min_length=20, max_length=100)


class GuestConfirmed(BaseModel):
    kind: Literal["visit", "booking"]
    ref: str = Field(description="Readable reference of the request (VS- or BK-), never used to open anything")
    property_name: str
    has_password: bool = Field(description="False: the account was just made from this request; \"Forgot "
                                           "password?\" sets a password to follow it in Bookings & visits")


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _hold(conn: psycopg.Connection, kind: str, property_id, guest: GuestDetails, details: dict,
          ip: str) -> GuestRequestHeld:
    if not guest.accept_terms:
        raise ApiError(422, "terms_not_accepted")
    turnstile.check_auth(guest.turnstile_token, ip, guest.client)
    email = guest.email.strip().lower()
    name = " ".join(guest.name.split())
    if len(name) < 2:
        raise ApiError(422, "validation_failed", "Give your name")
    ratelimit.hit(conn, "guest_request_ip", ip, settings.otp_request_per_ip)
    ratelimit.hit(conn, "guest_request_email", email, PER_EMAIL)
    p = rq.listed_property(conn, property_id)  # 404 for a listing that is not live: same for everyone
    token = secrets.token_urlsafe(32)
    row = conn.execute(
        """INSERT INTO guest_requests (kind, property_id, name, email, phone, language, details, terms_version,
                                       privacy_version, token_hash, expires_at)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now() + make_interval(secs => %s))
           RETURNING id, expires_at""",
        (kind, p["id"], name, email, guest.phone, guest.language, Jsonb(details), settings.terms_version,
         settings.privacy_notice_version, _hash(token), LINK_TTL_SECONDS)).fetchone()
    owner = conn.execute("SELECT id, language FROM users WHERE email = %s", (email,)).fetchone()
    notify(conn, event_key=f"guest.{kind}_confirm", channels=["email_ses"],
           language=owner["language"] if owner else guest.language,
           variables={"property": p["name"], "link": f"{settings.web_base_url}/guest/confirm?token={token}"},
           to_email=email, user_id=owner["id"] if owner else None,
           dedupe_key=f"guest_request:{row['id']}")
    return GuestRequestHeld(status="check_email", expires_at=row["expires_at"])


@router.post("/visits", status_code=202, response_model=GuestRequestHeld)
def request_visit_as_guest(body: GuestVisitIn, request: Request,
                           conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Schedule visit without an account: held until the guest opens the link emailed to them (24 hours). The
    time is checked now and again when the link is opened. Rate limited per IP and per email."""
    require_flag(conn, "bookings.requests")
    p = rq.listed_property(conn, body.property_id)
    rq.check_slot(conn, p["id"], body.slot_at)
    if body.mode == "video" and not p["video_visits"]:
        raise ApiError(422, "video_visit_unavailable")
    details = {"slot_at": body.slot_at.isoformat(), "mode": body.mode, "note": body.note}
    return _hold(conn, "visit", body.property_id, body.guest, details, client_ip(request))


@router.post("/bookings", status_code=202, response_model=GuestRequestHeld)
def request_booking_as_guest(body: GuestBookingIn, request: Request,
                             conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Request to book without an account: held until the guest opens the link emailed to them (24 hours). The
    room type and dates are checked when the link is opened. Rate limited per IP and per email."""
    require_flag(conn, "bookings.requests")
    if not body.share_consent:
        raise ApiError(422, "consent_to_share_required")
    details = body.model_dump(mode="json", exclude={"guest", "property_id"})
    return _hold(conn, "booking", body.property_id, body.guest, details, client_ip(request))


class _Tenant:
    """The account a confirmed guest request is made for (what app/requests.py reads of a signed-in user)."""

    def __init__(self, user_id, name: str):
        self.id = user_id
        self.name = name


@router.post("/confirm", response_model=GuestConfirmed)
def confirm_guest_request(body: GuestConfirmIn, request: Request,
                          conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The link from the guest's email: one use, 24 hours (401 link_invalid otherwise). Verifies the email, finds
    or creates its account (one that never verified this email is taken over by the inbox, as in a reset), and
    sends the request to the owner as that account (the same checks as a signed-in request: 409
    request_already_open, 409 bed_not_available, 422 for a time no longer open...). Logs nobody in."""
    ip = client_ip(request)
    ratelimit.hit(conn, "otp_verify_ip", ip, settings.otp_verify_per_ip)
    g = conn.execute("""SELECT * FROM guest_requests WHERE token_hash = %s AND confirmed_at IS NULL
                        AND expires_at > now() FOR UPDATE""", (_hash(body.token),)).fetchone()
    if not g:
        conn.commit()
        security_event("link_invalid", ip=ip, purpose="guest_request")
        raise ApiError(401, "link_invalid")
    require_flag(conn, "bookings.requests")
    user = conn.execute("SELECT id, name, email_verified_at, password_hash IS NOT NULL AS has_password, active "
                        "FROM users WHERE email = %s FOR UPDATE", (g["email"],)).fetchone()
    if user is None:
        user = conn.execute(
            """INSERT INTO users (phone, name, language, email, email_verified_at, terms_version, terms_accepted_at,
                                  privacy_version, privacy_accepted_at)
               VALUES (%s, %s, %s, %s, now(), %s, %s, %s, %s)
               RETURNING id, name, email_verified_at, false AS has_password, active""",
            (g["phone"], g["name"], g["language"], g["email"], g["terms_version"], g["created_at"],
             g["privacy_version"], g["created_at"])).fetchone()
        conn.execute("INSERT INTO role_grants (user_id, role) VALUES (%s, 'tenant')", (user["id"],))
        audit(conn, user["id"], "account.created", "user", str(user["id"]),
              {"via": "guest_link", "terms_version": g["terms_version"], "privacy_version": g["privacy_version"],
               "email_verified": True})
    elif not user["active"]:
        raise ApiError(403, "forbidden", "Account disabled")
    elif user["email_verified_at"] is None:
        # Someone signed up with this address but never proved it; whoever opened this link did. The account may
        # be an attacker's pre-registration, so the inbox takes it over as in a reset (password cleared, sessions
        # ended, a set-password link emailed) and the request carries the guest's own name and mobile.
        accounts.claim_by_inbox(conn, user["id"], g["email"], via="guest_link")
        conn.execute("UPDATE users SET name = %s, phone = %s WHERE id = %s", (g["name"], g["phone"], user["id"]))
        user = user | {"name": g["name"], "has_password": False}
    # The request goes out under the name the guest typed on it; an existing verified account keeps its own name.
    tenant = _Tenant(user["id"], user["name"] or g["name"])
    if not user["name"]:
        conn.execute("UPDATE users SET name = %s WHERE id = %s", (g["name"], user["id"]))
    d = g["details"]
    if g["kind"] == "visit":
        made = rq.request_visit(conn, tenant, rq.VisitRequest(g["property_id"], datetime.fromisoformat(d["slot_at"]),
                                                              d["mode"], d["note"]))
        conn.execute("UPDATE guest_requests SET confirmed_at = now(), user_id = %s, visit_id = %s WHERE id = %s",
                     (user["id"], made["id"], g["id"]))
    else:
        b = BookingIn.model_validate(d | {"property_id": str(g["property_id"])})
        made = rq.request_booking(conn, tenant, rq.BookingRequest(
            g["property_id"], b.sharing, b.ac, b.attached_bath, b.move_in_date, b.stay_months, b.note, b.occupation,
            b.employer_or_institute, g["name"], b.rent_paise))
        conn.execute("UPDATE guest_requests SET confirmed_at = now(), user_id = %s, booking_id = %s WHERE id = %s",
                     (user["id"], made["id"], g["id"]))
    audit(conn, user["id"], "guest_request.confirm", g["kind"], str(made["id"]), {"guest_request": str(g["id"])})
    name = conn.execute("SELECT name FROM properties WHERE id = %s", (g["property_id"],)).fetchone()["name"]
    return GuestConfirmed(kind=g["kind"], ref=made["ref"], property_name=name, has_password=user["has_password"])
