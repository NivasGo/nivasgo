"""Tasks (docs/adr/0032 §3; migration 049): starter tasks, repeats, who sees and changes what, another operator
gets a 404, audit rows, and the worker's system tasks (opened once per cause, closed when the cause goes)."""
from datetime import date, datetime, timedelta

import psycopg
import pytest
from psycopg.rows import dict_row

from app import tasks
from tests.conftest import TEST_DSN, completed_upload, make_user, resident

STARTER = {"confirm_beds": "daily", "collect_rent": "monthly", "electricity_bill": "monthly",
           "water_tank": "monthly", "fire_extinguisher": "monthly", "police_verification": "weekly"}


def _new_task(client, h, pid, **over):
    body = {"property_id": pid, "title": "Fix the geyser in 102", "due_on": str(tasks.today_ist())} | over
    r = client.post("/v1/tasks", headers=h, json=body)
    assert r.status_code == 201, r.text
    return r.json()


def _items(client, h, view="today", **params):
    r = client.get("/v1/tasks", headers=h, params={"view": view, "limit": 100} | params)
    assert r.status_code == 200, r.text
    return r.json()["items"]


def test_next_due_never_lands_today_or_earlier():
    today = date(2026, 12, 5)
    assert tasks.next_due(date(2026, 12, 5), "daily", today) == date(2026, 12, 6)
    assert tasks.next_due(date(2026, 12, 1), "daily", today) == date(2026, 12, 6)  # done late: not overdue again
    assert tasks.next_due(date(2026, 12, 5), "weekly", today) == date(2026, 12, 12)
    assert tasks.next_due(date(2026, 1, 31), "monthly", date(2026, 1, 31)) == date(2026, 2, 28)
    assert tasks.next_due(date(2026, 11, 5), "monthly", today) == date(2027, 1, 5)


def test_every_new_property_gets_the_six_starter_tasks(client, db, girls_pg):
    rows = db.execute("SELECT title_key, repeat, source, title, assignee_id FROM tasks WHERE property_id = %s",
                      (girls_pg["property"]["id"],)).fetchall()
    assert {r[0]: r[1] for r in rows} == STARTER
    assert {r[2] for r in rows} == {"starter"} and all(r[3] is None and r[4] is None for r in rows)


def test_owner_adds_assigns_and_lists_by_today_upcoming_done(client, db, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    today = tasks.today_ist()
    t = _new_task(client, h, pid, assignee_id=str(world["warden"]["id"]))
    assert t["assignee"]["role"] == "warden" and t["assignee"]["name"] == "Lakshmi"
    assert t["source"] == "manual" and t["can_change"] and not t["overdue"]
    late = _new_task(client, h, pid, title="Pay the water tanker", due_on=str(today - timedelta(days=2)))
    later = _new_task(client, h, pid, title="Paint room 101", due_on=str(today + timedelta(days=9)))
    todays = _items(client, h, "today")
    assert todays[0]["id"] == late["id"] and todays[0]["overdue"]  # oldest first
    assert t["id"] in [i["id"] for i in todays] and later["id"] not in [i["id"] for i in todays]
    assert later["id"] in [i["id"] for i in _items(client, h, "upcoming")]
    summary = client.get("/v1/tasks/summary", headers=h).json()
    assert summary["overdue"] == 1 and summary["today"] >= 2 and summary["done_today"] == 0
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'task.create'").fetchone()[0] == 3
    # no free text in the audit detail
    details = db.execute("SELECT detail::text FROM audit_log WHERE action = 'task.create'").fetchall()
    assert not any("geyser" in d[0] for d in details)


def test_pagination_walks_every_task_once(client, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    for i in range(5):
        _new_task(client, h, pid, title=f"Task number {i}")
    seen, cursor = [], None
    while True:
        params = {"view": "today", "limit": 2} | ({"cursor": cursor} if cursor else {})
        r = client.get("/v1/tasks", headers=h, params=params)
        seen += [i["id"] for i in r.json()["items"]]
        cursor = r.json()["next_cursor"]
        if not cursor:
            break
    assert len(seen) == len(set(seen)) == len(_items(client, h, "today"))


def test_repeating_task_done_makes_the_next_one_once(client, db, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    daily = next(i for i in _items(client, h, "today") if i["title_key"] == "confirm_beds")
    r = client.post(f"/v1/tasks/{daily['id']}/done", headers=h)
    assert r.status_code == 200, r.text
    done, nxt = r.json()["task"], r.json()["next_task"]
    assert done["status"] == "done" and done["done_by_name"] == "Ramesh Kumar"
    assert nxt["title_key"] == "confirm_beds" and nxt["due_on"] == str(tasks.today_ist() + timedelta(days=1))
    assert client.post(f"/v1/tasks/{daily['id']}/done", headers=h).json()["code"] == "task_done"
    assert db.execute("SELECT count(*) FROM tasks WHERE previous_task_id = %s", (daily["id"],)).fetchone()[0] == 1
    assert daily["id"] in [i["id"] for i in _items(client, h, "done")]
    one_off = _new_task(client, h, pid)
    assert client.post(f"/v1/tasks/{one_off['id']}/done", headers=h).json()["next_task"] is None
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'task.done'").fetchone()[0] == 2


def test_undo_mark_done_within_24_hours(client, db, world, girls_pg):
    """Follow-up 5: owners and wardens, or the person who marked it done, may reopen a done task within 24 hours.
    A reopened repeating task keeps its next task, and marking it done again makes no second one. Tasks NivasGo
    closed stay closed; another operator gets 404; audit-logged."""
    h, pid, staff = world["owner"]["h"], girls_pg["property"]["id"], world["staff"]
    daily = next(i for i in _items(client, h, "today") if i["title_key"] == "confirm_beds")
    done = client.post(f"/v1/tasks/{daily['id']}/done", headers=h).json()
    assert done["task"]["can_reopen"] and done["next_task"] is not None
    assert client.post(f"/v1/tasks/{daily['id']}/reopen", headers=world["other_owner"]["h"]).status_code == 404
    r = client.post(f"/v1/tasks/{daily['id']}/reopen", headers=world["warden"]["h"])
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "open" and r.json()["done_at"] is None and not r.json()["can_reopen"]
    assert client.post(f"/v1/tasks/{daily['id']}/reopen", headers=h).json()["code"] == "task_not_done"
    again = client.post(f"/v1/tasks/{daily['id']}/done", headers=h)
    assert again.status_code == 200 and again.json()["next_task"] is None  # no second next task
    assert db.execute("SELECT count(*) FROM tasks WHERE previous_task_id = %s", (daily["id"],)).fetchone()[0] == 1
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'task.reopen'").fetchone()[0] == 1

    # Staff: their own task, done by them, may be undone; one the owner marked done may not.
    mine = _new_task(client, h, pid, title="Clean the terrace", assignee_id=str(staff["id"]))
    client.post(f"/v1/tasks/{mine['id']}/done", headers=staff["h"])
    assert client.post(f"/v1/tasks/{mine['id']}/reopen", headers=staff["h"]).status_code == 200
    client.post(f"/v1/tasks/{mine['id']}/done", headers=h)
    assert [i["can_reopen"] for i in _items(client, staff["h"], "done") if i["id"] == mine["id"]] == [False]
    assert client.post(f"/v1/tasks/{mine['id']}/reopen", headers=staff["h"]).status_code == 403

    # After 24 hours it stays done: the API says why, and the database refuses it too (migration 054).
    db.execute("ALTER TABLE tasks DISABLE TRIGGER tasks_guard")
    db.execute("UPDATE tasks SET done_at = now() - interval '25 hours' WHERE id = %s", (mine["id"],))
    db.execute("ALTER TABLE tasks ENABLE TRIGGER tasks_guard")
    assert client.post(f"/v1/tasks/{mine['id']}/reopen", headers=h).json()["code"] == "task_reopen_too_late"
    with pytest.raises(psycopg.errors.CheckViolation):
        with db.transaction():
            db.execute("UPDATE tasks SET status = 'open', done_at = NULL, done_by = NULL WHERE id = %s",
                       (mine["id"],))
    # Reopening changes nothing else: a done task's title or due date stays as it was.
    fresh = _new_task(client, h, pid, title="Paint the gate")
    client.post(f"/v1/tasks/{fresh['id']}/done", headers=h)
    with pytest.raises(psycopg.errors.CheckViolation):
        with db.transaction():
            db.execute("UPDATE tasks SET status = 'open', done_at = NULL, done_by = NULL, title = 'Other' "
                       "WHERE id = %s", (fresh["id"],))


def test_staff_see_and_finish_only_their_own_tasks(client, world, girls_pg):
    h, pid, staff = world["owner"]["h"], girls_pg["property"]["id"], world["staff"]
    mine = _new_task(client, h, pid, title="Clean the terrace", assignee_id=str(staff["id"]))
    other = _new_task(client, h, pid, title="Collect the cash", assignee_id=str(world["warden"]["id"]))
    seen = _items(client, staff["h"], "today")
    assert [i["id"] for i in seen] == [mine["id"]] and not seen[0]["can_change"]
    assert client.get("/v1/tasks/summary", headers=staff["h"]).json()["today"] == 1
    assert client.post(f"/v1/tasks/{other['id']}/done", headers=staff["h"]).status_code == 404
    assert client.post(f"/v1/tasks/{mine['id']}/done", headers=staff["h"]).status_code == 200
    assert client.post("/v1/tasks", headers=staff["h"], json={"property_id": pid, "title": "x y",
                                                              "due_on": "2026-12-10"}).status_code == 403
    assert client.patch(f"/v1/tasks/{mine['id']}", headers=staff["h"], json={"title": "zz"}).status_code == 403
    assert client.get("/v1/tasks/assignees", headers=staff["h"]).status_code == 403


def test_warden_manages_tasks_and_sees_the_team(client, world, girls_pg):
    h, pid = world["warden"]["h"], girls_pg["property"]["id"]
    t = _new_task(client, h, pid)
    r = client.patch(f"/v1/tasks/{t['id']}", headers=h, json={"assignee_id": str(world["staff"]["id"]),
                                                               "repeat": "weekly", "title": "Fix the geyser"})
    assert r.status_code == 200 and r.json()["assignee"]["role"] == "staff" and r.json()["repeat"] == "weekly"
    assert client.patch(f"/v1/tasks/{t['id']}", headers=h, json={"assignee_id": None}).json()["assignee"] is None
    team = client.get("/v1/tasks/assignees", headers=h).json()["items"]
    assert [p["role"] for p in team] == ["owner", "warden", "staff"]


def test_starter_titles_stay_and_assignees_come_from_the_team(client, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    starter = next(i for i in _items(client, h, "upcoming") + _items(client, h, "today") if i["source"] == "starter")
    assert client.patch(f"/v1/tasks/{starter['id']}", headers=h, json={"title": "Mine"}).json()["code"] == \
        "task_system_locked"
    assert client.patch(f"/v1/tasks/{starter['id']}", headers=h,
                        json={"due_on": str(tasks.today_ist() + timedelta(days=3))}).status_code == 200
    r = client.post("/v1/tasks", headers=h, json={"property_id": pid, "title": "Outsider job",
                                                  "due_on": "2026-12-10",
                                                  "assignee_id": str(world["other_owner"]["id"])})
    assert r.status_code == 422 and r.json()["code"] == "task_assignee_invalid"


def test_another_operator_gets_404(client, world, girls_pg):
    h, pid, other = world["owner"]["h"], girls_pg["property"]["id"], world["other_owner"]["h"]
    t = _new_task(client, h, pid)
    assert client.patch(f"/v1/tasks/{t['id']}", headers=other, json={"title": "hijack"}).status_code == 404
    assert client.post(f"/v1/tasks/{t['id']}/done", headers=other).status_code == 404
    assert client.get("/v1/tasks", headers=other, params={"property_id": pid}).status_code == 404
    assert client.post("/v1/tasks", headers=other, json={"property_id": pid, "title": "Sneaky",
                                                          "due_on": "2026-12-10"}).status_code == 404
    assert _items(client, other, "today") == [] and _items(client, other, "upcoming") == []


# --- system tasks ---------------------------------------------------------------------------------------------

def sync(now=None):
    """What the worker does every hour."""
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as conn:
        counts = tasks.sync_system_tasks(conn, now)
        conn.commit()
        return counts


def _system(db, pid):
    return {r[0].split(":")[0]: r for r in db.execute(
        """SELECT system_key, reason_params, due_on, status FROM tasks
           WHERE property_id = %s AND source = 'system' AND status = 'open'""", (pid,)).fetchall()}


@pytest.fixture()
def living(client, db, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    today = tasks.today_ist()
    stay = client.post("/v1/stays/move-in", headers=h, json={
        "bed_id": girls_pg["r101"]["beds"][0]["id"], "resident": resident(),
        "move_in_date": str(today - timedelta(days=50))})
    assert stay.status_code == 201, stay.text
    return {"h": h, "pid": pid, "stay": stay.json(), "today": today}


def test_system_tasks_open_once_per_cause_and_close_when_it_goes(client, db, world, girls_pg, living):
    pid, stay, today = living["pid"], living["stay"], living["today"]
    # Rent raised for last month and unpaid; notice given; a licence ending in 20 days.
    last_month = (today.replace(day=1) - timedelta(days=1)).replace(day=1)
    db.execute("""INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, period)
                  VALUES (%s, 'rent_due', 900000, %s)""", (stay["id"], last_month))
    db.execute("UPDATE stays SET notice_given_on = %s, expected_move_out_date = %s WHERE id = %s",
               (today, today + timedelta(days=30), stay["id"]))
    upload = completed_upload(db, world["owner"]["id"], pid)
    db.execute("""INSERT INTO compliance_documents (property_id, doc_type, doc_number, issued_on, expires_on, upload_id)
                  VALUES (%s, 'trade_licence', 'TL-1', %s, %s, %s)""",
               (pid, today - timedelta(days=345), today + timedelta(days=20), upload))

    first = sync()
    found = _system(db, pid)
    assert set(found) == {"rent_overdue", "on_notice", "licence_expiring", "police_pending"}, found
    assert found["rent_overdue"][1]["count"] == 1 and found["rent_overdue"][1]["amount_paise"] >= 900000
    assert found["police_pending"][1] == {"count": 1}
    assert found["on_notice"][1]["room"] == "101" and found["on_notice"][1]["stay_ref"].startswith("MI-")
    assert found["licence_expiring"][1]["doc_type"] == "trade_licence"
    assert found["licence_expiring"][2] == today + timedelta(days=20)
    assert "Priya" not in str([f[1] for f in found.values()])  # no names in reasons
    assert first["opened"] == 4
    assert sync()["opened"] == 0  # idempotent
    assert db.execute("SELECT count(*) FROM tasks WHERE source = 'system'").fetchone()[0] == 4

    # The owner sees them, the reason keys come through, staff don't.
    seen = [i for i in _items(client, living["h"], "today") + _items(client, living["h"], "upcoming")
            if i["source"] == "system"]
    assert {i["reason_key"] for i in seen} == {"rent_overdue", "on_notice", "licence_expiring", "police_pending"}
    assert not [i for i in _items(client, world["staff"]["h"], "today") if i["source"] == "system"]

    # Rent paid and police verification done: those two close by themselves.
    owed = db.execute("SELECT rent_outstanding_paise FROM stay_balances WHERE stay_id = %s",
                      (stay["id"],)).fetchone()[0]
    r = client.post("/v1/ledger/payments", headers=living["h"],
                    json={"stay_id": stay["id"], "amount_paise": int(owed), "method": "cash"})
    assert r.status_code in (200, 201), r.text
    db.execute("UPDATE residents SET police_verification = 'verified'")
    counts = sync()
    assert counts["closed"] == 2
    assert set(_system(db, pid)) == {"on_notice", "licence_expiring"}
    closed = db.execute("""SELECT done_by, done_at, id FROM tasks WHERE system_key LIKE 'rent_overdue:%%'""").fetchone()
    assert closed[0] is None and closed[1] is not None  # closed by NivasGo
    # Closed by NivasGo: no Undo (follow-up 5), in the API or the database (migration 054).
    h = world["owner"]["h"]
    assert client.post(f"/v1/tasks/{closed[2]}/reopen", headers=h).json()["code"] == "task_not_reopenable"
    assert not [i for i in _items(client, h, "done") if i["id"] == str(closed[2])][0]["can_reopen"]
    with pytest.raises(psycopg.errors.CheckViolation):
        with db.transaction():
            db.execute("UPDATE tasks SET status = 'open', done_at = NULL WHERE id = %s", (closed[2],))


def test_a_held_bed_about_to_expire_gets_a_task(client, db, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    client.post(f"/v1/properties/{pid}/vacancy/confirm", headers=h)
    db.execute("UPDATE properties SET contact_phone = '+919000400077', listed = true WHERE id = %s", (pid,))
    tenant = make_user(db, "+919000400021", "Priya Tenant", [("tenant", None)])
    b = client.post("/v1/bookings", headers=tenant["h"], json={
        "property_id": pid, "sharing": 3, "ac": False, "attached_bath": False,
        "move_in_date": str(date.today() + timedelta(days=5)), "stay_months": 6, "occupation": "IT employee",
        "employer_or_institute": "Infosys", "share_consent": True})
    assert b.status_code == 201, b.text
    bed = girls_pg["r102"]["beds"][0]["id"]
    accepted = client.post(f"/v1/owner/bookings/{b.json()['id']}/accept", headers=h, json={"bed_id": bed})
    assert accepted.status_code == 200, accepted.text
    db.execute("UPDATE bookings SET hold_expires_at = now() + interval '3 hours' WHERE id = %s", (b.json()["id"],))
    sync(now=datetime.now(tasks.IST))
    hold = _system(db, pid)["hold_expiring"]
    assert hold[1]["booking_ref"].startswith("BK-") and hold[1]["room"] == "102"
