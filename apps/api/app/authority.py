"""Authority access (docs/adr/0023): the queries and rules behind app/routers/authority.py.

- Jurisdiction = the localities of an organisation (`authority_jurisdictions`); a hostel is in it when its
  locality is (`authority_properties` view). Every query here joins that view, so a hostel outside it is
  never returned (404).
- Compliance views carry no resident information: documents, CCTV, badge, bed totals.
- Resident data only through `disclose()`: an approved request whose window is open. What it returns is
  recorded per stay (`authority_disclosures`, with the fields shown), audited, and the hostel owner is told the
  first time (unless the request is confidential, with a reason).
- Data minimisation: a request about one named person shows rows only when exactly one resident matches
  (409 too_many_matches with counts otherwise); a safety inspection sees fewer fields (`fields_for`).
- Exports are PDFs watermarked with the organisation, the officer, REQ-number, the time and the export id;
  each one is recorded with its sha256 (`authority_exports`).
- `expire()` (worker, every 10 minutes) closes requests nobody decided in 7 days and windows that ended;
  `publish_transparency()` freezes last month's counts on the 1st.
"""
import hashlib
import uuid
from datetime import date, datetime, timedelta
from typing import Any, Literal
from uuid import UUID

import psycopg
from fastapi.responses import Response
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field

from app import datefmt, pdf, refs
from app.auth import CurrentUser, audit
from app.config import settings
from app.errors import ApiError
from app.notifications import notify
from app.pdf import IST
from app.pdf_text import label
from app.security.events import security_event

NO_RESIDENT_DATA_NOTE = "No resident information is shown here. Occupancy appears only as totals."
READ_ONLY_NOTICE = ("Read-only. Shown under the request's legal reference, for its stated purpose only. "
                    "Every view and export is logged and counted in the monthly transparency report.")
REQUEST_TTL = timedelta(days=7)  # undecided requests expire
EXPORTS_PER_HOUR = (20, 3600)
VIEWS_PER_HOUR = (120, 3600)
REQUESTS_PER_DAY = (20, 24 * 3600)
PERSON_LOOKBACK_DAYS = 365  # a named person: current stays, or moved out within the last year

# What each purpose may see (the same list is in the database: authority_fields_for()). A safety inspection
# sees who is in which bed and whether police verification is done; nothing to contact or identify them by.
SAFETY_FIELDS = ("full_name", "gender", "room", "bed", "move_in_date", "police_verification")
FULL_FIELDS = ("full_name", "gender", "phone", "id_type", "id_masked", "permanent_address", "occupation",
               "employer_or_institute", "emergency_contact_name", "emergency_contact_phone", "room", "bed",
               "move_in_date", "move_out_date", "police_verification")


def fields_for(purpose: str) -> tuple[str, ...]:
    return SAFETY_FIELDS if purpose == "safety_inspection" else FULL_FIELDS


def reference(number: int) -> str:
    return f"REQ-{number}"


def _norm_name(name: str) -> str:
    return " ".join(name.split()).lower()


# --- organisations ----------------------------------------------------------------------------------

ORG_SELECT = """
SELECT o.id, o.name, o.kind, o.jurisdiction, o.city_slug, o.active, o.created_at,
       coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'name_te', l.name_te)
                                  ORDER BY l.name)
                 FROM authority_jurisdictions j JOIN localities l ON l.id = j.locality_id
                 WHERE j.org_id = o.id), '[]'::jsonb) AS localities,
       (SELECT count(*) FROM role_grants g WHERE g.authority_org_id = o.id AND g.role = 'authority_user'
          AND g.revoked_at IS NULL)::int AS officers
FROM authority_orgs o"""


def load_org(conn: psycopg.Connection, org_id: UUID) -> dict:
    row = conn.execute(f"{ORG_SELECT} WHERE o.id = %s", (org_id,)).fetchone()  # noqa: S608
    if not row:
        raise ApiError(404, "not_found")
    return row


def org_rows(conn: psycopg.Connection) -> list[dict]:
    return conn.execute(f"{ORG_SELECT} ORDER BY o.name").fetchall()  # noqa: S608


def _check_localities(conn: psycopg.Connection, city_slug: str, locality_ids: list[UUID]) -> None:
    ids = list(dict.fromkeys(locality_ids))
    found = conn.execute("SELECT count(*) AS n FROM localities WHERE id = ANY(%s) AND city_slug = %s",
                         (ids, city_slug)).fetchone()["n"]
    if found != len(ids):
        raise ApiError(422, "validation_failed", "Every locality must exist and be in the organisation's city")


def create_org(conn: psycopg.Connection, user: CurrentUser, body: dict) -> dict:
    if not conn.execute("SELECT 1 FROM cities WHERE slug = %s", (body["city_slug"],)).fetchone():
        raise ApiError(404, "city_not_found")
    _check_localities(conn, body["city_slug"], body["locality_ids"])
    org = conn.execute(
        """INSERT INTO authority_orgs (name, kind, jurisdiction, city_slug, created_by)
           VALUES (%s, %s, %s, %s, %s) RETURNING id""",
        (" ".join(body["name"].split()), body["kind"], " ".join(body["jurisdiction"].split()), body["city_slug"],
         user.id)).fetchone()
    for lid in dict.fromkeys(body["locality_ids"]):
        conn.execute("INSERT INTO authority_jurisdictions (org_id, locality_id, added_by) VALUES (%s, %s, %s)",
                     (org["id"], lid, user.id))
    audit(conn, user.id, "authority.org_create", "authority_org", str(org["id"]),
          {"kind": body["kind"], "localities": [str(x) for x in dict.fromkeys(body["locality_ids"])]})
    created = load_org(conn, org["id"])
    tell_other_admins(conn, user, "admin.authority_org_created", {"org": created["name"]},
                      dedupe=f"authority-org:{org['id']}")
    return created


def is_government_email(email: str | None) -> bool:
    """Suffix match on the domain: "gov.in" covers "tspolice.gov.in" but not "notgov.in"."""
    domain = (email or "").rsplit("@", 1)[-1].lower() if email and "@" in email else ""
    return bool(domain) and any(domain == d or domain.endswith("." + d) for d in settings.authority_email_domains)


def tell_other_admins(conn: psycopg.Connection, actor: CurrentUser, event_key: str, variables: dict[str, str],
                      *, dedupe: str) -> int:
    """Email every other active platform_admin with a verified email (organisation created, officer added),
    so no one sets up authority access alone. Returns how many were told."""
    admins = conn.execute(
        """SELECT DISTINCT u.id, u.email, u.language FROM role_grants g JOIN users u ON u.id = g.user_id
           WHERE g.role = 'platform_admin' AND g.revoked_at IS NULL AND u.active AND u.id <> %s
             AND u.email IS NOT NULL AND u.email_verified_at IS NOT NULL""", (actor.id,)).fetchall()
    by = actor.name or f"••{actor.phone[-4:]}"
    for a in admins:
        notify(conn, event_key=event_key, channels=["email_ses"], language=a["language"],
               variables=variables | {"by": by}, to_email=a["email"], user_id=a["id"],
               dedupe_key=f"{dedupe}:{a['id']}")
    return len(admins)


def set_localities(conn: psycopg.Connection, user: CurrentUser, org_id: UUID, locality_ids: list[UUID]) -> dict:
    org = load_org(conn, org_id)
    _check_localities(conn, org["city_slug"], locality_ids)
    wanted = {str(x) for x in locality_ids}
    current = {str(x["id"]) for x in org["localities"]}
    for lid in current - wanted:
        conn.execute("DELETE FROM authority_jurisdictions WHERE org_id = %s AND locality_id = %s", (org_id, lid))
    for lid in wanted - current:
        conn.execute("INSERT INTO authority_jurisdictions (org_id, locality_id, added_by) VALUES (%s, %s, %s)",
                     (org_id, lid, user.id))
    audit(conn, user.id, "authority.org_localities", "authority_org", str(org_id),
          {"added": sorted(wanted - current), "removed": sorted(current - wanted)})
    return load_org(conn, org_id)


# --- compliance (no resident information) ---------------------------------------------------------

COMPLIANCE_SELECT = """
SELECT p.id, p.name, l.name AS locality, p.address, p.gender_policy::text AS gender_policy, p.kind::text AS kind,
       o.name AS operator, o.phone AS operator_phone,
       (SELECT count(*) FROM bed_status bs WHERE bs.property_id = p.id AND bs.status <> 'inactive')::int AS beds_total,
       (SELECT count(*) FROM bed_status bs WHERE bs.property_id = p.id AND bs.status = 'occupied')::int
           AS beds_occupied,
       coalesce(pr.status, 'missing') AS pr_status, pr.expires_on AS pr_expires,
       coalesce(fn.status, 'missing') AS fn_status, fn.expires_on AS fn_expires,
       c.checked_at, c.cameras_total, c.cameras_working,
       (c.checked_at IS NULL OR c.checked_at <= now() - interval '7 days') AS cctv_overdue,
       coalesce(b.eligible, false) AS badge_eligible, coalesce(b.reasons, ARRAY[]::text[]) AS badge_reasons
FROM authority_properties ap
JOIN properties p ON p.id = ap.property_id
JOIN localities l ON l.id = p.locality_id
JOIN operators o ON o.id = p.operator_id
LEFT JOIN compliance_status pr ON pr.property_id = p.id AND pr.doc_type::text = 'police_registration'
LEFT JOIN compliance_status fn ON fn.property_id = p.id AND fn.doc_type::text = 'fire_noc'
LEFT JOIN LATERAL (SELECT checked_at, cameras_total, cameras_working FROM cctv_checks
                   WHERE property_id = p.id ORDER BY checked_at DESC LIMIT 1) c ON true
LEFT JOIN safe_stay_badge b ON b.property_id = p.id
WHERE ap.org_id = %(org)s"""


def _shape(r: dict) -> dict:
    badge = "active" if r["badge_eligible"] else ("none" if r["pr_status"] == "missing" else "pending")
    return {
        **{k: r[k] for k in ("id", "name", "locality", "address", "gender_policy", "kind", "operator",
                             "operator_phone", "beds_total", "beds_occupied")},
        "police_registration": {"status": r["pr_status"], "expires_on": r["pr_expires"]},
        "fire_noc": {"status": r["fn_status"], "expires_on": r["fn_expires"]},
        "cctv": {"checked_at": r["checked_at"], "cameras_total": r["cameras_total"],
                 "cameras_working": r["cameras_working"], "overdue": r["cctv_overdue"]},
        "badge": badge, "badge_reasons": list(r["badge_reasons"]),
    }


def compliance_rows(conn: psycopg.Connection, org_id: UUID, *, gender_policy: str | None, after: list | None,
                    limit: int) -> list[dict]:
    rows = conn.execute(
        f"""{COMPLIANCE_SELECT}
              AND (%(g)s::text IS NULL OR p.gender_policy::text = %(g)s)
              AND (%(a)s::text IS NULL OR (p.name, p.id) > (%(a)s, %(i)s::uuid))
            ORDER BY p.name, p.id LIMIT %(n)s""",  # noqa: S608
        {"org": org_id, "g": gender_policy, "a": after[0] if after else None, "i": after[1] if after else None,
         "n": limit}).fetchall()
    return [_shape(r) for r in rows]


def overview_counts(conn: psycopg.Connection, org_id: UUID) -> dict:
    return conn.execute(
        f"""SELECT count(*)::int AS hostels,
                   count(*) FILTER (WHERE x.pr_status IN ('valid', 'expiring', 'unverified'))::int
                       AS police_registration_on_file,
                   count(*) FILTER (WHERE x.cctv_overdue OR x.cameras_working < x.cameras_total)::int AS cctv_problem,
                   count(*) FILTER (WHERE x.fn_status IN ('missing', 'expired'))::int AS fire_noc_expired
            FROM ({COMPLIANCE_SELECT}) x""", {"org": org_id}).fetchone()  # noqa: S608


# --- requests ---------------------------------------------------------------------------------------

REQUEST_SELECT = """
SELECT r.id, r.number, r.org_id, r.requested_by, r.scope, r.property_id, p.name AS property, l.name AS locality,
       r.person_name, r.person_phone, r.purpose, r.legal_reference, r.access_hours, r.confidential,
       r.confidential_reason, r.status,
       (SELECT count(*) FROM authority_request_approvals a WHERE a.request_id = r.id)::int AS approvals,
       r.requested_at, r.approved_at, r.access_expires_at,
       (r.status = 'approved' AND r.access_expires_at > now()) AS access_open, r.closed_at, r.close_reason,
       r.follows_request_id, f.number AS follows_number
FROM authority_requests r
LEFT JOIN authority_requests f ON f.id = r.follows_request_id
LEFT JOIN properties p ON p.id = r.property_id
LEFT JOIN localities l ON l.id = p.locality_id"""


def create_request(conn: psycopg.Connection, user: CurrentUser, org: dict, body: dict) -> dict:
    scope = body["scope"]
    if scope == "register":
        if not body.get("property_id"):
            raise ApiError(422, "authority_property_required")
        if body.get("person_name") or body.get("person_phone"):
            raise ApiError(422, "validation_failed", "A register request names a hostel, not a person")
    elif not (body.get("person_name") or "").strip():
        raise ApiError(422, "authority_person_required")
    if body.get("confidential") and len((body.get("confidential_reason") or "").strip()) < 5:
        raise ApiError(422, "authority_confidential_reason_required")
    if body.get("follows_request_id"):
        load_request(conn, body["follows_request_id"], org_id=org["id"])  # your organisation's, else 404
    if body.get("property_id") and not conn.execute(
            "SELECT 1 FROM authority_properties WHERE org_id = %s AND property_id = %s",
            (org["id"], body["property_id"])).fetchone():
        security_event("authority_access_denied", user_id=user.id, reason="outside_jurisdiction")
        raise ApiError(404, "property_not_found")
    row = conn.execute(
        """INSERT INTO authority_requests (org_id, requested_by, scope, property_id, person_name, person_phone,
                                           purpose, legal_reference, access_hours, confidential, confidential_reason,
                                           follows_request_id)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id""",
        (org["id"], user.id, scope, body.get("property_id"),
         " ".join(body["person_name"].split()) if body.get("person_name") else None, body.get("person_phone"),
         body["purpose"], " ".join(body["legal_reference"].split()), body["access_hours"],
         bool(body.get("confidential")),
         (body.get("confidential_reason") or "").strip() or None if body.get("confidential") else None,
         body.get("follows_request_id"))).fetchone()
    req = load_request(conn, row["id"], org_id=org["id"])
    audit(conn, user.id, "authority.request_create", "authority_request", str(req["id"]),
          {"reference": reference(req["number"]), "scope": scope, "purpose": body["purpose"],
           "property_id": str(body.get("property_id") or ""), "access_hours": body["access_hours"],
           "confidential": bool(body.get("confidential")),
           "follows": reference(req["follows_number"]) if req["follows_number"] else None})
    return req


def load_request(conn: psycopg.Connection, request_id: UUID, *, org_id: UUID | None) -> dict:
    """org_id: the officer's organisation (another organisation's request is a 404); None for admins."""
    row = conn.execute(f"{REQUEST_SELECT} WHERE r.id = %s AND (%s::uuid IS NULL OR r.org_id = %s)",  # noqa: S608
                       (request_id, org_id, org_id)).fetchone()
    if not row:
        if org_id is not None and conn.execute("SELECT 1 FROM authority_requests WHERE id = %s",
                                               (request_id,)).fetchone():
            security_event("authority_access_denied", reason="other_organisation")
        raise ApiError(404, "authority_request_not_found")
    return row


def request_rows(conn: psycopg.Connection, *, org_id: UUID, after: list | None, limit: int) -> list[dict]:
    return conn.execute(
        f"""{REQUEST_SELECT}
            WHERE r.org_id = %(org)s
              AND (%(a)s::timestamptz IS NULL OR (r.requested_at, r.id) < (%(a)s, %(i)s::uuid))
            ORDER BY r.requested_at DESC, r.id DESC LIMIT %(n)s""",  # noqa: S608
        {"org": org_id, "a": after[0] if after else None, "i": after[1] if after else None, "n": limit}).fetchall()


ADMIN_REQUEST_SELECT = f"""
SELECT x.*, o.name AS org, o.kind AS org_kind, coalesce(u.name, '••' || right(u.phone, 4)) AS requested_by_name,
       coalesce((SELECT jsonb_agg(jsonb_build_object(
                     'approver', coalesce(au.name, '••' || right(au.phone, 4)), 'note', a.note,
                     'approved_at', a.approved_at) ORDER BY a.approved_at)
                 FROM authority_request_approvals a JOIN users au ON au.id = a.approver_id
                 WHERE a.request_id = x.id), '[]'::jsonb) AS approvers
FROM ({REQUEST_SELECT}) x
JOIN authority_orgs o ON o.id = x.org_id
JOIN users u ON u.id = x.requested_by"""

ADMIN_STATES = {
    "waiting": ("x.status = 'requested'", "ASC"),
    "open": ("x.status = 'approved' AND x.access_expires_at > now()", "ASC"),
    "closed": ("x.status <> 'requested' AND NOT (x.status = 'approved' AND x.access_expires_at > now())", "DESC"),
}


def _admin_shape(conn: psycopg.Connection, row: dict) -> dict:
    """Waiting and open requests carry how many people (and hostels) match right now: numbers only."""
    live = row["status"] == "requested" or row["access_open"]
    counts = match_counts(conn, row) if live else {"matches": None, "hostels": None}
    return row | {"requested_by": row["requested_by_name"], "current_matches": counts["matches"],
                  "current_match_hostels": counts["hostels"]}


def admin_request_rows(conn: psycopg.Connection, *, state: str, after: list | None, limit: int) -> list[dict]:
    where, order = ADMIN_STATES[state]
    cmp = ">" if order == "ASC" else "<"
    rows = conn.execute(
        f"""SELECT * FROM ({ADMIN_REQUEST_SELECT}) y
            WHERE {where.replace("x.", "y.")}
              AND (%(a)s::timestamptz IS NULL OR (y.requested_at, y.id) {cmp} (%(a)s, %(i)s::uuid))
            ORDER BY y.requested_at {order}, y.id {order} LIMIT %(n)s""",  # noqa: S608
        {"a": after[0] if after else None, "i": after[1] if after else None, "n": limit}).fetchall()
    return [_admin_shape(conn, r) for r in rows]


def admin_request(conn: psycopg.Connection, request_id: UUID) -> dict:
    row = conn.execute(f"{ADMIN_REQUEST_SELECT} WHERE x.id = %s", (request_id,)).fetchone()  # noqa: S608
    if not row:
        raise ApiError(404, "authority_request_not_found")
    return _admin_shape(conn, row)


def approve(conn: psycopg.Connection, user: CurrentUser, request_id: UUID, note: str | None) -> None:
    req = conn.execute("SELECT id, number, status, requested_by FROM authority_requests WHERE id = %s FOR UPDATE",
                       (request_id,)).fetchone()
    if not req:
        raise ApiError(404, "authority_request_not_found")
    if req["status"] != "requested":
        raise ApiError(409, "authority_request_closed")
    if req["requested_by"] == user.id:
        raise ApiError(403, "authority_approver_is_requester")
    if conn.execute("SELECT 1 FROM authority_request_approvals WHERE request_id = %s AND approver_id = %s",
                    (request_id, user.id)).fetchone():
        raise ApiError(409, "authority_already_approved_by_you")
    conn.execute("INSERT INTO authority_request_approvals (request_id, approver_id, note) VALUES (%s, %s, %s)",
                 (request_id, user.id, (note or "").strip() or None))
    after = conn.execute("SELECT status, access_expires_at FROM authority_requests WHERE id = %s",
                         (request_id,)).fetchone()
    audit(conn, user.id, "authority.approve", "authority_request", str(request_id),
          {"reference": reference(req["number"]), "access_opened": after["status"] == "approved",
           "access_expires_at": after["access_expires_at"].isoformat() if after["access_expires_at"] else None})


def close(conn: psycopg.Connection, user: CurrentUser, request_id: UUID, status: Literal["rejected", "revoked"],
          reason: str) -> None:
    req = conn.execute("""SELECT id, number, status, access_expires_at > now() AS window_open
                          FROM authority_requests WHERE id = %s FOR UPDATE""", (request_id,)).fetchone()
    if not req:
        raise ApiError(404, "authority_request_not_found")
    allowed = req["status"] == "requested" if status == "rejected" else (
        req["status"] == "approved" and req["window_open"])
    if not allowed:
        raise ApiError(409, "authority_request_closed")
    conn.execute("""UPDATE authority_requests SET status = %s, closed_by = %s, close_reason = %s, closed_at = now()
                    WHERE id = %s""", (status, user.id, " ".join(reason.split()), request_id))
    audit(conn, user.id, f"authority.{'reject' if status == 'rejected' else 'revoke'}", "authority_request",
          str(request_id), {"reference": reference(req["number"]), "reason": reason.strip()})


# --- disclosure -------------------------------------------------------------------------------------

RESIDENT_SELECT = """
SELECT s.id AS stay_id, res.id AS resident_id, p.id AS property_id, p.operator_id, p.name AS property,
       l.name AS locality, r.label AS room, b.label AS bed, res.full_name, res.gender, res.phone,
       res.id_type::text AS id_type, res.id_masked, res.permanent_address, res.occupation, res.employer_or_institute,
       res.emergency_contact_name, res.emergency_contact_phone, s.move_in_date, s.move_out_date,
       res.police_verification::text AS police_verification
FROM stays s
JOIN residents res ON res.id = s.resident_id
JOIN beds b ON b.id = s.bed_id
JOIN rooms r ON r.id = b.room_id
JOIN properties p ON p.id = r.property_id
JOIN localities l ON l.id = p.locality_id
JOIN authority_properties ap ON ap.property_id = p.id AND ap.org_id = %(org)s"""


def _match(req: dict) -> tuple[str, dict]:
    """The WHERE clause and parameters for the stays a request covers.

    - register: the hostel's current residents.
    - person: the same name (spacing and case ignored), the phone too if given, in this jurisdiction (or the
      named hostel), staying now or moved out within the last year. A safety inspection looks at who is
      staying now only."""
    params = {"org": req["org_id"], "property": req["property_id"]}
    if req["scope"] == "register":
        return "WHERE p.id = %(property)s AND s.move_out_date IS NULL", params
    return ("""WHERE lower(regexp_replace(btrim(res.full_name), '\\s+', ' ', 'g')) = %(name)s
                 AND (%(phone)s::text IS NULL OR res.phone = %(phone)s)
                 AND (%(property)s::uuid IS NULL OR p.id = %(property)s)
                 AND (s.move_out_date IS NULL
                      OR (%(past)s AND s.move_out_date >= current_date - %(days)s))""",
            params | {"name": _norm_name(req["person_name"] or ""), "phone": req["person_phone"],
                      "past": req["purpose"] != "safety_inspection", "days": PERSON_LOOKBACK_DAYS})


def match_counts(conn: psycopg.Connection, req: dict) -> dict[str, int]:
    """How many distinct residents (and hostels) a request covers right now. Numbers only: approvers see
    this before approving, and an officer gets it with 409 too_many_matches."""
    where, params = _match(req)
    return conn.execute(
        # SQL text from fixed fragments: where comes from _match(): fixed SQL; the request's values are parameters.
        # nosemgrep: nivasgo-sql-built-with-string-formatting
        f"""SELECT count(DISTINCT x.resident_id)::int AS matches, count(DISTINCT x.property_id)::int AS hostels
            FROM ({RESIDENT_SELECT} {where}) x""", params).fetchone()  # noqa: S608


def _resident_rows(conn: psycopg.Connection, req: dict) -> list[dict]:
    where, params = _match(req)
    order = "ORDER BY r.label, b.label" if req["scope"] == "register" else "ORDER BY s.move_in_date DESC"
    # SQL text from fixed fragments: where comes from _match(), order is one of two literals; values are parameters.
    # nosemgrep: nivasgo-sql-built-with-string-formatting
    return conn.execute(f"{RESIDENT_SELECT} {where} {order}", params).fetchall()  # noqa: S608


def _visible(row: dict, fields: tuple[str, ...]) -> dict:
    """Only what the purpose allows; the other keys are absent, not null."""
    return {"property": row["property"], "locality": row["locality"], **{f: row[f] for f in fields}}


def disclose(conn: psycopg.Connection, user: CurrentUser, req: dict, *, via: Literal["view", "export"]) -> dict:
    """The rows an open request covers, limited to the fields its purpose allows.

    Records each stay disclosed (with the fields), audits the read, and tells each hostel's owner the first
    time its residents are disclosed under this request (unless confidential). A request about one named
    person shows rows only when exactly one resident matches; with more, the read is audited with the counts
    and the officer gets 409 too_many_matches (counts only). No match is a read too: audited, nothing shown.
    Returns {"rows", "matches", "fields"}."""
    if not req["access_open"]:
        security_event("authority_access_denied", user_id=user.id, reason="access_closed",
                       request=reference(req["number"]))
        raise ApiError(409, "authority_access_closed")
    fields = fields_for(req["purpose"])
    rows = _resident_rows(conn, req)
    people = {r["resident_id"] for r in rows}
    hostels = {r["property_id"] for r in rows}
    detail = {"reference": reference(req["number"]), "matches": len(people), "hostels": len(hostels),
              "purpose": req["purpose"]}
    if req["scope"] == "person" and len(people) > 1:
        audit(conn, user.id, f"authority.residents_{via}", "authority_request", str(req["id"]),
              detail | {"rows": 0, "outcome": "too_many_matches"})
        conn.commit()  # keep the audit row (and the rate-limit hit): the error below rolls back otherwise
        raise ApiError(409, "too_many_matches", counts={"matches": len(people), "hostels": len(hostels)})
    new_properties: dict[UUID, dict] = {}
    for r in rows:
        seen_before = conn.execute("SELECT 1 FROM authority_disclosures WHERE request_id = %s AND property_id = %s",
                                   (req["id"], r["property_id"])).fetchone()
        inserted = conn.execute(
            """INSERT INTO authority_disclosures (request_id, stay_id, property_id, resident_id, fields)
               VALUES (%s, %s, %s, %s, %s) ON CONFLICT DO NOTHING RETURNING stay_id""",
            (req["id"], r["stay_id"], r["property_id"], r["resident_id"], list(fields))).fetchone()
        if inserted and not seen_before:
            new_properties[r["property_id"]] = r
    if not req["confidential"]:
        org = conn.execute("SELECT name FROM authority_orgs WHERE id = %s", (req["org_id"],)).fetchone()
        for r in new_properties.values():
            _tell_owners(conn, r, org["name"], reference(req["number"]))
    audit(conn, user.id, f"authority.residents_{via}", "authority_request", str(req["id"]),
          detail | {"rows": len(rows), "outcome": "shown" if rows else "no_match", "fields": list(fields),
                    "properties": sorted(str(p) for p in hostels)})
    return {"rows": [_visible(r, fields) for r in rows], "matches": len(people), "fields": list(fields)}


def _tell_owners(conn: psycopg.Connection, row: dict, org: str, ref: str) -> None:
    owners = conn.execute(
        """SELECT u.id, u.phone, u.language, CASE WHEN u.email_verified_at IS NOT NULL THEN u.email END AS email
           FROM role_grants g JOIN users u ON u.id = g.user_id
           WHERE g.operator_id = %s AND g.role = 'owner' AND g.revoked_at IS NULL AND u.active""",
        (row["operator_id"],)).fetchall()
    for o in owners:
        channels = ["sms_dlt", "whatsapp"] + (["email_ses"] if o["email"] else [])
        notify(conn, event_key="authority.access_notice", channels=channels, language=o["language"],
               variables={"org": org, "reference": ref, "property": row["property"]},
               to_phone=o["phone"], to_email=o["email"], user_id=o["id"],
               dedupe_key=f"authority:{ref}:{row['property_id']}:{o['id']}")


# --- watermarked exports ----------------------------------------------------------------------------

def _officer(user: CurrentUser) -> str:
    return user.name or f"••{user.phone[-4:]}"


def _watermark(language: str, *, org: str, officer: str, ref: str | None, export_id: UUID) -> str:
    when = pdf.generated_line(language, officer)
    parts = [org, ref, when, label("AUTH_EXPORT_ID", language).format(id=refs.from_uuid("EX", export_id)),
             label("AUTH_DO_NOT_SHARE", language)]
    return " · ".join(p for p in parts if p)


def _record_export(conn: psycopg.Connection, user: CurrentUser, org: dict, *, export_id: UUID, kind: str,
                   request_id: UUID | None, rows: int, data: bytes, ref: str | None) -> Response:
    digest = hashlib.sha256(data).hexdigest()
    conn.execute(
        """INSERT INTO authority_exports (id, org_id, user_id, request_id, kind, row_count, sha256)
           VALUES (%s, %s, %s, %s, %s, %s, %s)""", (export_id, org["id"], user.id, request_id, kind, rows, digest))
    audit(conn, user.id, f"authority.export_{kind}", "authority_export", str(export_id),
          {"reference": ref, "export_ref": refs.from_uuid("EX", export_id), "rows": rows, "sha256": digest,
           "request_id": str(request_id or "")})
    name = f"nivasgo-{(ref or 'compliance').lower()}-{date.today()}.pdf"
    return Response(data, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store",
                             "X-Export-Id": str(export_id)})


def compliance_pdf(conn: psycopg.Connection, user: CurrentUser, org: dict, rows: list[dict], language: str) -> Response:
    export_id = uuid.uuid4()
    lbl = lambda k: label(k, language)  # noqa: E731
    doc_state = lambda d: lbl(f"AUTH_DOC_{d['status'].upper()}") + (  # noqa: E731
        f" · {datefmt.month(d['expires_on'], language)}" if d["expires_on"] else "")

    def cctv(c: dict) -> str:
        if not c["checked_at"]:
            return lbl("AUTH_CCTV_NEVER")
        return f"{c['cameras_working']}/{c['cameras_total']} · {datefmt.full_day(c['checked_at'], language)}" + (
            f" · {lbl('AUTH_CCTV_OVERDUE')}" if c["overdue"] else "")

    data = pdf.table_pdf(
        title=f"{lbl('AUTH_COMPLIANCE_TITLE')} · {org['jurisdiction']}",
        subtitle=f"{org['name']} · {lbl('AUTH_NO_RESIDENTS')}",
        language=language,
        columns=[(lbl(k), k == "AUTH_COL_BEDS") for k in ("AUTH_COL_HOSTEL", "AUTH_COL_TYPE", "AUTH_COL_BEDS",
                                                          "AUTH_COL_POLICE_REG", "AUTH_COL_FIRE_NOC", "AUTH_COL_CCTV",
                                                          "AUTH_COL_BADGE")],
        rows=[[f"{r['name']} · {r['locality']}", lbl(f"AUTH_GENDER_{r['gender_policy'].upper()}"),
               f"{r['beds_occupied']}/{r['beds_total']}", doc_state(r["police_registration"]),
               doc_state(r["fire_noc"]), cctv(r["cctv"]), lbl(f"AUTH_BADGE_{r['badge'].upper()}")] for r in rows],
        footer=org["name"],
        watermark=_watermark(language, org=org["name"], officer=_officer(user), ref=None, export_id=export_id))
    return _record_export(conn, user, org, export_id=export_id, kind="compliance", request_id=None, rows=len(rows),
                          data=data, ref=None)


# Residents PDF columns: (label, the fields it needs, value). A column appears only when the purpose allows
# every field it needs.
RESIDENT_COLUMNS = (
    ("AUTH_COL_HOSTEL", (), lambda r, lb, lang: f"{r['property']} · {r['locality']}"),
    ("COL_ROOM_BED", ("room", "bed"), lambda r, lb, lang: f"{r['room']} {r['bed']}"),
    ("COL_NAME", ("full_name",), lambda r, lb, lang: r["full_name"]),
    ("COL_GENDER", ("gender",), lambda r, lb, lang: r["gender"]),
    ("COL_PHONE", ("phone",), lambda r, lb, lang: r["phone"]),
    ("COL_ID", ("id_type", "id_masked"), lambda r, lb, lang: f"{r['id_type']} {r['id_masked']}"),
    ("COL_ADDRESS", ("permanent_address",), lambda r, lb, lang: r["permanent_address"]),
    ("COL_WORK", ("occupation", "employer_or_institute"),
     lambda r, lb, lang: " · ".join(x for x in (r["occupation"], r["employer_or_institute"]) if x)),
    ("COL_EMERGENCY", ("emergency_contact_name", "emergency_contact_phone"),
     lambda r, lb, lang: f"{r['emergency_contact_name']} {r['emergency_contact_phone']}"),
    ("COL_MOVE_IN", ("move_in_date",), lambda r, lb, lang: datefmt.full_day(r["move_in_date"], lang)),
    ("AUTH_COL_MOVE_OUT", ("move_out_date",),
     lambda r, lb, lang: datefmt.full_day(r["move_out_date"], lang) if r["move_out_date"] else "—"),
    ("COL_POLICE", ("police_verification",), lambda r, lb, lang: lb(f"POLICE_{r['police_verification'].upper()}")),
)


def residents_pdf(conn: psycopg.Connection, user: CurrentUser, org: dict, req: dict, shown: dict,
                  language: str) -> Response:
    """`shown` is what disclose() returned: the rows already limited to the purpose's fields."""
    export_id = uuid.uuid4()
    ref = reference(req["number"])
    lbl = lambda k: label(k, language)  # noqa: E731
    allowed = set(shown["fields"])
    cols = [c for c in RESIDENT_COLUMNS if set(c[1]) <= allowed]
    data = pdf.table_pdf(
        title=f"{lbl('AUTH_RESIDENTS_TITLE')} · {ref}",
        subtitle=f"{org['name']} · {req['legal_reference']}",
        language=language,
        columns=[(lbl(k), False) for k, _, _ in cols],
        rows=[[value(r, lbl, language) for _, _, value in cols] for r in shown["rows"]],
        footer=org["name"],
        watermark=_watermark(language, org=org["name"], officer=_officer(user), ref=ref, export_id=export_id))
    return _record_export(conn, user, org, export_id=export_id, kind="residents", request_id=req["id"],
                          rows=len(shown["rows"]), data=data, ref=ref)


# --- worker jobs ------------------------------------------------------------------------------------

def expire(conn: psycopg.Connection) -> dict[str, int]:
    """Undecided requests expire after 7 days; approved ones when their window ends."""
    return {
        "undecided": conn.execute(
            """UPDATE authority_requests SET status = 'expired' WHERE status = 'requested'
               AND requested_at < now() - %s""", (REQUEST_TTL,)).rowcount,
        "windows": conn.execute(
            """UPDATE authority_requests SET status = 'expired' WHERE status = 'approved'
               AND access_expires_at <= now()""").rowcount,
    }


class TransparencyData(BaseModel):
    """One month of authority access, as counts only."""

    requests_received: int
    by_purpose: dict[str, int] = Field(description="missing_person, investigation, safety_inspection")
    by_scope: dict[str, int] = Field(description="person, register")
    by_authority_kind: dict[str, int] = Field(description="police, municipal, other")
    confidential: int = Field(description="Requests where the hostel owner was not told")
    approved: int
    rejected: int
    revoked: int
    expired_undecided: int
    median_hours_to_approval: float | None
    people_disclosed: int = Field(description="Distinct residents whose data was shown")
    hostels_concerned: int
    exports: dict[str, int] = Field(description="compliance, residents")
    authorities: int = Field(description="Organisations that made at least one request")


def _month_bounds(month: date) -> tuple[date, date]:
    nxt = (month.replace(day=28) + timedelta(days=4)).replace(day=1)
    return month, nxt


def transparency_data(conn: psycopg.Connection, month: date) -> dict[str, Any]:
    start, end = _month_bounds(month)
    q = {"s": start, "e": end}

    def counts(column: str, keys: tuple[str, ...], join: str = "") -> dict[str, int]:
        rows = conn.execute(
            # SQL text from fixed fragments: column and join come from this function's own calls.
            # nosemgrep: nivasgo-sql-built-with-string-formatting
            f"""SELECT {column} AS k, count(*)::int AS n FROM authority_requests r {join}
                WHERE r.requested_at >= %(s)s AND r.requested_at < %(e)s GROUP BY 1""", q).fetchall()  # noqa: S608
        found = {r["k"]: r["n"] for r in rows}
        return {k: found.get(k, 0) for k in keys}

    one = lambda sql: conn.execute(sql, q).fetchone()["n"]  # noqa: E731
    return {
        "requests_received": one("""SELECT count(*)::int AS n FROM authority_requests
                                    WHERE requested_at >= %(s)s AND requested_at < %(e)s"""),
        "by_purpose": counts("r.purpose", ("missing_person", "investigation", "safety_inspection")),
        "by_scope": counts("r.scope", ("person", "register")),
        "by_authority_kind": counts("o.kind", ("police", "municipal", "other"),
                                    "JOIN authority_orgs o ON o.id = r.org_id"),
        "confidential": one("""SELECT count(*)::int AS n FROM authority_requests
                               WHERE confidential AND requested_at >= %(s)s AND requested_at < %(e)s"""),
        "approved": one("""SELECT count(*)::int AS n FROM authority_requests
                           WHERE approved_at >= %(s)s AND approved_at < %(e)s"""),
        "rejected": one("""SELECT count(*)::int AS n FROM authority_requests WHERE status = 'rejected'
                           AND closed_at >= %(s)s AND closed_at < %(e)s"""),
        "revoked": one("""SELECT count(*)::int AS n FROM authority_requests WHERE status = 'revoked'
                          AND closed_at >= %(s)s AND closed_at < %(e)s"""),
        "expired_undecided": one("""SELECT count(*)::int AS n FROM authority_requests WHERE status = 'expired'
                                    AND approved_at IS NULL AND closed_at >= %(s)s AND closed_at < %(e)s"""),
        "median_hours_to_approval": conn.execute(
            """SELECT round((percentile_cont(0.5) WITHIN GROUP (
                          ORDER BY extract(epoch FROM approved_at - requested_at) / 3600))::numeric, 1)::float AS h
               FROM authority_requests WHERE approved_at >= %(s)s AND approved_at < %(e)s""", q).fetchone()["h"],
        "people_disclosed": one("""SELECT count(DISTINCT s.resident_id)::int AS n FROM authority_disclosures d
                                   JOIN stays s ON s.id = d.stay_id
                                   WHERE d.first_seen_at >= %(s)s AND d.first_seen_at < %(e)s"""),
        "hostels_concerned": one("""SELECT count(DISTINCT property_id)::int AS n FROM authority_disclosures
                                    WHERE first_seen_at >= %(s)s AND first_seen_at < %(e)s"""),
        "exports": {k: one(f"""SELECT count(*)::int AS n FROM authority_exports WHERE kind = '{k}'
                               AND created_at >= %(s)s AND created_at < %(e)s""")  # noqa: S608
                    for k in ("compliance", "residents")},
        "authorities": one("""SELECT count(DISTINCT org_id)::int AS n FROM authority_requests
                              WHERE requested_at >= %(s)s AND requested_at < %(e)s"""),
    }


def publish_transparency(conn: psycopg.Connection, today: date | None = None) -> date | None:
    """On or after the 1st, freeze the month before (once). Returns the month published, if any."""
    today = today or datetime.now(IST).date()
    month = (today.replace(day=1) - timedelta(days=1)).replace(day=1)
    if conn.execute("SELECT 1 FROM transparency_reports WHERE month = %s", (month,)).fetchone():
        return None
    data = TransparencyData(**transparency_data(conn, month)).model_dump()
    conn.execute("INSERT INTO transparency_reports (month, data) VALUES (%s, %s) ON CONFLICT DO NOTHING",
                 (month, Jsonb(data)))
    return month
