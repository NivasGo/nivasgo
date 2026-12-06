"""Complaints (docs/adr/0032 §4; migration 052): a resident with a current stay raises one and follows the
timeline; owners and wardens see all, assign, update and close; staff see only theirs with the room and no names;
reopen within 7 days; another operator gets 404; CP- references; audit rows; push + email, never SMS."""
from datetime import date, timedelta

import pytest

from tests.conftest import make_user, resident

TENANT_PHONE = "+919000400031"


@pytest.fixture()
def home(client, db, world, girls_pg):
    """A resident with an account (her verified mobile is the resident's phone) and a current stay in 101."""
    h = world["owner"]["h"]
    stay = client.post("/v1/stays/move-in", headers=h, json={
        "bed_id": girls_pg["r101"]["beds"][0]["id"], "resident": resident(phone=TENANT_PHONE),
        "move_in_date": str(date.today() - timedelta(days=20))})
    assert stay.status_code == 201, stay.text
    tenant = make_user(db, TENANT_PHONE, "Priya Reddy", [("tenant", None)], email="priya@example.com")
    db.execute("UPDATE users SET email_verified_at = now() WHERE id = %s", (tenant["id"],))
    return {"tenant": tenant, "stay": stay.json(), "pid": girls_pg["property"]["id"]}


def _raise(client, tenant, **over):
    body = {"category": "plumbing", "description": "The tap in the bathroom keeps leaking at night."} | over
    r = client.post("/v1/me/complaints", headers=tenant["h"], json=body)
    assert r.status_code == 201, r.text
    return r.json()


def _outbox(db, event):
    return db.execute("SELECT channel FROM notifications_outbox WHERE event_key = %s ORDER BY id",
                      (event,)).fetchall()


def test_a_resident_raises_and_follows_the_timeline(client, db, world, home):
    mine = client.get("/v1/me/complaints", headers=home["tenant"]["h"]).json()
    assert mine["can_raise"] and mine["property_name"] == "Sri Sai Ladies Hostel" and mine["items"] == []
    c = _raise(client, home["tenant"])
    assert c["ref"].startswith("CP-") and len(c["ref"]) == 9 and c["status"] == "open"
    assert c["room"] == "101" and c["resident_first_name"] is None and not c["has_photo"]
    assert [e["status"] for e in c["events"]] == ["open"] and c["events"][0]["by_role"] == "resident"
    # the owner and the warden are told by push (once they have the app) and email, never SMS
    channels = {r[0] for r in _outbox(db, "complaint.raised")}
    assert channels <= {"push_expo", "email_ses"} and "email_ses" in channels
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'complaint.raise'").fetchone()[0] == 1

    h = world["owner"]["h"]
    listed = client.get("/v1/complaints", headers=h).json()
    assert listed["open_count"] == 1 and listed["items"][0]["resident_first_name"] == "Priya"
    assert listed["items"][0]["open_days"] == 0
    r = client.post(f"/v1/complaints/{c['id']}/assign", headers=h,
                    json={"assignee_id": str(world["staff"]["id"]), "note": "Raju will look at it today."})
    assert r.status_code == 200 and r.json()["status"] == "assigned", r.text
    detail = client.get(f"/v1/me/complaints/{c['id']}", headers=home["tenant"]["h"]).json()
    assert [e["status"] for e in detail["events"]] == ["open", "assigned"]
    assert detail["events"][1]["note"] == "Raju will look at it today."
    assert detail["events"][1]["by_role"] == "owner" and detail["events"][1]["by_name"] is None
    assert detail["assignee"]["name"] is None and detail["assignee"]["role"] == "staff"
    assert "email_ses" in {r[0] for r in _outbox(db, "complaint.updated")}
    assert {r[0] for r in _outbox(db, "complaint.updated")} <= {"push_expo", "email_ses"}


def test_staff_see_only_assigned_ones_with_the_room_and_no_names(client, world, home):
    c = _raise(client, home["tenant"])
    other = _raise(client, home["tenant"], category="food", description="Dinner was cold three days in a row.")
    staff = world["staff"]
    assert client.get("/v1/complaints", headers=staff["h"]).json()["items"] == []
    client.post(f"/v1/complaints/{c['id']}/assign", headers=world["owner"]["h"],
                json={"assignee_id": str(staff["id"])})
    seen = client.get("/v1/complaints", headers=staff["h"]).json()["items"]
    assert [i["id"] for i in seen] == [c["id"]]
    assert seen[0]["resident_first_name"] is None and seen[0]["room"] == "101"
    assert client.get(f"/v1/complaints/{other['id']}", headers=staff["h"]).status_code == 404
    detail = client.get(f"/v1/complaints/{c['id']}", headers=staff["h"]).json()
    assert "Priya" not in str(detail)
    assert client.post(f"/v1/complaints/{c['id']}/update", headers=staff["h"],
                       json={"status": "in_progress", "note": "Bought a washer"}).json()["status"] == "in_progress"
    assert client.post(f"/v1/complaints/{c['id']}/update", headers=staff["h"],
                       json={"status": "closed"}).status_code == 403
    assert client.post(f"/v1/complaints/{c['id']}/assign", headers=staff["h"],
                       json={"assignee_id": str(staff["id"])}).status_code == 403
    r = client.post(f"/v1/complaints/{c['id']}/update", headers=staff["h"], json={"status": "resolved"})
    assert r.json()["status"] == "resolved"


def test_reopen_within_7_days_then_close(client, db, world, home):
    c = _raise(client, home["tenant"])
    h = world["warden"]["h"]
    client.post(f"/v1/complaints/{c['id']}/update", headers=h, json={"status": "resolved", "note": "New tap fitted"})
    mine = client.get(f"/v1/me/complaints/{c['id']}", headers=home["tenant"]["h"]).json()
    assert mine["status"] == "resolved" and mine["can_reopen"]
    r = client.post(f"/v1/me/complaints/{c['id']}/reopen", headers=home["tenant"]["h"],
                    json={"note": "Still dripping in the morning."})
    assert r.status_code == 200 and r.json()["status"] == "reopened", r.text
    client.post(f"/v1/complaints/{c['id']}/update", headers=h, json={"status": "resolved"})
    closed = client.post(f"/v1/complaints/{c['id']}/update", headers=h, json={"status": "closed"}).json()
    assert closed["status"] == "closed"
    assert [e["status"] for e in closed["events"]] == ["open", "resolved", "reopened", "resolved", "closed"]
    # more than 7 days after it was resolved: no reopening
    db.execute("UPDATE complaints SET resolved_at = now() - interval '8 days' WHERE id = %s", (c["id"],))
    assert client.post(f"/v1/me/complaints/{c['id']}/reopen", headers=home["tenant"]["h"],
                       json={"note": "Still dripping."}).json()["code"] == "complaint_not_reopenable"
    assert client.post(f"/v1/complaints/{c['id']}/update", headers=h,
                       json={"status": "in_progress"}).json()["code"] == "complaint_closed"


def test_no_current_stay_no_complaint_and_others_see_nothing(client, db, world, home):
    stranger = make_user(db, "+919000400032", "Someone", [("tenant", None)])
    assert client.get("/v1/me/complaints", headers=stranger["h"]).json()["can_raise"] is False
    r = client.post("/v1/me/complaints", headers=stranger["h"],
                    json={"category": "water", "description": "No water since morning."})
    assert r.status_code == 409 and r.json()["code"] == "complaint_no_stay"
    c = _raise(client, home["tenant"])
    assert client.get(f"/v1/me/complaints/{c['id']}", headers=stranger["h"]).status_code == 404
    other = world["other_owner"]["h"]
    assert client.get(f"/v1/complaints/{c['id']}", headers=other).status_code == 404
    assert client.post(f"/v1/complaints/{c['id']}/update", headers=other, json={"status": "closed"}).status_code == 404
    assert client.get("/v1/complaints", headers=other).json()["items"] == []
    assert client.post("/v1/complaints", headers=other, json={
        "stay_id": home["stay"]["id"], "category": "water", "description": "No water."}).status_code == 404


def test_the_owner_writes_one_down_for_a_resident(client, world, home):
    r = client.post("/v1/complaints", headers=world["owner"]["h"], json={
        "stay_id": home["stay"]["id"], "category": "electricity", "description": "Fan regulator broken in 101."})
    assert r.status_code == 201, r.text
    assert r.json()["events"][0]["by_role"] == "owner"
    mine = client.get("/v1/me/complaints", headers=home["tenant"]["h"]).json()["items"]
    assert [i["ref"] for i in mine] == [r.json()["ref"]]
    assert client.post("/v1/complaints", headers=world["staff"]["h"], json={
        "stay_id": home["stay"]["id"], "category": "water", "description": "No water."}).status_code == 403


def test_assignee_must_be_on_the_team(client, world, home):
    c = _raise(client, home["tenant"])
    r = client.post(f"/v1/complaints/{c['id']}/assign", headers=world["owner"]["h"],
                    json={"assignee_id": str(world["other_owner"]["id"])})
    assert r.status_code == 422 and r.json()["code"] == "complaint_assignee_invalid"


def test_events_are_append_only(db, client, home):
    c = _raise(client, home["tenant"])
    import psycopg
    with pytest.raises(psycopg.errors.RestrictViolation):
        db.execute("UPDATE complaint_events SET note = 'x' WHERE complaint_id = %s", (c["id"],))


def test_a_photo_is_private_and_only_the_team_reads_it(client, db, world, home):
    t = home["tenant"]
    ticket = client.post("/v1/uploads", headers=t["h"], json={
        "purpose": "complaint_photo", "content_type": "image/jpeg", "size_bytes": 2000})
    assert ticket.status_code == 201, ticket.text
    up = ticket.json()["upload_id"]
    row = db.execute("SELECT property_id, operator_id FROM uploads WHERE id = %s", (up,)).fetchone()
    assert str(row[0]) == home["pid"] and row[1] == world["operator_id"]
    db.execute("""UPDATE uploads SET status = 'processed', completed_at = now(), scan_status = 'clean',
                  scanned_at = now() WHERE id = %s""", (up,))
    c = _raise(client, t, photo_upload_id=up)
    assert c["has_photo"]
    # The team sees it through the checked, audited /files link; another operator and strangers don't.
    full = client.get(f"/v1/complaints/{c['id']}", headers=world["owner"]["h"]).json()
    assert full["photo_upload_id"] == up
    assert client.get(f"/v1/files/{up}", headers=world["other_owner"]["h"]).status_code == 404
    assert client.get(f"/v1/files/{up}", headers=world["staff"]["h"]).status_code == 404  # not assigned
    # Someone without a current stay can't upload one.
    stranger = make_user(db, "+919000400033", "Someone", [("tenant", None)])
    assert client.post("/v1/uploads", headers=stranger["h"], json={
        "purpose": "complaint_photo", "content_type": "image/jpeg", "size_bytes": 2000}).status_code == 409
    # Another resident's photo can't be attached.
    other = client.post("/v1/uploads", headers=t["h"], json={
        "purpose": "complaint_photo", "content_type": "image/jpeg", "size_bytes": 2000}).json()["upload_id"]
    db.execute("UPDATE uploads SET uploaded_by = %s, status = 'processed' WHERE id = %s", (stranger["id"], other))
    r = client.post("/v1/me/complaints", headers=t["h"], json={
        "category": "water", "description": "No water since morning.", "photo_upload_id": other})
    assert r.status_code == 404


def test_repair_cost_goes_to_the_money_book(client, db, world, home):
    c = _raise(client, home["tenant"])
    h = world["owner"]["h"]
    r = client.post(f"/v1/complaints/{c['id']}/repair-cost", headers=h,
                    json={"amount_paise": 45000, "method": "cash", "vendor": "Ravi Plumbing"})
    assert r.status_code == 201, r.text
    costs = r.json()["repair_costs"]
    assert len(costs) == 1 and costs[0]["amount_paise"] == 45000 and costs[0]["ref"].startswith("MB-")
    entry = db.execute("""SELECT e.direction, e.note, c.key FROM book_entries e
                          JOIN book_categories c ON c.id = e.category_id WHERE e.complaint_id = %s""",
                       (c["id"],)).fetchone()
    assert entry[0] == "out" and entry[2] == "repairs" and entry[1].startswith(c["ref"])
    assert "Priya" not in entry[1]
    # staff can't spend from the book; another operator gets 404
    assert client.post(f"/v1/complaints/{c['id']}/repair-cost", headers=world["staff"]["h"],
                       json={"amount_paise": 100, "method": "cash"}).status_code == 403
    assert client.post(f"/v1/complaints/{c['id']}/repair-cost", headers=world["other_owner"]["h"],
                       json={"amount_paise": 100, "method": "cash"}).status_code == 404
    # the resident never sees costs
    assert client.get(f"/v1/me/complaints/{c['id']}", headers=home["tenant"]["h"]).json()["repair_costs"] == []
