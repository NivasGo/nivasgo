"""Authority access (docs/adr/0023): jurisdiction-scoped, read-only compliance views without resident data;
resident data only through a request with a legal reference, approved by two different NivasGo admins
(enforced in the database), for a fixed window; every view and export logged; watermarked exports; the
owner told unless confidential; a monthly transparency report with counts only."""
import hashlib
import io
from datetime import date

import psycopg
import pytest
from psycopg.rows import dict_row

from app import authority as au
from app import pdf
from app.config import Settings, settings
from app.pdf_text import label
from tests.conftest import TEST_DSN, make_user
from tests.test_stays_and_vacancy import move_in

# The SMS ways in are tested with mobile login on (MOBILE_LOGIN_ENABLED, docs/adr/0036 §2); off is tested in
# tests/test_email_signup.py.
pytestmark = pytest.mark.usefixtures("mobile_login_on")

OFFICER_A = "+919000600001"
OFFICER_B = "+919000600002"


def locality(db, slug):
    return str(db.execute("SELECT id FROM localities WHERE city_slug = 'hyderabad' AND slug = %s",
                          (slug,)).fetchone()[0])


def audits(db, action):
    return db.execute("SELECT count(*) FROM audit_log WHERE action = %s", (action,)).fetchone()[0]


@pytest.fixture()
def zone(client, db, world, girls_pg):
    """Org A covers Gachibowli (where girls_pg is, with two residents); org B covers Ameerpet."""
    admin = world["admin"]["h"]

    def org(name, slug):
        r = client.post("/v1/admin/authority-orgs", headers=admin, json={
            "name": name, "kind": "police", "jurisdiction": f"{name} zone", "city_slug": "hyderabad",
            "locality_ids": [locality(db, slug)]})
        assert r.status_code == 201, r.text
        return r.json()

    a, b = org("Cyberabad Police Gachibowli", "gachibowli"), org("Hyderabad Police Ameerpet", "ameerpet")
    h = world["owner"]["h"]
    beds = girls_pg["r101"]["beds"]
    assert move_in(client, h, beds[0]["id"]).status_code == 201  # Priya Reddy
    assert move_in(client, h, beds[1]["id"], full_name="Anjali Sharma", phone="+919000400002").status_code == 201
    return {
        "a": a, "b": b, "pid": girls_pg["property"]["id"],
        "officer_a": make_user(db, OFFICER_A, "Inspector A. Rao", [("authority_user", a["id"])], mfa=True),
        "officer_b": make_user(db, OFFICER_B, "SI B. Devi", [("authority_user", b["id"])], mfa=True),
        "admin1": world["admin"],
        "admin2": make_user(db, "+919000200005", "Second Officer", [("platform_admin", None)], mfa=True,
                            email=False),
    }


def ask(client, officer, **over):
    body = {"scope": "register", "purpose": "investigation", "legal_reference": "FIR 214/2026 PS Gachibowli, s.94 BNSS",
            "access_hours": 72} | over
    return client.post("/v1/authority/requests", headers=officer["h"], json=body)


def approve(client, admin, rid):
    return client.post(f"/v1/admin/authority-requests/{rid}/approve", headers=admin["h"], json={})


def approved(client, zone, **over):
    r = ask(client, zone["officer_a"], **({"property_id": zone["pid"]} | over))
    assert r.status_code == 201, r.text
    rid = r.json()["id"]
    assert approve(client, zone["admin1"], rid).status_code == 200
    assert approve(client, zone["admin2"], rid).status_code == 200
    return rid


# --- compliance views -------------------------------------------------------------------------------

def test_compliance_is_jurisdiction_scoped_and_never_shows_residents(client, db, zone):
    a, b = zone["officer_a"]["h"], zone["officer_b"]["h"]
    r = client.get("/v1/authority/properties", headers=a)
    assert r.status_code == 200
    items = r.json()["items"]
    assert [i["id"] for i in items] == [zone["pid"]]
    hostel = items[0]
    assert (hostel["beds_total"], hostel["beds_occupied"]) == (5, 2)
    assert hostel["police_registration"]["status"] == "missing" and hostel["badge"] == "none"
    assert hostel["cctv"]["overdue"] is True
    for secret in ("Priya", "Anjali", "+919000400001", "Guntur", "XXXX"):
        assert secret not in r.text
    assert client.get("/v1/authority/properties", headers=b).json()["items"] == []
    ov = client.get("/v1/authority/overview", headers=a).json()
    assert (ov["hostels"], ov["fire_noc_expired"], ov["cctv_problem"]) == (1, 1, 1)
    assert ov["org"]["localities"][0]["name"] == "Gachibowli"
    assert audits(db, "authority.properties_view") == 2 and audits(db, "authority.overview_view") == 1
    girls = client.get("/v1/authority/properties?gender_policy=boys", headers=a).json()["items"]
    assert girls == []


def test_officers_need_totp_and_reach_nothing_else(client, db, world, zone):
    no_totp = make_user(db, "+919000600003", "New Officer", [("authority_user", zone["a"]["id"])])
    assert client.get("/v1/authority/overview", headers=no_totp["h"]).json()["code"] == "totp_required"
    a = zone["officer_a"]["h"]
    assert client.get("/v1/admin/overview", headers=a).status_code == 403
    assert client.get(f"/v1/properties/{zone['pid']}/compliance", headers=a).status_code == 403
    assert client.get(f"/v1/properties/{zone['pid']}/exports/resident-register.csv", headers=a).status_code == 403
    for who in (world["owner"], world["admin"]):
        assert client.get("/v1/authority/overview", headers=who["h"]).status_code == 403
    # An organisation switched off: its officers see nothing.
    db.execute("UPDATE authority_orgs SET active = false WHERE id = %s", (zone["a"]["id"],))
    assert client.get("/v1/authority/overview", headers=a).json()["code"] == "authority_org_inactive"


# --- requests ---------------------------------------------------------------------------------------

def test_requests_need_a_legal_reference_and_stay_in_the_jurisdiction(client, zone):
    a, pid = zone["officer_a"], zone["pid"]
    assert ask(client, a, property_id=pid, legal_reference="FIR").status_code == 422
    assert ask(client, a).json()["code"] == "authority_property_required"
    assert ask(client, a, scope="person").json()["code"] == "authority_person_required"
    assert ask(client, a, property_id=pid, confidential=True).json()["code"] == \
        "authority_confidential_reason_required"
    assert ask(client, a, property_id=pid, access_hours=500).status_code == 422
    outside = ask(client, zone["officer_b"], property_id=pid)
    assert outside.status_code == 404 and outside.json()["code"] == "property_not_found"
    r = ask(client, a, property_id=pid)
    assert r.status_code == 201
    req = r.json()
    assert req["reference"].startswith("REQ-") and req["status"] == "requested" and req["approvals"] == 0
    assert req["access_open"] is False and req["property"] == "Sri Sai Ladies Hostel"


def test_two_different_admins_must_approve_before_anything_is_shown(client, db, zone):
    a, pid = zone["officer_a"], zone["pid"]
    rid = ask(client, a, property_id=pid).json()["id"]
    residents = f"/v1/authority/requests/{rid}/residents"
    closed = client.get(residents, headers=a["h"])
    assert closed.status_code == 409 and closed.json()["code"] == "authority_access_closed"
    assert client.get(f"{residents[:-10]}/residents.pdf", headers=a["h"]).status_code == 409

    first = approve(client, zone["admin1"], rid)
    assert first.status_code == 200 and first.json()["approvals"] == 1 and first.json()["status"] == "requested"
    again = approve(client, zone["admin1"], rid)
    assert again.status_code == 409 and again.json()["code"] == "authority_already_approved_by_you"
    assert client.get(residents, headers=a["h"]).status_code == 409
    assert approve(client, a, rid).status_code == 403  # an officer is not an approver

    second = approve(client, zone["admin2"], rid).json()
    assert second["status"] == "approved" and second["access_open"] and second["approvals"] == 2
    assert [x["approver"] for x in second["approvers"]] == ["Srini", "Second Officer"]
    r = client.get(residents, headers=a["h"])
    assert r.status_code == 200, r.text
    names = sorted(x["full_name"] for x in r.json()["residents"])
    assert names == ["Anjali Sharma", "Priya Reddy"]
    assert r.json()["residents"][0]["id_masked"].startswith("XXXX")
    assert audits(db, "authority.residents_view") == 1 and audits(db, "authority.approve") == 2
    assert db.execute("SELECT count(*) FROM authority_disclosures WHERE request_id = %s", (rid,)).fetchone()[0] == 2

    # The owner is told once, not on every view.
    client.get(residents, headers=a["h"])
    told = db.execute("""SELECT DISTINCT to_address FROM notifications_outbox
                         WHERE event_key = 'authority.access_notice'""").fetchall()
    assert ("+919000200001",) in told
    n = db.execute("SELECT count(*) FROM notifications_outbox WHERE event_key = 'authority.access_notice'"
                   ).fetchone()[0]
    client.get(residents, headers=a["h"])
    assert db.execute("SELECT count(*) FROM notifications_outbox WHERE event_key = 'authority.access_notice'"
                      ).fetchone()[0] == n
    # Another organisation never sees it.
    assert client.get(f"/v1/authority/requests/{rid}", headers=zone["officer_b"]["h"]).status_code == 404
    assert client.get(residents, headers=zone["officer_b"]["h"]).status_code == 404
    assert client.get("/v1/authority/requests", headers=zone["officer_b"]["h"]).json()["items"] == []


def test_the_database_enforces_two_person_approval(client, db, zone):
    rid = ask(client, zone["officer_a"], property_id=zone["pid"]).json()["id"]
    with pytest.raises(psycopg.errors.CheckViolation):  # no approvals: cannot be set to approved
        db.execute("UPDATE authority_requests SET status = 'approved', approved_at = now(), "
                   "access_expires_at = now() + interval '72 hours' WHERE id = %s", (rid,))
    with pytest.raises(psycopg.errors.CheckViolation):  # the requester never approves
        db.execute("INSERT INTO authority_request_approvals (request_id, approver_id) VALUES (%s, %s)",
                   (rid, zone["officer_a"]["id"]))
    with pytest.raises(psycopg.errors.CheckViolation):  # only platform admins approve
        db.execute("INSERT INTO authority_request_approvals (request_id, approver_id) VALUES (%s, %s)",
                   (rid, zone["officer_b"]["id"]))
    db.execute("INSERT INTO authority_request_approvals (request_id, approver_id) VALUES (%s, %s)",
               (rid, zone["admin1"]["id"]))
    with pytest.raises(psycopg.errors.CheckViolation):  # one approval is not enough
        db.execute("UPDATE authority_requests SET status = 'approved', approved_at = now(), "
                   "access_expires_at = now() + interval '72 hours' WHERE id = %s", (rid,))
    with pytest.raises(psycopg.errors.CheckViolation):  # approvals are never removed
        db.execute("DELETE FROM authority_request_approvals WHERE request_id = %s", (rid,))
    with pytest.raises(psycopg.errors.CheckViolation):  # requests are never deleted
        db.execute("DELETE FROM authority_requests WHERE id = %s", (rid,))
    with pytest.raises(psycopg.errors.CheckViolation):  # nor edited
        db.execute("UPDATE authority_requests SET legal_reference = 'something else' WHERE id = %s", (rid,))


def test_a_hostel_outside_the_jurisdiction_cannot_be_named_even_in_sql(client, db, zone):
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("""INSERT INTO authority_requests (org_id, requested_by, scope, property_id, purpose,
                                                      legal_reference, access_hours)
                      VALUES (%s, %s, 'register', %s, 'investigation', 'FIR 1/2026', 24)""",
                   (zone["b"]["id"], zone["officer_b"]["id"], zone["pid"]))


def test_access_ends_with_the_window_or_a_revocation(client, db, zone):
    a = zone["officer_a"]
    rid = approved(client, zone, access_hours=24)
    residents = f"/v1/authority/requests/{rid}/residents"
    assert client.get(residents, headers=a["h"]).status_code == 200
    # The window ends (moved into the past for the test; the API can never change it).
    db.execute("ALTER TABLE authority_requests DISABLE TRIGGER authority_request_transitions")
    db.execute("""UPDATE authority_requests SET approved_at = now() - interval '25 hours',
                  access_expires_at = now() - interval '1 hour' WHERE id = %s""", (rid,))
    db.execute("ALTER TABLE authority_requests ENABLE TRIGGER authority_request_transitions")
    assert client.get(residents, headers=a["h"]).json()["code"] == "authority_access_closed"
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        assert au.expire(c)["windows"] == 1
    assert client.get(f"/v1/authority/requests/{rid}", headers=a["h"]).json()["status"] == "expired"

    rid2 = approved(client, zone)
    short = client.post(f"/v1/admin/authority-requests/{rid2}/revoke", headers=zone["admin1"]["h"],
                        json={"reason": "no"})
    assert short.status_code == 422
    r = client.post(f"/v1/admin/authority-requests/{rid2}/revoke", headers=zone["admin2"]["h"],
                    json={"reason": "Case closed by the court"})
    assert r.status_code == 200 and r.json()["status"] == "revoked"
    seen = client.get(f"/v1/authority/requests/{rid2}", headers=a["h"]).json()
    assert seen["close_reason"] == "Case closed by the court" and seen["access_open"] is False
    assert client.get(f"/v1/authority/requests/{rid2}/residents", headers=a["h"]).status_code == 409
    again = client.post(f"/v1/admin/authority-requests/{rid2}/revoke", headers=zone["admin2"]["h"],
                        json={"reason": "Case closed by the court"})
    assert again.json()["code"] == "authority_request_closed"
    assert audits(db, "authority.revoke") == 1


def test_rejection_is_final_and_undecided_requests_expire(client, db, zone):
    a = zone["officer_a"]
    rid = ask(client, a, property_id=zone["pid"]).json()["id"]
    r = client.post(f"/v1/admin/authority-requests/{rid}/reject", headers=zone["admin1"]["h"],
                    json={"reason": "The FIR number does not match the station"})
    assert r.status_code == 200 and r.json()["status"] == "rejected"
    assert approve(client, zone["admin2"], rid).json()["code"] == "authority_request_closed"
    assert client.get(f"/v1/authority/requests/{rid}", headers=a["h"]).json()["close_reason"] \
        == "The FIR number does not match the station"

    old = ask(client, a, property_id=zone["pid"]).json()["id"]
    db.execute("UPDATE authority_requests SET requested_at = now() - interval '8 days' WHERE id = %s", (old,))
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        assert au.expire(c)["undecided"] == 1
    assert client.get(f"/v1/authority/requests/{old}", headers=a["h"]).json()["status"] == "expired"


def test_one_named_person_matches_name_and_phone_and_confidential_skips_the_owner(client, db, zone):
    a = zone["officer_a"]
    rid = approved(client, zone, scope="person", property_id=None, person_name="  priya   REDDY ",
                   purpose="missing_person", confidential=True,
                   confidential_reason="Tipping off the hostel could put her at risk")
    rows = client.get(f"/v1/authority/requests/{rid}/residents", headers=a["h"]).json()["residents"]
    assert [r["full_name"] for r in rows] == ["Priya Reddy"]
    assert db.execute("SELECT count(*) FROM notifications_outbox WHERE event_key = 'authority.access_notice'"
                      ).fetchone()[0] == 0  # confidential: the owner is not told
    wrong_phone = approved(client, zone, scope="person", property_id=None, person_name="Priya Reddy",
                           person_phone="+919000999999")
    assert client.get(f"/v1/authority/requests/{wrong_phone}/residents", headers=a["h"]).json()["residents"] == []
    # Org B covers another area: the same name finds nobody there.
    b_req = client.post("/v1/authority/requests", headers=zone["officer_b"]["h"], json={
        "scope": "person", "person_name": "Priya Reddy", "purpose": "missing_person",
        "legal_reference": "Missing person report 77/2026", "access_hours": 24}).json()["id"]
    approve(client, zone["admin1"], b_req)
    approve(client, zone["admin2"], b_req)
    assert client.get(f"/v1/authority/requests/{b_req}/residents", headers=zone["officer_b"]["h"]
                      ).json()["residents"] == []


# --- exports ----------------------------------------------------------------------------------------

def test_exports_are_watermarked_recorded_and_audited(client, db, zone):
    a = zone["officer_a"]
    rid = approved(client, zone)
    number = client.get(f"/v1/authority/requests/{rid}", headers=a["h"]).json()["reference"]
    r = client.get(f"/v1/authority/requests/{rid}/residents.pdf", headers=a["h"])
    assert r.status_code == 200 and r.content.startswith(b"%PDF")
    assert r.headers["cache-control"] == "no-store"
    export_id = r.headers["x-export-id"]
    row = db.execute("SELECT kind, request_id::text, row_count, sha256 FROM authority_exports WHERE id = %s",
                     (export_id,)).fetchone()
    assert row == ("residents", rid, 2, hashlib.sha256(r.content).hexdigest())
    assert audits(db, "authority.export_residents") == 1 and audits(db, "authority.residents_export") == 1

    c = client.get("/v1/authority/properties/export.pdf?language=te", headers=a["h"])
    assert c.status_code == 200 and c.content.startswith(b"%PDF")
    assert db.execute("SELECT kind FROM authority_exports WHERE id = %s", (c.headers["x-export-id"],)
                      ).fetchone()[0] == "compliance"
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("DELETE FROM authority_exports WHERE id = %s", (export_id,))

    # The watermark: organisation, REQ-number, officer, time, export id, "do not share", on every page.
    import uuid

    from app import refs
    eid = uuid.uuid4()
    mark = au._watermark("en", org="Cyberabad Police Gachibowli", officer="Inspector A. Rao", ref=number,
                         export_id=eid)
    for part in ("Cyberabad Police Gachibowli", number, "Inspector A. Rao", refs.from_uuid("EX", eid),
                 "do not share"):
        assert part in mark
    html = pdf.table_html(title="t", subtitle="s", columns=[("A", False)], rows=[["x"]], footer="f",
                          language="en", watermark=mark)
    assert 'class="wm"' in html and html.count("Cyberabad Police Gachibowli") >= 3  # diagonal, line, footer


# --- admin ------------------------------------------------------------------------------------------

def test_only_platform_admins_manage_orgs_and_approve(client, db, world, zone):
    support = make_user(db, "+919000200111", "Support", [("support", None)], mfa=True)
    assert client.get("/v1/admin/authority-orgs", headers=support["h"]).status_code == 403
    assert client.get("/v1/admin/authority-requests", headers=support["h"]).status_code == 403
    wrong_city = client.post("/v1/admin/authority-orgs", headers=world["admin"]["h"], json={
        "name": "Vijayawada Police", "kind": "police", "jurisdiction": "One Town", "city_slug": "vijayawada",
        "locality_ids": [locality(db, "gachibowli")]})
    assert wrong_city.status_code in (404, 422)
    r = client.put(f"/v1/admin/authority-orgs/{zone['a']['id']}/localities", headers=world["admin"]["h"],
                   json={"locality_ids": [locality(db, "gachibowli"), locality(db, "kondapur")]})
    assert r.status_code == 200 and {x["name"] for x in r.json()["localities"]} == {"Gachibowli", "Kondapur"}
    detail = db.execute("SELECT detail FROM audit_log WHERE action = 'authority.org_localities'").fetchone()[0]
    assert detail["added"] == [locality(db, "kondapur")] and detail["removed"] == []
    orgs = client.get("/v1/admin/authority-orgs", headers=world["admin"]["h"]).json()
    assert {o["name"]: o["officers"] for o in orgs}["Cyberabad Police Gachibowli"] == 1

    rid = ask(client, zone["officer_a"], property_id=zone["pid"]).json()["id"]
    queue = client.get("/v1/admin/authority-requests?state=waiting", headers=world["admin"]["h"]).json()["items"]
    assert [q["id"] for q in queue] == [rid] and queue[0]["requested_by"] == "Inspector A. Rao"
    assert client.get("/v1/admin/overview", headers=world["admin"]["h"]).json()["authority_requests_waiting"] == 1


# --- transparency -----------------------------------------------------------------------------------

def test_monthly_transparency_report_has_counts_only(client, db, zone):
    rid = approved(client, zone)
    client.get(f"/v1/authority/requests/{rid}/residents", headers=zone["officer_a"]["h"])
    rejected = ask(client, zone["officer_a"], property_id=zone["pid"]).json()["id"]
    client.post(f"/v1/admin/authority-requests/{rejected}/reject", headers=zone["admin1"]["h"],
                json={"reason": "Not enough detail in the notice"})
    today = date.today()
    next_month = (today.replace(day=28) + __import__("datetime").timedelta(days=4)).replace(day=1)
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        assert au.publish_transparency(c, next_month) == today.replace(day=1)
        assert au.publish_transparency(c, next_month) is None  # once per month
    r = client.get("/v1/transparency-reports")  # public, no login
    assert r.status_code == 200
    data = r.json()[0]["data"]
    assert data["requests_received"] == 2 and data["approved"] == 1 and data["rejected"] == 1
    assert data["by_scope"] == {"person": 0, "register": 2} and data["by_authority_kind"]["police"] == 2
    assert data["people_disclosed"] == 2 and data["hostels_concerned"] == 1 and data["authorities"] == 1
    for secret in ("Priya", "FIR", "Sri Sai", "Cyberabad", "+91"):
        assert secret not in r.text
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("UPDATE transparency_reports SET data = '{}'::jsonb")


# --- one named person: exactly one resident, or nothing ----------------------------------------------

def disclosures(db, rid):
    return db.execute("SELECT count(*) FROM authority_disclosures WHERE request_id = %s", (rid,)).fetchone()[0]


def test_a_named_person_is_shown_only_when_exactly_one_resident_matches(client, db, world, zone, girls_pg):
    a, admin = zone["officer_a"], zone["admin1"]
    # A second "Priya Reddy" (another person) moves into the same hostel.
    third = girls_pg["r102"]["beds"][0]["id"]
    assert move_in(client, world["owner"]["h"], third, full_name="Priya  Reddy", phone="+919000400003",
                   permanent_address="Nellore, AP").status_code == 201

    first = ask(client, a, scope="person", property_id=None, person_name="Priya Reddy", purpose="missing_person")
    rid = first.json()["id"]
    # Approvers see the current match count (numbers only) before approving.
    queue = client.get("/v1/admin/authority-requests?state=waiting", headers=admin["h"]).json()["items"]
    item = next(q for q in queue if q["id"] == rid)
    assert (item["current_matches"], item["current_match_hostels"]) == (2, 1)
    approve(client, admin, rid)
    approve(client, zone["admin2"], rid)

    r = client.get(f"/v1/authority/requests/{rid}/residents", headers=a["h"])
    assert r.status_code == 409 and r.json()["code"] == "too_many_matches"
    assert r.json()["counts"] == {"matches": 2, "hostels": 1}
    for secret in ("Priya", "+919000400001", "+919000400003", "Guntur", "Nellore", "XXXX", "Sri Sai"):
        assert secret not in r.text
    assert disclosures(db, rid) == 0  # nothing disclosed
    pdf_r = client.get(f"/v1/authority/requests/{rid}/residents.pdf", headers=a["h"])
    assert pdf_r.status_code == 409 and pdf_r.json()["code"] == "too_many_matches"
    assert db.execute("SELECT count(*) FROM authority_exports WHERE request_id = %s", (rid,)).fetchone()[0] == 0
    # ...but the read is recorded, with the counts.
    detail = db.execute("""SELECT detail FROM audit_log WHERE action = 'authority.residents_view'
                           AND detail->>'outcome' = 'too_many_matches'""").fetchone()[0]
    assert (detail["matches"], detail["hostels"], detail["rows"]) == (2, 1, 0)

    # The officer narrows it with a NEW request that references the first and adds the mobile.
    narrowed = ask(client, a, scope="person", property_id=None, person_name="Priya Reddy", purpose="missing_person",
                   person_phone="+919000400001", follows_request_id=rid)
    assert narrowed.status_code == 201 and narrowed.json()["follows_reference"] == first.json()["reference"]
    rid2 = narrowed.json()["id"]
    queue = client.get("/v1/admin/authority-requests?state=waiting", headers=admin["h"]).json()["items"]
    assert next(q for q in queue if q["id"] == rid2)["current_matches"] == 1
    approve(client, admin, rid2)
    approve(client, zone["admin2"], rid2)
    body = client.get(f"/v1/authority/requests/{rid2}/residents", headers=a["h"]).json()
    assert body["matches"] == 1 and len(body["residents"]) == 1
    assert body["residents"][0]["phone"] == "+919000400001"
    assert disclosures(db, rid2) == 1
    # A request can only follow one of your own organisation's requests.
    other = ask(client, zone["officer_b"], scope="person", property_id=None, person_name="Priya Reddy",
                follows_request_id=rid)
    assert other.status_code == 404

    # The database refuses a second person under a one-person request, whatever the API does.
    other_stay = db.execute("""SELECT s.id, s.resident_id FROM stays s JOIN residents r ON r.id = s.resident_id
                               WHERE r.phone = '+919000400003'""").fetchone()
    pid = zone["pid"]
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("""INSERT INTO authority_disclosures (request_id, stay_id, property_id, resident_id, fields)
                      VALUES (%s, %s, %s, %s, ARRAY['full_name'])""", (rid2, other_stay[0], pid, other_stay[1]))


def test_no_match_says_so_and_still_records_the_read(client, db, zone):
    a = zone["officer_a"]
    rid = approved(client, zone, scope="person", property_id=None, person_name="Nobody Of That Name")
    r = client.get(f"/v1/authority/requests/{rid}/residents", headers=a["h"])
    assert r.status_code == 200 and r.json()["residents"] == [] and r.json()["matches"] == 0
    detail = db.execute("""SELECT detail FROM audit_log WHERE action = 'authority.residents_view'
                           AND entity_id = %s""", (rid,)).fetchone()[0]
    assert detail["outcome"] == "no_match" and detail["matches"] == 0
    assert disclosures(db, rid) == 0


# --- purpose-based fields -----------------------------------------------------------------------------

RESTRICTED = ("phone", "id_type", "id_masked", "permanent_address", "occupation", "employer_or_institute",
              "emergency_contact_name", "emergency_contact_phone")
RESTRICTED_VALUES = ("+919000400001", "+919000400099", "XXXX", "Guntur", "IT employee", "Infosys", "Ravi Reddy",
                     "aadhaar")


def squash(text: str) -> str:
    return "".join(text.split())


def pdf_text(content: bytes) -> str:
    """The PDF's text with all whitespace removed (narrow columns wrap values over lines)."""
    from pypdf import PdfReader

    return squash("".join(page.extract_text() or "" for page in PdfReader(io.BytesIO(content)).pages))


def test_a_safety_inspection_sees_only_who_is_in_which_bed(client, db, zone):
    a = zone["officer_a"]
    rid = approved(client, zone, purpose="safety_inspection")
    r = client.get(f"/v1/authority/requests/{rid}/residents", headers=a["h"])
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["fields"] == list(au.SAFETY_FIELDS)
    for row in body["residents"]:
        assert set(row) == {"property", "locality", "full_name", "gender", "room", "bed", "move_in_date",
                            "police_verification"}
    for key in RESTRICTED:
        assert f'"{key}"' not in r.text
    for value in RESTRICTED_VALUES:
        assert value not in r.text
    assert sorted(x["full_name"] for x in body["residents"]) == ["Anjali Sharma", "Priya Reddy"]

    # The PDF: the same names, none of the restricted columns or values.
    p = client.get(f"/v1/authority/requests/{rid}/residents.pdf", headers=a["h"])
    assert p.status_code == 200
    text = pdf_text(p.content)
    assert "PriyaReddy" in text and squash(label("COL_POLICE", "en")) in text
    for col in ("COL_PHONE", "COL_ID", "COL_ADDRESS", "COL_WORK", "COL_EMERGENCY"):
        assert squash(label(col, "en")) not in text
    for value in RESTRICTED_VALUES:
        assert squash(value) not in text

    # The disclosure record carries the same fields, and the database refuses more.
    stored = db.execute("SELECT DISTINCT fields FROM authority_disclosures WHERE request_id = %s", (rid,)).fetchall()
    assert stored == [(list(au.SAFETY_FIELDS),)]
    stay = db.execute("SELECT stay_id, property_id, resident_id FROM authority_disclosures WHERE request_id = %s",
                      (rid,)).fetchone()
    rid2 = approved(client, zone, purpose="safety_inspection")
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("""INSERT INTO authority_disclosures (request_id, stay_id, property_id, resident_id, fields)
                      VALUES (%s, %s, %s, %s, ARRAY['full_name', 'phone'])""", (rid2, *stay))


def test_investigation_and_missing_person_keep_the_full_set(client, db, zone):
    a = zone["officer_a"]
    for purpose in ("investigation", "missing_person"):
        rid = approved(client, zone, purpose=purpose)
        body = client.get(f"/v1/authority/requests/{rid}/residents", headers=a["h"]).json()
        assert body["fields"] == list(au.FULL_FIELDS)
        priya = next(x for x in body["residents"] if x["full_name"] == "Priya Reddy")
        assert priya["phone"] == "+919000400001" and priya["permanent_address"] == "Guntur, AP"
        text = pdf_text(client.get(f"/v1/authority/requests/{rid}/residents.pdf", headers=a["h"]).content)
        assert squash(label("COL_PHONE", "en")) in text and "+919000400001" in text and "XXXX-XXXX-4321" in text
        stored = db.execute("SELECT DISTINCT fields FROM authority_disclosures WHERE request_id = %s",
                            (rid,)).fetchall()
        assert stored == [(list(au.FULL_FIELDS),)]


# --- officer onboarding -------------------------------------------------------------------------------

def grant(client, admin, phone, org_id, note="Letter from SHO Gachibowli, ref L/12/2026"):
    body = {"phone": phone, "role": "authority_user", "authority_org_id": org_id}
    return client.post("/v1/role-grants", headers=admin["h"], json=body | ({"verification_note": note}
                                                                             if note is not None else {}))


def person(db, phone, email, verified=True):
    return db.execute("""INSERT INTO users (phone, name, email, email_verified_at)
                         VALUES (%s, 'SI K. Rao', %s, CASE WHEN %s THEN now() END) RETURNING id""",
                      (phone, email, verified)).fetchone()[0]


def test_granting_authority_user_needs_a_verified_government_email_and_a_note(client, db, zone):
    admin, org = zone["admin1"], zone["a"]["id"]
    # No account at all: not created for an officer.
    r = grant(client, admin, "+919000600010", org)
    assert r.status_code == 422 and r.json()["code"] == "authority_email_not_government"
    assert db.execute("SELECT count(*) FROM users WHERE phone = '+919000600010'").fetchone()[0] == 0
    for i, (email, verified) in enumerate((("si.rao@gmail.com", True), ("si.k.rao@tspolice.gov.in", False),
                                           ("si.rao@notgov.in", True), ("si.rao@gov.in.example.com", True))):
        phone = f"+91900060002{i}"
        person(db, phone, email, verified)
        assert grant(client, admin, phone, org).json()["code"] == "authority_email_not_government", email

    person(db, "+919000600030", "si.rao@tspolice.gov.in")
    assert grant(client, admin, "+919000600030", org, note=None).json()["code"] == \
        "authority_verification_note_required"
    assert grant(client, admin, "+919000600030", org, note="  ok ").json()["code"] == \
        "authority_verification_note_required"
    assert grant(client, admin, "+919000600030", org, note="x" * 301).status_code == 422
    r = grant(client, admin, "+919000600030", org)
    assert r.status_code == 201, r.text
    assert r.json()["verification_note"] == "Letter from SHO Gachibowli, ref L/12/2026"
    assert db.execute("SELECT verification_note FROM role_grants WHERE id = %s", (r.json()["id"],)).fetchone()[0] \
        == "Letter from SHO Gachibowli, ref L/12/2026"
    assert audits(db, "authority.officer_grant") == 1
    # nic.in is on the default list too.
    person(db, "+919000600031", "officer@hyd.nic.in")
    assert grant(client, admin, "+919000600031", org).status_code == 201
    # The database refuses a grant without the note, even in raw SQL.
    uid = person(db, "+919000600032", "x@police.gov.in")
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("INSERT INTO role_grants (user_id, role, authority_org_id) VALUES (%s, 'authority_user', %s)",
                   (uid, org))


def test_the_email_domain_list_is_configurable_with_suffix_match(monkeypatch):
    monkeypatch.setenv("AUTHORITY_EMAIL_DOMAINS", " tspolice.gov.in , .appolice.gov.in,")
    assert Settings().authority_email_domains == ("tspolice.gov.in", "appolice.gov.in")
    monkeypatch.delenv("AUTHORITY_EMAIL_DOMAINS")
    assert Settings().authority_email_domains == ("gov.in", "nic.in")
    monkeypatch.setattr(settings, "authority_email_domains", ("tspolice.gov.in",))
    assert au.is_government_email("a@tspolice.gov.in") and au.is_government_email("a@cyb.tspolice.gov.in")
    assert not au.is_government_email("a@mha.gov.in") and not au.is_government_email("a@xtspolice.gov.in")
    assert not au.is_government_email(None) and not au.is_government_email("tspolice.gov.in")


def test_other_admins_are_emailed_when_an_org_is_created_or_an_officer_added(client, db, world, zone):
    admin = zone["admin1"]
    third = make_user(db, "+919000200006", "Third Admin", [("platform_admin", None)], mfa=True,
                      email="third.admin@nivasgo.example")
    db.execute("UPDATE users SET email = 'srini@nivasgo.example', email_verified_at = now() WHERE id = %s",
               (admin["id"],))

    def sent(event):
        return {r[0] for r in db.execute("SELECT to_address FROM notifications_outbox WHERE event_key = %s",
                                         (event,)).fetchall()}

    r = client.post("/v1/admin/authority-orgs", headers=admin["h"], json={
        "name": "Cyberabad Police Madhapur", "kind": "police", "jurisdiction": "Madhapur zone",
        "city_slug": "hyderabad", "locality_ids": [locality(db, "madhapur")]})
    assert r.status_code == 201
    assert sent("admin.authority_org_created") == {"third.admin@nivasgo.example"}  # not the admin who did it
    assert audits(db, "authority.org_create") == 3  # two in the fixture, this one

    person(db, "+919000600040", "si.devi@tspolice.gov.in")
    assert grant(client, admin, "+919000600040", r.json()["id"]).status_code == 201
    assert sent("admin.authority_officer_added") == {"third.admin@nivasgo.example"}
    assert third["id"] != admin["id"]


def test_an_officer_never_holds_a_platform_role(client, db, world, zone):
    admin, org = zone["admin1"], zone["a"]["id"]
    # A platform admin cannot be made an officer...
    db.execute("UPDATE users SET email = 'second@tspolice.gov.in', email_verified_at = now() WHERE id = %s",
               (zone["admin2"]["id"],))
    r = grant(client, admin, "+919000200005", org)
    assert r.status_code == 409 and r.json()["code"] == "authority_role_conflict"
    # ...nor an officer given a platform role.
    for role in ("platform_admin", "support", "finance", "moderator"):
        r = client.post("/v1/role-grants", headers=admin["h"], json={"phone": OFFICER_A, "role": role})
        assert r.status_code == 409 and r.json()["code"] == "authority_role_conflict", role
    # The database refuses both, whatever the API does.
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("""INSERT INTO role_grants (user_id, role, authority_org_id, verification_note)
                      VALUES (%s, 'authority_user', %s, 'Letter from the SHO')""", (zone["admin2"]["id"], org))
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("INSERT INTO role_grants (user_id, role) VALUES (%s, 'support')", (zone["officer_a"]["id"],))
    # Once the officer grant is revoked, the person may join the team.
    g = db.execute("SELECT id FROM role_grants WHERE user_id = %s AND role = 'authority_user'",
                   (zone["officer_a"]["id"],)).fetchone()[0]
    assert client.post(f"/v1/role-grants/{g}/revoke", headers=admin["h"],
                       json={"reason": "Transferred out of the station"}).status_code == 200
    assert client.post("/v1/role-grants", headers=admin["h"],
                       json={"phone": OFFICER_A, "role": "support"}).status_code == 201


def test_an_officer_cannot_move_to_a_non_government_email(client, db, zone):
    """#15 review (follow-up to #13): the government email is how an officer was vetted, so they cannot swap it
    for a personal one; a NivasGo admin changes it with them (409 authority_email_required)."""
    officer = zone["officer_a"]  # no password yet: the rule answers before "set a password"
    r = client.post("/v1/me/contact/code", headers=officer["h"], json={"email": "inspector.rao@gmail.com"})
    assert r.status_code == 409 and r.json()["code"] == "authority_email_required"
    assert db.execute("SELECT count(*) FROM notifications_outbox WHERE to_address = 'inspector.rao@gmail.com'"
                      ).fetchone()[0] == 0  # no code was sent to it
    with_pw = make_user(db, "+919000200031", "SI C. Rao", [("authority_user", zone["a"]["id"])], mfa=True,
                        password="Long enough passphrase 1")
    r = client.post("/v1/me/contact/code", headers=with_pw["h"], json={"email": "inspector.rao@gmail.com"})
    assert r.status_code == 409 and r.json()["code"] == "authority_email_required"
    # Another government address is fine.
    r = client.post("/v1/me/contact/code", headers=with_pw["h"], json={"email": "c.rao@cyberabad.tspolice.gov.in"})
    assert r.status_code == 202

    # The code step checks too: a code sent before the person became an officer cannot finish the change.
    later = make_user(db, "+919000200032", "SI D. Rao", [("tenant", None)], email="d.rao@tspolice.gov.in",
                      password="Long enough passphrase 1")
    assert client.post("/v1/me/contact/code", headers=later["h"], json={"email": "d.rao@gmail.com"}
                       ).status_code == 202
    code = db.execute("""SELECT variables->>'code' FROM notifications_outbox WHERE to_address = 'd.rao@gmail.com'
                         ORDER BY id DESC LIMIT 1""").fetchone()[0]
    db.execute("""INSERT INTO role_grants (user_id, role, authority_org_id, verification_note)
                  VALUES (%s, 'authority_user', %s, 'Letter from the SHO, ref TEST/2')""",
               (later["id"], zone["a"]["id"]))
    r = client.post("/v1/me/contact/verify", headers=later["h"], json={"email": "d.rao@gmail.com", "code": code})
    assert r.status_code == 409 and r.json()["code"] == "authority_email_required"
    assert db.execute("SELECT email FROM users WHERE id = %s", (later["id"],)).fetchone()[0] == "d.rao@tspolice.gov.in"
