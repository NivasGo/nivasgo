"""Authority access (docs/adr/0023): jurisdiction-scoped, read-only compliance views without resident data;
resident data only through a request with a legal reference, approved by two different NivasGo admins
(enforced in the database), for a fixed window; every view and export logged; watermarked exports; the
owner told unless confidential; a monthly transparency report with counts only."""
import hashlib
from datetime import date

import psycopg
import pytest
from psycopg.rows import dict_row

from app import authority as au
from app import pdf
from tests.conftest import TEST_DSN, make_user
from tests.test_stays_and_vacancy import move_in

OFFICER_A = "+919700000001"
OFFICER_B = "+919700000002"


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
    assert move_in(client, h, beds[1]["id"], full_name="Anjali Sharma", phone="+919876500002").status_code == 201
    return {
        "a": a, "b": b, "pid": girls_pg["property"]["id"],
        "officer_a": make_user(db, OFFICER_A, "Inspector A. Rao", [("authority_user", a["id"])], mfa=True),
        "officer_b": make_user(db, OFFICER_B, "SI B. Devi", [("authority_user", b["id"])], mfa=True),
        "admin1": world["admin"],
        "admin2": make_user(db, "+919800000005", "Second Officer", [("platform_admin", None)], mfa=True),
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
    for secret in ("Priya", "Anjali", "+919876500001", "Guntur", "XXXX"):
        assert secret not in r.text
    assert client.get("/v1/authority/properties", headers=b).json()["items"] == []
    ov = client.get("/v1/authority/overview", headers=a).json()
    assert (ov["hostels"], ov["fire_noc_expired"], ov["cctv_problem"]) == (1, 1, 1)
    assert ov["org"]["localities"][0]["name"] == "Gachibowli"
    assert audits(db, "authority.properties_view") == 2 and audits(db, "authority.overview_view") == 1
    girls = client.get("/v1/authority/properties?gender_policy=boys", headers=a).json()["items"]
    assert girls == []


def test_officers_need_totp_and_reach_nothing_else(client, db, world, zone):
    no_totp = make_user(db, "+919700000003", "New Officer", [("authority_user", zone["a"]["id"])])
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
    assert ("+919800000001",) in told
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
                           person_phone="+919999999999")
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
    eid = uuid.uuid4()
    mark = au._watermark("en", org="Cyberabad Police Gachibowli", officer="Inspector A. Rao", ref=number,
                         export_id=eid)
    for part in ("Cyberabad Police Gachibowli", number, "Inspector A. Rao", str(eid)[:8].upper(),
                 "do not share"):
        assert part in mark
    html = pdf.table_html(title="t", subtitle="s", columns=[("A", False)], rows=[["x"]], footer="f",
                          language="en", watermark=mark)
    assert 'class="wm"' in html and html.count("Cyberabad Police Gachibowli") >= 3  # diagonal, line, footer


# --- admin ------------------------------------------------------------------------------------------

def test_only_platform_admins_manage_orgs_and_approve(client, db, world, zone):
    support = make_user(db, "+919800000111", "Support", [("support", None)], mfa=True)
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
