"""Visits and booking requests (Phase 4): the rules in one place, used by the HTTP routers and
the expiry job.

- Status changes are validated by the database (request_transitions + triggers); this module only
  chooses which change to make and records who made it (`SET LOCAL nivasgo.actor`).
- Bed holds go through bed_holds -> bed_claims (one exclusion constraint with stays).
- Reveal rules: the tenant sees the street address and the PG's phone only once a visit is
  confirmed or a booking accepted; the owner sees the tenant's phone only then too.
- Every transition notifies the other side through notify() (SMS -> WhatsApp -> email).
"""
import logging
import secrets
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

import psycopg

from app import clock
from app.config import settings
from app.errors import ApiError
from app.notifications.quick_reply import parse_quick_reply, quick_reply_token, request_console_link  # noqa: F401
from app.notifications.service import notify

log = logging.getLogger(__name__)
IST = ZoneInfo("Asia/Kolkata")

OPEN_VISIT = ("requested", "confirmed", "new_time_proposed")
OPEN_BOOKING = ("requested", "accepted", "confirmed")
VISIT_REVEALS = ("confirmed", "completed")
BOOKING_REVEALS = ("accepted", "confirmed", "moved_in")
DEFAULT_HOURS = [(time(10, 0), time(13, 0)), (time(17, 0), time(20, 0))]  # when an owner set none
SLOT_MINUTES = 30
VISIT_DAYS_AHEAD = 7
DECLINE_PRESETS = ("bed_taken", "dates_dont_work", "visit_first")


def set_actor(conn: psycopg.Connection, user_id: UUID | None) -> None:
    """Who is acting, for the request_events rows written by the status triggers."""
    conn.execute("SELECT set_config('nivasgo.actor', %s, true)", (str(user_id) if user_id else "",))


def now_ist() -> datetime:
    return datetime.now(IST)


# --- visiting hours -------------------------------------------------------------------------------

def visit_slots(conn: psycopg.Connection, property_id: UUID, *, now: datetime | None = None) -> list[datetime]:
    """Bookable visit times for the next 7 days: owner's hours (or defaults), every 30 minutes,
    at least 2 hours from now."""
    now = (now or now_ist()).astimezone(IST)
    rows = conn.execute("SELECT weekday, starts, ends FROM property_visit_hours WHERE property_id = %s",
                        (property_id,)).fetchall()
    hours: dict[int, list[tuple[time, time]]] = {}
    for r in rows:
        hours.setdefault(r["weekday"], []).append((r["starts"], r["ends"]))
    earliest = now + timedelta(hours=2)
    out = []
    for d in range(VISIT_DAYS_AHEAD + 1):
        day = (now + timedelta(days=d)).date()
        for starts, ends in hours.get(day.isoweekday(), DEFAULT_HOURS if not rows else []):
            t = datetime.combine(day, starts, tzinfo=IST)
            end = datetime.combine(day, ends, tzinfo=IST)
            while t + timedelta(minutes=SLOT_MINUTES) <= end:
                if t >= earliest:
                    out.append(t)
                t += timedelta(minutes=SLOT_MINUTES)
    return sorted(out)


def check_slot(conn: psycopg.Connection, property_id: UUID, slot_at: datetime) -> datetime:
    slot = slot_at.astimezone(IST)
    if slot not in visit_slots(conn, property_id):
        raise ApiError(422, "slot_unavailable")
    return slot


# --- loading with scoping ------------------------------------------------------------------------

def listed_property(conn: psycopg.Connection, property_id: UUID) -> dict:
    row = conn.execute("SELECT p.*, o.phone AS operator_phone FROM properties p "
                       "JOIN operators o ON o.id = p.operator_id WHERE p.id = %s AND p.listed",
                       (property_id,)).fetchone()
    if not row:
        raise ApiError(404, "listing_not_found")
    return row


def _open_count(conn: psycopg.Connection, tenant_id: UUID) -> int:
    return conn.execute(
        """SELECT (SELECT count(*) FROM visits WHERE tenant_user_id = %(u)s AND status = ANY(%(v)s::visit_status[]))
                + (SELECT count(*) FROM bookings WHERE tenant_user_id = %(u)s AND status = ANY(%(b)s::booking_status[]))
           AS n""", {"u": tenant_id, "v": list(OPEN_VISIT), "b": list(OPEN_BOOKING)}).fetchone()["n"]


def _check_open_limit(conn: psycopg.Connection, tenant_id: UUID) -> None:
    # Serialise per tenant so two parallel requests cannot both pass the count.
    conn.execute("SELECT pg_advisory_xact_lock(hashtext('open-requests:' || %s))", (str(tenant_id),))
    if _open_count(conn, tenant_id) >= settings.max_open_requests:
        raise ApiError(409, "too_many_open_requests")


def visit_for_tenant(conn, tenant_id: UUID, visit_id: UUID, *, lock: bool = False) -> dict:
    row = conn.execute("SELECT * FROM visits WHERE id = %s AND tenant_user_id = %s" + (" FOR UPDATE" if lock else ""),
                       (visit_id, tenant_id)).fetchone()
    if not row:
        raise ApiError(404, "request_not_found")
    return row


def booking_for_tenant(conn, tenant_id: UUID, booking_id: UUID, *, lock: bool = False) -> dict:
    row = conn.execute("SELECT * FROM bookings WHERE id = %s AND tenant_user_id = %s"
                       + (" FOR UPDATE" if lock else ""), (booking_id, tenant_id)).fetchone()
    if not row:
        raise ApiError(404, "request_not_found")
    return row


def visit_for_operator(conn, operator_ids: tuple[UUID, ...], visit_id: UUID, *, lock: bool = False) -> dict:
    row = conn.execute(
        "SELECT v.* FROM visits v JOIN properties p ON p.id = v.property_id WHERE v.id = %s "
        "AND p.operator_id = ANY(%s)" + (" FOR UPDATE OF v" if lock else ""),
        (visit_id, list(operator_ids))).fetchone()
    if not row:
        raise ApiError(404, "request_not_found")
    return row


def booking_for_operator(conn, operator_ids: tuple[UUID, ...], booking_id: UUID, *, lock: bool = False) -> dict:
    row = conn.execute(
        "SELECT b.* FROM bookings b JOIN properties p ON p.id = b.property_id WHERE b.id = %s "
        "AND p.operator_id = ANY(%s)" + (" FOR UPDATE OF b" if lock else ""),
        (booking_id, list(operator_ids))).fetchone()
    if not row:
        raise ApiError(404, "request_not_found")
    return row


def _require_status(row: dict, *allowed: str) -> None:
    if row["status"] not in allowed:
        raise ApiError(409, "request_wrong_state")


# --- notifications -------------------------------------------------------------------------------

def fmt_when(dt: datetime) -> str:
    """"Wed, 2 Dec, 6:00 PM" in IST (design format)."""
    d = dt.astimezone(IST)
    return f"{d:%a}, {d.day} {d:%b}, {d.hour % 12 or 12}:{d:%M} {'PM' if d.hour >= 12 else 'AM'}"


def fmt_day(d: date) -> str:
    return f"{d:%a}, {d.day} {d:%b}"


def fmt_paise(p: int) -> str:
    rupees = p // 100
    s = str(rupees)
    if len(s) > 3:  # Indian grouping: 1,38,500
        head, tail = s[:-3], s[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        s = ",".join(groups) + "," + tail
    return f"₹{s}"


Variables = dict | Callable[[str], dict]


REAL_SMS_ADAPTERS = frozenset({"msg91", "gupshup"})


def sms_available() -> bool:
    """A real SMS provider is configured. The dev "log" adapter (and the staging "mailpit" inbox) 'succeed' without
    reaching anyone, so a chain that starts with SMS would never fall through to email (docs/adr/0036)."""
    return settings.sms_adapter in REAL_SMS_ADAPTERS


def _send(conn, user_id: UUID, event_key: str, variables: Variables, *, dedupe: str,
          not_before: datetime | None = None) -> None:
    """One message to one person, in their language, SMS -> WhatsApp -> email (only a verified one: an
    address someone typed but never confirmed may not be theirs). Without a real SMS provider (sms_available) a
    verified email goes first: email -> SMS -> WhatsApp. `not_before` holds it back (Undo window).
    `variables` may be a function of the reader's language (a ready reason written in their language)."""
    u = conn.execute("""SELECT id, phone, CASE WHEN email_verified_at IS NOT NULL THEN email END AS email, language
                        FROM users WHERE id = %s AND active""", (user_id,)).fetchone()
    if not u:
        return
    if callable(variables):
        variables = variables(u["language"])
    channels = ["sms_dlt", "whatsapp"]
    if u["email"]:
        channels = channels + ["email_ses"] if sms_available() else ["email_ses"] + channels
    notify(conn, event_key=event_key, channels=channels, language=u["language"], variables=variables,
           to_phone=u["phone"], to_email=u["email"], user_id=u["id"], dedupe_key=dedupe, not_before=not_before)
    # Also a push to each phone signed in to the app (docs/adr/0024); tapping it opens the request. It is
    # in addition to the chain above, never instead: a push can be missed.
    if conn.execute("SELECT 1 FROM live_push_tokens WHERE user_id = %s", (u["id"],)).fetchone():
        # Generic lock-screen text: the only variable a push gets is the link (the screen to open).
        push_vars = {"link": variables["link"]} if "link" in variables else {}
        notify(conn, event_key=event_key, channels=["push_expo"], language=u["language"], variables=push_vars,
               user_id=u["id"], dedupe_key=f"{dedupe}:push" if dedupe else None, not_before=not_before)


def send_to_user(conn, user_id: UUID, event_key: str, variables: dict, *, dedupe: str) -> None:
    """The same delivery for messages outside visits and bookings (security notices)."""
    _send(conn, user_id, event_key, variables, dedupe=dedupe)


def request_link(ref: str) -> str:
    """Where a message about a request points (Bookings & visits, that request open). Opening it needs a
    login; the URL holds no personal data and no internal id, only the readable reference (BK-/VS-)."""
    return f"{settings.web_base_url}/bookings?ref={ref}"


OWNER_REQUESTS_LINK = "/owner/requests"
OWNER_ALERT_EVENTS = frozenset({"visit.requested", "booking.requested"})


def _operator_people(conn, property_id: UUID) -> list[UUID]:
    """Owners and wardens of the property's operator (who answer requests)."""
    return [r["user_id"] for r in conn.execute(
        """SELECT DISTINCT g.user_id FROM role_grants g JOIN properties p ON p.operator_id = g.operator_id
           JOIN users u ON u.id = g.user_id
           WHERE p.id = %s AND g.role IN ('owner', 'warden') AND g.revoked_at IS NULL AND u.active""",
        (property_id,)).fetchall()]


LINK_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no 0/O/1/I
HEX_CHARS = set("ABCDEF23456789")


def new_link_code(conn, kind: str, request_id: UUID, property_id: UUID) -> str:
    """A short opaque code for one owner alert (migration 061): 8 characters, never all hex so it can't pass for
    an id. The message carries /r/<code>; the console resolves it for that operator's owner or warden."""
    for _ in range(20):
        code = "".join(secrets.choice(LINK_ALPHABET) for _ in range(8))
        if set(code) <= HEX_CHARS:
            continue
        row = conn.execute(
            """INSERT INTO request_link_codes (code, kind, booking_id, visit_id, operator_id)
               SELECT %s, %s, %s, %s, operator_id FROM properties WHERE id = %s
               ON CONFLICT (code) DO NOTHING RETURNING code""",
            (code, kind, request_id if kind == "booking" else None, request_id if kind == "visit" else None,
             property_id)).fetchone()
        if row:
            return code
    raise RuntimeError("no free link code")


def short_link(code: str) -> str:
    return f"{settings.web_base_url.rstrip('/')}/r/{code}"


def _send_owner_request(conn, user_id: UUID, event_key: str, variables: dict, *, dedupe: str) -> None:
    """A new visit or booking request to an owner or warden (Srini, 2026-12-08): push (app signed in) + email
    (verified) + WhatsApp, each with the way to reply (the email's Accept/Decline links, WhatsApp's buttons, the
    push opening the request). SMS is the fallback only: when WhatsApp fails, or when the person has no app and no
    verified email (then WhatsApp and SMS both go, so a phone-only owner still hears of it). Nothing here acts."""
    u = conn.execute("""SELECT id, phone, CASE WHEN email_verified_at IS NOT NULL THEN email END AS email, language
                        FROM users WHERE id = %s AND active""", (user_id,)).fetchone()
    if not u:
        return
    has_app = conn.execute("SELECT 1 FROM live_push_tokens WHERE user_id = %s", (u["id"],)).fetchone() is not None
    common = dict(event_key=event_key, language=u["language"], variables=variables, user_id=u["id"])
    if has_app or u["email"]:
        notify(conn, channels=["whatsapp", "sms_dlt"], to_phone=u["phone"], dedupe_key=dedupe, **common)
    else:
        notify(conn, channels=["whatsapp"], to_phone=u["phone"], dedupe_key=dedupe, **common)
        notify(conn, channels=["sms_dlt"], to_phone=u["phone"], dedupe_key=f"{dedupe}:sms", **common)
    if u["email"]:
        notify(conn, channels=["email_ses"], to_email=u["email"], dedupe_key=f"{dedupe}:email", **common)
    if has_app:
        push = {**common, "variables": {"link": variables["link"]}}  # generic text: the link is all a push carries
        notify(conn, channels=["push_expo"], dedupe_key=f"{dedupe}:push", **push)


def tell_owners(conn, property_id: UUID, event_key: str, variables: Variables, *, dedupe: str,
                request: tuple[str, UUID] | None = None) -> None:
    for uid in _operator_people(conn, property_id):
        if event_key in OWNER_ALERT_EVENTS and request:
            # One short link per alert (SMS and push carry it): /r/<code>, see new_link_code.
            code = new_link_code(conn, request[0], request[1], property_id)
            _send_owner_request(conn, uid, event_key, {**variables, "link": short_link(code)}, dedupe=f"{dedupe}:{uid}")
        else:
            _send(conn, uid, event_key, variables, dedupe=f"{dedupe}:{uid}")


def first_name(name: str | None) -> str:
    return (name or "").strip().split(" ")[0][:40] or "-"


# --- quick replies (WhatsApp buttons, email links): app/notifications/quick_reply.py ------------------

# --- visits --------------------------------------------------------------------------------------

@dataclass
class VisitRequest:
    property_id: UUID
    slot_at: datetime
    mode: str
    note: str | None


def request_visit(conn, tenant, body: VisitRequest) -> dict:
    if not (tenant.name or "").strip():
        raise ApiError(422, "validation_failed", "Add your name to your profile first")
    p = listed_property(conn, body.property_id)
    if works_at(conn, tenant.id, p["id"]):
        raise ApiError(403, "own_property_visit")
    if body.mode == "video" and not p["video_visits"]:
        raise ApiError(422, "video_visit_unavailable")
    slot = check_slot(conn, p["id"], body.slot_at)
    _check_open_limit(conn, tenant.id)
    set_actor(conn, tenant.id)
    respond_by = min(now_ist() + timedelta(hours=settings.request_respond_hours), slot - timedelta(minutes=30))
    try:
        visit = conn.execute(
            """INSERT INTO visits (property_id, tenant_user_id, mode, slot_at, note, respond_by)
               VALUES (%s, %s, %s, %s, %s, %s) RETURNING *""",
            (p["id"], tenant.id, body.mode, slot, body.note, respond_by)).fetchone()
    except psycopg.errors.UniqueViolation as e:
        raise ApiError(409, "request_already_open") from e
    tell_owners(conn, p["id"], "visit.requested",
                {"property": p["name"], "name": first_name(tenant.name), "when": fmt_when(slot)},
                dedupe=f"visit:{visit['id']}:requested", request=("visit", visit["id"]))
    return visit


def _visit_tenant_message(conn, visit: dict, event_key: str, extra: dict) -> None:
    p = conn.execute("SELECT name FROM properties WHERE id = %s", (visit["property_id"],)).fetchone()
    _send(conn, visit["tenant_user_id"], event_key,
          {"property": p["name"], "link": request_link(visit["ref"]), **extra},
          dedupe=f"visit:{visit['id']}:{event_key}:{visit['updated_at'].timestamp()}")


def confirm_visit(conn, actor_id: UUID, visit: dict) -> dict:
    _require_status(visit, "requested")
    set_actor(conn, actor_id)
    v = conn.execute("UPDATE visits SET status = 'confirmed' WHERE id = %s RETURNING *", (visit["id"],)).fetchone()
    p = conn.execute("SELECT p.address, coalesce(p.contact_phone, o.phone) AS phone FROM properties p "
                     "JOIN operators o ON o.id = p.operator_id WHERE p.id = %s", (v["property_id"],)).fetchone()
    _visit_tenant_message(conn, v, "visit.confirmed",
                          {"when": fmt_when(v["slot_at"]), "address": p["address"], "phone": p["phone"]})
    return v


def propose_visit_time(conn, actor_id: UUID, visit: dict, slot_at: datetime) -> dict:
    _require_status(visit, "requested", "confirmed")
    slot = check_slot(conn, visit["property_id"], slot_at)
    set_actor(conn, actor_id)
    v = conn.execute("""UPDATE visits SET status = 'new_time_proposed', proposed_slot_at = %s,
                        respond_by = %s WHERE id = %s RETURNING *""",
                     (slot, slot - timedelta(minutes=30), visit["id"])).fetchone()
    _visit_tenant_message(conn, v, "visit.new_time_proposed", {"when": fmt_when(slot)})
    return v


def decline_visit(conn, actor_id: UUID, visit: dict, reason: str) -> dict:
    _require_status(visit, "requested", "new_time_proposed")
    set_actor(conn, actor_id)
    v = conn.execute("UPDATE visits SET status = 'declined', decline_reason = %s WHERE id = %s RETURNING *",
                     (reason, visit["id"])).fetchone()
    _visit_tenant_message(conn, v, "visit.declined", {"reason": reason})
    return v


def complete_visit(conn, actor_id: UUID | None, visit: dict) -> dict:
    _require_status(visit, "confirmed")
    set_actor(conn, actor_id)
    return conn.execute("UPDATE visits SET status = 'completed' WHERE id = %s RETURNING *", (visit["id"],)).fetchone()


def no_show_visit(conn, actor_id: UUID | None, visit: dict) -> dict:
    """The owner says the confirmed visit did not happen: it expires (a no show)."""
    _require_status(visit, "confirmed")
    set_actor(conn, actor_id)
    return conn.execute("UPDATE visits SET status = 'expired' WHERE id = %s RETURNING *", (visit["id"],)).fetchone()


def accept_proposed_time(conn, tenant, visit: dict) -> dict:
    _require_status(visit, "new_time_proposed")
    set_actor(conn, tenant.id)
    v = conn.execute("""UPDATE visits SET status = 'confirmed', slot_at = proposed_slot_at, proposed_slot_at = NULL
                        WHERE id = %s RETURNING *""", (visit["id"],)).fetchone()
    p = conn.execute("SELECT name FROM properties WHERE id = %s", (v["property_id"],)).fetchone()
    tell_owners(conn, v["property_id"], "visit.time_accepted",
                {"property": p["name"], "name": first_name(tenant.name), "when": fmt_when(v["slot_at"])},
                dedupe=f"visit:{v['id']}:time_accepted:{v['updated_at'].timestamp()}")
    return v


def reschedule_visit(conn, tenant, visit: dict, slot_at: datetime) -> dict:
    _require_status(visit, "new_time_proposed")
    slot = check_slot(conn, visit["property_id"], slot_at)
    set_actor(conn, tenant.id)
    respond_by = min(now_ist() + timedelta(hours=settings.request_respond_hours), slot - timedelta(minutes=30))
    v = conn.execute("""UPDATE visits SET status = 'requested', slot_at = %s, proposed_slot_at = NULL,
                        respond_by = %s WHERE id = %s RETURNING *""", (slot, respond_by, visit["id"])).fetchone()
    p = conn.execute("SELECT name FROM properties WHERE id = %s", (v["property_id"],)).fetchone()
    tell_owners(conn, v["property_id"], "visit.requested",
                {"property": p["name"], "name": first_name(tenant.name), "when": fmt_when(slot)},
                dedupe=f"visit:{v['id']}:requested:{v['updated_at'].timestamp()}", request=("visit", v["id"]))
    return v


# Ready reasons a tenant picks when cancelling (stored as a code; i18n cancel.<code> holds the same texts).
CANCEL_REASONS = {
    "found_other": ("Found another place", "వేరే చోటు దొరికింది"),
    "plans_changed": ("Plans changed", "ప్లాన్లు మారాయి"),
    "too_far": ("Too far from office or college", "ఆఫీసు లేదా కళాశాలకు చాలా దూరం"),
}


def cancel_reason_text(row: dict, language: str) -> str | None:
    """Why it was cancelled, in this reader's language: the ready reason for its code, else as typed."""
    code = row.get("cancel_reason_code")
    if not code:
        return row["cancel_reason"]
    en, te = CANCEL_REASONS[code]
    return te if language == "te" else en


def cancel_visit(conn, tenant, visit: dict, reason: str | None, reason_code: str | None = None) -> dict:
    _require_status(visit, *OPEN_VISIT)
    set_actor(conn, tenant.id)
    v = conn.execute("""UPDATE visits SET status = 'cancelled', cancel_reason = %s, cancel_reason_code = %s
                        WHERE id = %s RETURNING *""", (reason, reason_code, visit["id"])).fetchone()
    p = conn.execute("SELECT name FROM properties WHERE id = %s", (v["property_id"],)).fetchone()
    tell_owners(conn, v["property_id"], "visit.cancelled",
                {"property": p["name"], "name": first_name(tenant.name), "when": fmt_when(v["slot_at"])},
                dedupe=f"visit:{v['id']}:cancelled")
    return v


# --- bookings ------------------------------------------------------------------------------------

@dataclass
class BookingRequest:
    property_id: UUID
    sharing: int
    ac: bool
    attached_bath: bool
    move_in_date: date
    stay_months: int
    note: str | None
    occupation: str | None
    employer_or_institute: str | None
    tenant_name: str
    # The monthly rent the tenant was shown. Two rooms of the same type can differ in rent; the listing shows
    # them as separate choices, so the booking takes that rent (and the owner holds a bed at that rent).
    rent_paise: int | None = None


def request_booking(conn, tenant, body: BookingRequest) -> dict:
    p = listed_property(conn, body.property_id)
    if works_at(conn, tenant.id, p["id"]):
        raise ApiError(403, "own_property_booking")
    today = clock.now(conn).astimezone(IST).date()  # a time rule: the test clock, like the 30-day window
    if not today <= body.move_in_date <= today + timedelta(days=90):
        raise ApiError(422, "move_in_out_of_range")
    room = conn.execute(
        """SELECT min(monthly_rent_paise) AS rent, min(deposit_paise) AS deposit,
                  count(*) FILTER (WHERE status = 'available') AS available
           FROM bed_availability WHERE property_id = %s AND sharing = %s AND ac = %s AND attached_bath = %s
             AND status <> 'repair' AND (%s::bigint IS NULL OR monthly_rent_paise = %s::bigint)""",
        (p["id"], body.sharing, body.ac, body.attached_bath, body.rent_paise, body.rent_paise)).fetchone()
    if room["rent"] is None:
        raise ApiError(422, "room_type_not_found")
    if room["available"] == 0:
        raise ApiError(409, "bed_not_available")
    _check_open_limit(conn, tenant.id)
    _check_payable(conn, p, body.move_in_date)
    set_actor(conn, tenant.id)
    try:
        b = conn.execute(
            """INSERT INTO bookings (property_id, tenant_user_id, sharing, ac, attached_bath, rent_paise, deposit_paise,
                                     booking_amount_paise, move_in_date, stay_months, note, tenant_name, occupation,
                                     employer_or_institute, consent_shared_at, respond_by)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now(), %s) RETURNING *""",
            (p["id"], tenant.id, body.sharing, body.ac, body.attached_bath, room["rent"], room["deposit"],
             p["booking_amount_paise"], body.move_in_date, body.stay_months, body.note, body.tenant_name,
             body.occupation, body.employer_or_institute,
             now_ist() + timedelta(hours=settings.request_respond_hours))).fetchone()
    except psycopg.errors.UniqueViolation as e:
        raise ApiError(409, "request_already_open") from e
    tell_owners(conn, p["id"], "booking.requested",
                {"property": p["name"], "name": first_name(body.tenant_name), "room": room_text(b),
                 "move_in": fmt_day(b["move_in_date"]),
                 "_accept": quick_reply_token(b["id"], "accept"), "_decline": quick_reply_token(b["id"], "decline")},
                dedupe=f"booking:{b['id']}:requested", request=("booking", b["id"]))
    return b


def _check_payable(conn, p: dict, move_in_date: date) -> None:
    """ADR 0034 D7: a booking amount is paid online only within 30 days of the move-in. Where online is then the only
    way left (a new owner's booking amounts go through the gateway only, or the owner takes them online only), a
    request further out could never be paid: refuse it now, with the window, so the tenant sees from when to ask."""
    from app import pay_options as po  # pay_options imports this module

    if p["booking_amount_paise"] == 0 or not po.move_in_too_far(conn, move_in_date):
        return
    near = po.options(conn, p["operator_id"], p["id"], "booking_amount")
    far = po.options(conn, p["operator_id"], p["id"], "booking_amount", move_in_date)
    if (near.upi.offered or near.online.offered) and not (far.upi.offered or far.online.offered):
        raise ApiError(422, "booking_request_too_early", counts={"window_days": po.ONLINE_BOOKING_WINDOW_DAYS})


def works_at(conn, user_id: UUID, property_id: UUID) -> bool:
    """Any signed-in account may request to book (Srini, 2026-12-11), except at a property of an operator where it
    holds an owner, warden or staff grant: its own property. Read from role_grants now, not the session's copy."""
    return conn.execute(
        """SELECT EXISTS (SELECT 1 FROM role_grants g JOIN properties p ON p.operator_id = g.operator_id
                          WHERE p.id = %s AND g.user_id = %s AND g.role IN ('owner', 'warden', 'staff')
                            AND g.revoked_at IS NULL) AS yes""", (property_id, user_id)).fetchone()["yes"]


def room_text(b: dict) -> str:
    sharing = "Single room" if b["sharing"] == 1 else f"{b['sharing']} sharing"
    return f"{sharing} · {'AC' if b['ac'] else 'non-AC'}"


def candidate_beds(conn, booking: dict) -> list[dict]:
    """Available beds of the requested room type at the booking's rent (for the owner to hold): a bed in a
    dearer or cheaper room of the same type would not match what the tenant agreed to pay. A hold claims the bed
    from today (bed_claims), so a bed free today is free on the move-in date too; the exclusion constraint decides.

    The first is the suggested one: a bed in a room that already has residents (fill rooms before opening new
    ones), then the lowest floor, then room and bed order."""
    rows = conn.execute(
        """SELECT a.bed_id, a.bed_label, a.room_label, a.floor FROM bed_availability a
           WHERE a.property_id = %s AND a.sharing = %s AND a.ac = %s AND a.attached_bath = %s
             AND a.status = 'available' AND a.monthly_rent_paise = %s
           ORDER BY (SELECT count(*) FROM bed_availability o WHERE o.room_id = a.room_id
                       AND o.status IN ('occupied', 'on_notice', 'held')) DESC,
                    a.floor, a.room_label, a.bed_label""",
        (booking["property_id"], booking["sharing"], booking["ac"], booking["attached_bath"],
         booking["rent_paise"])).fetchall()
    return [r | {"suggested": i == 0} for i, r in enumerate(rows)]


# Undo of an Accept (Srini, owner walk fixes 2026-12-07): the app shows Undo for 10 seconds; the server allows it for
# UNDO_SECONDS (the same limit is a database rule, migration 059). The tenant's "accepted" message waits until the
# window has passed (plus a margin for the worker), so an undone accept never reaches them.
UNDO_SECONDS = 60
ACCEPTED_MESSAGE_DELAY = timedelta(seconds=UNDO_SECONDS + 30)


def _accepted_dedupe(b: dict) -> str:
    # Accepted again after an Undo is a new message (a new accept time), not a duplicate of the cancelled one.
    return f"booking:{b['id']}:accepted:{b['accepted_at'].timestamp()}"


def booking_hold_hours(conn, operator_id: UUID | None) -> int:
    """How long an accepted booking holds its bed: the owner's choice (12–48 h, Payment settings), else the platform
    default BOOKING_HOLD_HOURS (ADR 0034 §5)."""
    if operator_id is not None:
        row = conn.execute("SELECT booking_hold_hours FROM operators WHERE id = %s", (operator_id,)).fetchone()
        if row and row["booking_hold_hours"] is not None:
            return row["booking_hold_hours"]
    return settings.booking_hold_hours


def accept_booking(conn, actor_id: UUID, booking: dict, bed_id: UUID | None) -> dict:
    _require_status(booking, "requested")
    beds = candidate_beds(conn, booking)
    if bed_id is None:
        if not beds:
            raise ApiError(409, "bed_not_available")
        bed_id = beds[0]["bed_id"]
    elif bed_id not in {b["bed_id"] for b in beds}:
        raise ApiError(409, "bed_not_available")
    set_actor(conn, actor_id)
    try:
        with conn.transaction():
            conn.execute("INSERT INTO bed_holds (bed_id, booking_id) VALUES (%s, %s)", (bed_id, booking["id"]))
    except (psycopg.errors.ExclusionViolation, psycopg.errors.UniqueViolation) as e:
        raise ApiError(409, "bed_not_available") from e
    operator_id = conn.execute("SELECT operator_id FROM properties WHERE id = %s",
                               (booking["property_id"],)).fetchone()["operator_id"]
    hold_until = now_ist() + timedelta(hours=booking_hold_hours(conn, operator_id))
    b = conn.execute("""UPDATE bookings SET status = 'accepted', bed_id = %s, accepted_at = now(),
                        hold_expires_at = %s WHERE id = %s RETURNING *""",
                     (bed_id, hold_until, booking["id"])).fetchone()
    p = conn.execute("SELECT name FROM properties WHERE id = %s", (b["property_id"],)).fetchone()
    _send(conn, b["tenant_user_id"], "booking.accepted",
          {"property": p["name"], "amount": fmt_paise(b["booking_amount_paise"]), "pay_by": fmt_when(hold_until),
           "link": request_link(b["ref"])},
          dedupe=_accepted_dedupe(b), not_before=now_ist() + ACCEPTED_MESSAGE_DELAY)
    return b


def undo_accept(conn, actor_id: UUID, booking: dict) -> dict:
    """Put an accepted request back to Requested and release its bed: only within UNDO_SECONDS of the accept, while
    no payment was started and before the tenant was told (their message is still waiting in the outbox)."""
    _require_status(booking, "accepted")
    accepted_at = booking["accepted_at"]
    if accepted_at is None or now_ist() - accepted_at > timedelta(seconds=UNDO_SECONDS):
        raise ApiError(409, "undo_window_passed")
    if conn.execute("""SELECT 1 FROM payment_orders WHERE booking_id = %s
                       AND status IN ('created', 'pending', 'paid', 'refunded')""", (booking["id"],)).fetchone():
        raise ApiError(409, "booking_payment_started")
    # Lock the waiting message so the worker cannot send it while we cancel it (it skips locked rows).
    dedupe = _accepted_dedupe(booking)
    queued = conn.execute(
        """SELECT id, status FROM notifications_outbox WHERE dedupe_key = %s OR dedupe_key = %s FOR UPDATE""",
        (dedupe, f"{dedupe}:push")).fetchall()
    if any(m["status"] == "sent" for m in queued):
        raise ApiError(409, "undo_window_passed")
    set_actor(conn, actor_id)
    _release_hold(conn, booking["id"], "undone")
    try:
        b = conn.execute("""UPDATE bookings SET status = 'requested', bed_id = NULL, accepted_at = NULL,
                            hold_expires_at = NULL WHERE id = %s RETURNING *""", (booking["id"],)).fetchone()
    except psycopg.errors.CheckViolation as e:  # the database's own window (migration 059)
        raise ApiError(409, "undo_window_passed") from e
    conn.execute("UPDATE notifications_outbox SET status = 'cancelled' WHERE id = ANY(%s) AND status = 'pending'",
                 ([m["id"] for m in queued],))
    return b


def _release_hold(conn, booking_id: UUID, reason: str) -> None:
    conn.execute("UPDATE bed_holds SET released_at = now(), release_reason = %s "
                 "WHERE booking_id = %s AND released_at IS NULL", (reason, booking_id))


def decline_booking(conn, actor_id: UUID, booking: dict, reason: str) -> dict:
    _require_status(booking, "requested")
    set_actor(conn, actor_id)
    b = conn.execute("UPDATE bookings SET status = 'declined', decline_reason = %s WHERE id = %s RETURNING *",
                     (reason, booking["id"])).fetchone()
    p = conn.execute("SELECT name FROM properties WHERE id = %s", (b["property_id"],)).fetchone()
    _send(conn, b["tenant_user_id"], "booking.declined",
          {"property": p["name"], "reason": reason, "link": request_link(b["ref"])},
          dedupe=f"booking:{b['id']}:declined")
    return b


def confirm_booking(conn, actor_id: UUID | None, booking: dict, reference: str) -> dict:
    """Booking amount received (owner marks it today; phase 6 payments call this on success)."""
    _require_status(booking, "accepted")
    set_actor(conn, actor_id)
    b = conn.execute("""UPDATE bookings SET status = 'confirmed', confirmed_at = now(), paid_reference = %s,
                        hold_expires_at = NULL WHERE id = %s RETURNING *""", (reference, booking["id"])).fetchone()
    _tell_confirmed(conn, b)
    return b


def confirm_late_booking(conn, actor_id: UUID | None, booking: dict, reference: str) -> dict:
    """A booking amount paid by UPI that the owner confirmed after the bed hold ended (ADR 0034 §5): the owner may
    confirm the booking again if its bed is still available. A new hold is placed under the same exclusion
    constraints (409 bed_not_available when the bed was taken meanwhile: the owner records a refund instead)."""
    _require_status(booking, "expired")
    if booking["bed_id"] is None or booking["accepted_at"] is None or booking["paid_reference"]:
        raise ApiError(409, "request_wrong_state")  # never accepted, or already confirmed by another payment
    if not conn.execute("SELECT active FROM beds WHERE id = %s", (booking["bed_id"],)).fetchone()["active"]:
        raise ApiError(409, "bed_not_available")  # under repair / not rentable now
    set_actor(conn, actor_id)
    try:
        with conn.transaction():
            conn.execute("INSERT INTO bed_holds (bed_id, booking_id) VALUES (%s, %s)",
                         (booking["bed_id"], booking["id"]))
    except (psycopg.errors.ExclusionViolation, psycopg.errors.UniqueViolation) as e:
        raise ApiError(409, "bed_not_available") from e
    b = conn.execute("""UPDATE bookings SET status = 'confirmed', confirmed_at = now(), paid_reference = %s,
                        hold_expires_at = NULL WHERE id = %s RETURNING *""", (reference, booking["id"])).fetchone()
    _tell_confirmed(conn, b)
    return b


def _tell_confirmed(conn, b: dict) -> None:
    p = conn.execute("SELECT p.name, p.address, coalesce(p.contact_phone, o.phone) AS phone FROM properties p "
                     "JOIN operators o ON o.id = p.operator_id WHERE p.id = %s", (b["property_id"],)).fetchone()
    _send(conn, b["tenant_user_id"], "booking.confirmed",
          {"property": p["name"], "move_in": fmt_day(b["move_in_date"]), "address": p["address"], "phone": p["phone"],
           "link": request_link(b["ref"])},
          dedupe=f"booking:{b['id']}:confirmed")


def cancel_booking(conn, actor_id: UUID | None, booking: dict, reason: str | None, by: str,
                   reason_code: str | None = None) -> dict:
    """Cancel an open booking with a reason: words, or (a tenant's) ready reason code. Each reader gets the reason in
    their own language when it is a code."""
    _require_status(booking, *OPEN_BOOKING)
    set_actor(conn, actor_id)
    _release_hold(conn, booking["id"], "cancelled")
    b = conn.execute("""UPDATE bookings SET status = 'cancelled', cancel_reason = %s, cancel_reason_code = %s,
                               cancelled_by = %s
                        WHERE id = %s RETURNING *""", (reason, reason_code, by, booking["id"])).fetchone()
    p = conn.execute("SELECT name FROM properties WHERE id = %s", (b["property_id"],)).fetchone()

    def variables(link: str) -> Callable[[str], dict]:
        return lambda language: {"property": p["name"], "reason": cancel_reason_text(b, language), "link": link}
    if by == "tenant":
        tell_owners(conn, b["property_id"], "booking.cancelled", variables(settings.web_base_url + OWNER_REQUESTS_LINK),
                    dedupe=f"booking:{b['id']}:cancelled")
    else:
        _send(conn, b["tenant_user_id"], "booking.cancelled", variables(request_link(b["ref"])),
              dedupe=f"booking:{b['id']}:cancelled")
    return b


# --- expiry (worker, every minute) ----------------------------------------------------------------

def expire_due(conn: psycopg.Connection, *, now: datetime | None = None) -> dict[str, int]:
    """Requests nobody answered in time expire; unpaid holds are released; confirmed visits whose
    time passed 24 h ago without the owner saying whether it happened expire. A visit is never completed here:
    only the owner's Yes completes it. Requests that expire notify the people involved."""
    now = now or clock.now(conn)  # real time, or the QA test clock
    set_actor(conn, None)
    counts = {"visits_expired": 0, "bookings_expired": 0, "holds_released": 0, "visits_unanswered": 0}
    for v in conn.execute("""SELECT * FROM visits WHERE status IN ('requested', 'new_time_proposed')
                             AND respond_by <= %s FOR UPDATE SKIP LOCKED""", (now,)).fetchall():
        v2 = conn.execute("UPDATE visits SET status = 'expired' WHERE id = %s RETURNING *", (v["id"],)).fetchone()
        _visit_tenant_message(conn, v2, "visit.expired", {})
        counts["visits_expired"] += 1
    for b in conn.execute("""SELECT * FROM bookings WHERE (status = 'requested' AND respond_by <= %(n)s)
                             OR (status = 'accepted' AND hold_expires_at <= %(n)s) FOR UPDATE SKIP LOCKED""",
                          {"n": now}).fetchall():
        if b["status"] == "accepted":
            _release_hold(conn, b["id"], "expired")
            counts["holds_released"] += 1
        b2 = conn.execute("UPDATE bookings SET status = 'expired' WHERE id = %s RETURNING *", (b["id"],)).fetchone()
        p = conn.execute("SELECT name FROM properties WHERE id = %s", (b2["property_id"],)).fetchone()
        _send(conn, b2["tenant_user_id"], "booking.expired",
              {"property": p["name"], "link": request_link(b2["ref"])},
              dedupe=f"booking:{b2['id']}:expired")
        if b["status"] == "accepted":
            tell_owners(conn, b2["property_id"], "booking.hold_released", {"property": p["name"]},
                        dedupe=f"booking:{b2['id']}:hold_released")
        counts["bookings_expired"] += 1
    for v in conn.execute("""SELECT id FROM visits WHERE status = 'confirmed'
                             AND slot_at <= %s - interval '24 hours' FOR UPDATE SKIP LOCKED""", (now,)).fetchall():
        conn.execute("UPDATE visits SET status = 'expired' WHERE id = %s", (v["id"],))
        counts["visits_unanswered"] += 1
    if any(counts.values()):
        log.info("requests expiry: %s", counts)
    return counts
