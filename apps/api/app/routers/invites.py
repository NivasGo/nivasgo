"""Invite links (docs/adr/0036 §7): a resident or a warden/staff member joins the app from a one-time link.

The owner (or a warden, for residents) taps "Invite to app"; NivasGo makes a link + QR and the owner shares it
from their own WhatsApp. NivasGo sends nothing. The token is 32 random bytes, shown once; only its SHA-256 is
stored. 7 days, single use, revocable, one live invite per person (a new one revokes the old).

Accepting needs an email + password account: a resident invite sets residents.user_id (the record is then that
account's, app/resident_accounts.py); a team invite creates the warden/staff grant it carries. A resident whose consent
is pending (moved in without a code or a paper form, migration 084) agrees to the privacy notice on the link first;
accepting records it (method invite_link, the notice version and the time).
"""
import hashlib
import secrets
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from app import consent, plan_limits
from app.auth import CurrentUser, active_operator, audit, client_ip, load_stay, require, require_authenticated
from app.config import settings
from app.db import get_conn
from app.errors import ApiError
from app.languages import Language
from app.security import ratelimit

router = APIRouter(tags=["users"])

INVITE_DAYS = 7
TeamRole = Literal["warden", "staff"]


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _new_token() -> tuple[str, str]:
    token = secrets.token_urlsafe(32)
    return token, token_hash(token)


def _url(token: str) -> str:
    return f"{settings.web_base_url}/i/{token}"


class InviteCreated(BaseModel):
    """The link is shown once: NivasGo keeps only a hash and can never show it again."""
    url: str = Field(description="https://<site>/i/<token>; share it only with the person it is for")
    expires_at: datetime


class InviteState(BaseModel):
    status: Literal["invited", "expired"]
    created_at: datetime
    expires_at: datetime


class ResidentInvite(BaseModel):
    """Whether the resident uses the app, and their live invite (no link: it is shown only when made)."""
    on_app: bool = Field(description="An account holds this resident record (invite accepted, or a verified "
                                     "mobile from before invites)")
    linked: bool = Field(description="An account holds it through an invite (or the booking it moved in from): "
                                     "Unlink from app can undo that")
    invite: InviteState | None


class TeamInviteIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    phone: str = Field(pattern=r"^\+91[6-9]\d{9}$", description="Their mobile, as a contact (not used to sign in)")
    role: TeamRole
    staff_member_id: UUID | None = Field(default=None, description="The person on the payroll (Staff) this login "
                                                                   "is for, if any: linked when they accept")


class TeamInvite(BaseModel):
    id: UUID
    name: str
    role: TeamRole
    phone_last4: str
    status: Literal["invited", "expired", "revoked"]
    created_at: datetime
    expires_at: datetime


class TeamInviteCreated(InviteCreated):
    invite: TeamInvite


class InvitePreview(BaseModel):
    """What the link page may show: never a name, a phone or an id. Unknown, expired, used and revoked links all
    answer {"status": "unavailable"} with nothing else, so a link can't be probed."""
    status: Literal["active", "unavailable"]
    kind: Literal["resident", "team"] | None = None
    role: TeamRole | None = None
    property_name: str | None = Field(default=None, description="The property's public name")
    expires_at: datetime | None = None
    consent_needed: bool = Field(default=False, description="Resident invite whose consent is pending: the page shows "
                                                            "the privacy notice summary and an explicit \"I agree\"")
    notice_version: str | None = Field(default=None, description="The privacy notice version to agree to")


class InviteAcceptIn(BaseModel):
    agree_to_privacy_notice: bool = Field(
        default=False, description="The resident agreed to the privacy notice on the link (needed when consent_needed)")
    language: Language = Field(default="en", description="The language the notice was shown in on the link")


class InviteAccepted(BaseModel):
    kind: Literal["resident", "team"]
    role: TeamRole | None = None
    property_name: str | None = None


def _status(row: dict) -> str:
    if row["revoked_at"] is not None:
        return "revoked"
    return "expired" if row["expires_at"] <= datetime.now(UTC) else "invited"


def _team_out(row: dict) -> dict:
    return {"id": row["id"], "name": row["name"], "role": str(row["role"]), "phone_last4": row["phone"][-4:],
            "status": _status(row), "created_at": row["created_at"], "expires_at": row["expires_at"]}


def _serialize(conn: psycopg.Connection, key: str) -> None:
    """Two "Invite to app" taps at once for the same person queue here (revoke the old link, then insert), so neither
    deadlocks on the one-live index; the lock ends with the transaction."""
    conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (key,))


def _insert(conn: psycopg.Connection, user: CurrentUser, operator_id: UUID, **cols) -> tuple[dict, str]:
    token, digest = _new_token()
    names = ["operator_id", "token_hash", "created_by", *cols]
    try:
        row = conn.execute(  # the column names are ours (keyword arguments of this module), never input
            f"""INSERT INTO invites ({', '.join(names)}, expires_at)
                VALUES ({', '.join(['%s'] * len(names))}, now() + make_interval(days => %s)) RETURNING *""",
            (operator_id, digest, user.id, *cols.values(), INVITE_DAYS)).fetchone()
    except psycopg.errors.UniqueViolation as e:  # two "Invite to app" at once: the one-live index keeps one
        raise ApiError(409, "invite_conflict") from e
    return row, token


# --- residents ----------------------------------------------------------------------------------------------------

def _resident_of(conn: psycopg.Connection, stay: dict) -> dict:
    res = conn.execute("""SELECT id, user_id, anonymized_at, consent_method,
                                 EXISTS (SELECT 1 FROM resident_accounts ra WHERE ra.resident_id = residents.id)
                                     AS on_app
                          FROM residents WHERE id = %s""", (stay["resident_id"],)).fetchone()
    if res["anonymized_at"] is not None:
        raise ApiError(404, "stay_not_found")
    return res


def _resident_state(conn: psycopg.Connection, res: dict) -> dict:
    live = conn.execute("""SELECT * FROM invites WHERE resident_id = %s AND kind = 'resident'
                           AND used_at IS NULL AND revoked_at IS NULL""", (res["id"],)).fetchone()
    return {"on_app": res["on_app"], "linked": res["user_id"] is not None,
            "invite": {"status": _status(live), "created_at": live["created_at"],
                       "expires_at": live["expires_at"]} if live else None}


@router.get("/stays/{stay_id}/resident-invite", response_model=ResidentInvite)
def get_resident_invite(stay_id: UUID, user: CurrentUser = Depends(require("residents.read")),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Is the resident on the app, and is an invite waiting (Invited / expired)?"""
    return _resident_state(conn, _resident_of(conn, load_stay(conn, user, stay_id)))


@router.post("/stays/{stay_id}/resident-invite", status_code=201, response_model=InviteCreated)
def create_resident_invite(stay_id: UUID, user: CurrentUser = Depends(require("residents.manage")),
                           conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """"Invite to app": a one-time link for the resident (7 days). Any earlier invite for them stops working.
    409 resident_on_app when an account already accepted an invite for this resident, unless their consent is still
    pending (e.g. they moved in from a booking): the link then asks the same account for it."""
    stay = load_stay(conn, user, stay_id)
    res = _resident_of(conn, stay)
    if res["user_id"] is not None and res["consent_method"] != "pending":
        raise ApiError(409, "resident_on_app")
    _serialize(conn, f"invite:resident:{res['id']}")
    conn.execute("""UPDATE invites SET revoked_at = now() WHERE resident_id = %s AND kind = 'resident'
                    AND used_at IS NULL AND revoked_at IS NULL""", (res["id"],))
    row, token = _insert(conn, user, stay["operator_id"], kind="resident", resident_id=res["id"])
    audit(conn, user.id, "invite.create", "invite", str(row["id"]),
          {"kind": "resident", "resident_id": str(res["id"]), "stay_id": str(stay_id)})
    return {"url": _url(token), "expires_at": row["expires_at"]}


@router.post("/stays/{stay_id}/resident-invite/revoke", response_model=ResidentInvite)
def revoke_resident_invite(stay_id: UUID, user: CurrentUser = Depends(require("residents.manage")),
                           conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The resident's waiting invite stops working. 404 invite_not_found when none is waiting."""
    res = _resident_of(conn, load_stay(conn, user, stay_id))
    row = conn.execute("""UPDATE invites SET revoked_at = now() WHERE resident_id = %s AND kind = 'resident'
                          AND used_at IS NULL AND revoked_at IS NULL RETURNING id""", (res["id"],)).fetchone()
    if row is None:
        raise ApiError(404, "invite_not_found")
    audit(conn, user.id, "invite.revoke", "invite", str(row["id"]), {"kind": "resident"})
    return _resident_state(conn, res)


@router.post("/stays/{stay_id}/resident-invite/unlink", response_model=ResidentInvite)
def unlink_resident(stay_id: UUID, user: CurrentUser = Depends(require("residents.manage")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Unlink from app: the account that accepted the resident's invite (or booked the stay) no longer holds the
    record, e.g. the wrong person opened the link. A new invite can then be made. 409 resident_not_linked when no
    account holds it that way."""
    stay = load_stay(conn, user, stay_id)
    res = _resident_of(conn, stay)
    if res["user_id"] is None:
        raise ApiError(409, "resident_not_linked")
    conn.execute("UPDATE residents SET user_id = NULL WHERE id = %s", (res["id"],))
    audit(conn, user.id, "invite.unlink", "resident", str(res["id"]),
          {"stay_id": str(stay_id), "user_id": str(res["user_id"])})
    return _resident_state(conn, _resident_of(conn, stay))


# --- team (wardens and staff) ---------------------------------------------------------------------------------------

@router.get("/team-invites", response_model=list[TeamInvite])
def list_team_invites(user: CurrentUser = Depends(require("team.manage")),
                      conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Wardens and staff invited but not joined yet (Invited, or expired: make a new link)."""
    rows = conn.execute("""SELECT * FROM invites WHERE operator_id = %s AND kind = 'team'
                           AND used_at IS NULL AND revoked_at IS NULL ORDER BY created_at""",
                        (active_operator(user),)).fetchall()
    return [_team_out(r) for r in rows]


@router.post("/team-invites", status_code=201, response_model=TeamInviteCreated)
def create_team_invite(body: TeamInviteIn, user: CurrentUser = Depends(require("team.manage")),
                       conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Add a warden or staff member by name + mobile: a one-time link (7 days) that gives them the role when they
    accept it with their own email + password. A new invite to the same mobile replaces the old one. Counts
    against the plan's warden and staff limit together with the other waiting invites (409 plan_limit_team)."""
    operator_id = active_operator(user)
    name = " ".join(body.name.split())
    if not name:
        raise ApiError(422, "validation_failed", "name: required")
    if body.staff_member_id is not None and not conn.execute(
            "SELECT 1 FROM staff_members WHERE id = %s AND operator_id = %s",
            (body.staff_member_id, operator_id)).fetchone():
        raise ApiError(404, "staff_member_not_found")
    _serialize(conn, f"invite:team:{operator_id}:{body.phone}")
    conn.execute("""UPDATE invites SET revoked_at = now() WHERE operator_id = %s AND phone = %s AND kind = 'team'
                    AND used_at IS NULL AND revoked_at IS NULL""", (operator_id, body.phone))
    waiting = conn.execute("""SELECT count(*) AS n FROM invites WHERE operator_id = %s AND kind = 'team'
                              AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now()""",
                           (operator_id,)).fetchone()["n"]
    plan_limits.check_addition(conn, operator_id, "team", adding=1 + waiting)
    row, token = _insert(conn, user, operator_id, kind="team", role=body.role, name=name, phone=body.phone,
                         staff_member_id=body.staff_member_id)
    audit(conn, user.id, "invite.create", "invite", str(row["id"]),
          {"kind": "team", "role": body.role, "operator_id": str(operator_id),
           "staff_member_id": str(body.staff_member_id or "")})
    return {"url": _url(token), "expires_at": row["expires_at"], "invite": _team_out(row)}


@router.post("/team-invites/{invite_id}/revoke", response_model=TeamInvite)
def revoke_team_invite(invite_id: UUID, user: CurrentUser = Depends(require("team.manage")),
                       conn: psycopg.Connection = Depends(get_conn, scope="function")):
    row = conn.execute("""UPDATE invites SET revoked_at = now() WHERE id = %s AND kind = 'team'
                          AND operator_id = %s AND used_at IS NULL AND revoked_at IS NULL RETURNING *""",
                       (invite_id, active_operator(user))).fetchone()
    if row is None:
        raise ApiError(404, "invite_not_found")
    audit(conn, user.id, "invite.revoke", "invite", str(invite_id), {"kind": "team"})
    return _team_out(row)


# --- the link (public preview; accept when signed in) ---------------------------------------------------------------

def _property_name(conn: psycopg.Connection, inv: dict) -> str | None:
    """The property the invite is about: the resident's latest stay, the staff member's property, or the
    operator's first property."""
    if inv["kind"] == "resident":
        sql = """SELECT p.name FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
                 JOIN properties p ON p.id = r.property_id WHERE s.resident_id = %s
                 ORDER BY s.move_in_date DESC LIMIT 1"""
        arg = inv["resident_id"]
    elif inv["staff_member_id"] is not None:
        sql = "SELECT p.name FROM staff_members m JOIN properties p ON p.id = m.property_id WHERE m.id = %s"
        arg = inv["staff_member_id"]
    else:
        sql = "SELECT name FROM properties WHERE operator_id = %s ORDER BY created_at LIMIT 1"
        arg = inv["operator_id"]
    row = conn.execute(sql, (arg,)).fetchone()
    return row["name"] if row else None


def _live(conn: psycopg.Connection, token: str, *, lock: bool = False) -> dict | None:
    if not 32 <= len(token) <= 64:
        return None
    inv = conn.execute(f"""SELECT i.*, res.anonymized_at, res.consent_method FROM invites i
                           LEFT JOIN residents res ON res.id = i.resident_id
                           WHERE i.token_hash = %s {'FOR UPDATE OF i' if lock else ''}""",
                       (token_hash(token),)).fetchone()
    if (inv is None or inv["used_at"] is not None or inv["revoked_at"] is not None
            or inv["expires_at"] <= datetime.now(UTC) or inv["anonymized_at"] is not None):
        return None
    return inv


@router.get("/invite-links/{token}", response_model=InvitePreview)
def get_invite_link(token: str, request: Request, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The link page: the property's public name and what accepting gives. Rate-limited per IP."""
    ratelimit.hit(conn, "invite_preview", client_ip(request), (30, 600))
    inv = _live(conn, token)
    if inv is None:
        return {"status": "unavailable"}
    needed = inv["kind"] == "resident" and inv["consent_method"] == "pending"
    return {"status": "active", "kind": inv["kind"], "role": str(inv["role"]) if inv["role"] else None,
            "property_name": _property_name(conn, inv), "expires_at": inv["expires_at"], "consent_needed": needed,
            "notice_version": settings.privacy_notice_version if needed else None}


@router.post("/invite-links/{token}/accept", response_model=InviteAccepted)
def accept_invite(token: str, request: Request, body: InviteAcceptIn | None = None,
                  user: CurrentUser = Depends(require_authenticated),
                  conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Accept the invite with the signed-in account (it needs an email and a password). A resident invite makes
    the resident record this account's; a team invite gives the warden or staff role. Single use: 404
    invite_not_found once used, revoked or expired (the same answer as an unknown link). 409
    invite_resident_taken when another account already holds the resident record; 409 invite_already_on_team
    when this account already works for that operator. A resident whose consent is pending must agree to the privacy
    notice (agree_to_privacy_notice; 422 invite_consent_required otherwise); that records their consent."""
    ratelimit.hit(conn, "invite_accept", client_ip(request), (20, 600))
    me = conn.execute("SELECT email, password_hash IS NOT NULL AS has_password FROM users WHERE id = %s",
                      (user.id,)).fetchone()
    if not me["email"] or not me["has_password"]:
        raise ApiError(403, "invite_needs_email_account")
    inv = _live(conn, token, lock=True)
    if inv is None:
        raise ApiError(404, "invite_not_found")
    detail: dict = {"kind": inv["kind"], "user_id": str(user.id)}
    if inv["kind"] == "resident":
        # Someone who works for this owner can't take one of their residents' records (an owner or warden testing
        # the link on their own phone, say): the record would show under the wrong account.
        if conn.execute("SELECT 1 FROM role_grants WHERE user_id = %s AND operator_id = %s AND revoked_at IS NULL",
                        (user.id, inv["operator_id"])).fetchone():
            raise ApiError(409, "invite_works_here")
        res = conn.execute("SELECT user_id, consent_method FROM residents WHERE id = %s FOR UPDATE",
                           (inv["resident_id"],)).fetchone()
        if res["user_id"] is not None and res["user_id"] != user.id:
            raise ApiError(409, "invite_resident_taken")
        if res["consent_method"] == "pending" and not (body and body.agree_to_privacy_notice):
            raise ApiError(422, "invite_consent_required")
        conn.execute("UPDATE residents SET user_id = %s WHERE id = %s", (user.id, inv["resident_id"]))
        detail["resident_id"] = str(inv["resident_id"])
        if res["consent_method"] == "pending":
            consent.record(conn, inv["resident_id"], method="invite_link", actor_id=user.id,
                           language=body.language if body else "en")
            detail["consent"] = "invite_link"
    else:
        if conn.execute("SELECT 1 FROM role_grants WHERE user_id = %s AND operator_id = %s AND revoked_at IS NULL",
                        (user.id, inv["operator_id"])).fetchone():
            raise ApiError(409, "invite_already_on_team")
        plan_limits.check_addition(conn, inv["operator_id"], "team")
        grant = conn.execute("""INSERT INTO role_grants (user_id, role, operator_id, granted_by)
                                VALUES (%s, %s, %s, %s) RETURNING id""",
                             (user.id, inv["role"], inv["operator_id"], inv["created_by"])).fetchone()
        detail |= {"grant_id": str(grant["id"]), "role": str(inv["role"]), "operator_id": str(inv["operator_id"])}
        if inv["staff_member_id"] is not None:
            linked = conn.execute("""UPDATE staff_members SET user_id = %s, updated_at = now()
                                     WHERE id = %s AND user_id IS NULL RETURNING id""",
                                  (user.id, inv["staff_member_id"])).fetchone()
            if linked:
                detail["staff_member_id"] = str(inv["staff_member_id"])
    conn.execute("UPDATE invites SET used_at = now(), used_by = %s WHERE id = %s", (user.id, inv["id"]))
    audit(conn, user.id, "invite.accept", "invite", str(inv["id"]), detail)
    return {"kind": inv["kind"], "role": str(inv["role"]) if inv["role"] else None,
            "property_name": _property_name(conn, inv)}
