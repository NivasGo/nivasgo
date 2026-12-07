"""Plan limits (docs/adr/0031 §11; Srini, 2026-12-06): enforced only when adding beyond the plan; owners already
over get 30 days' notice, then only new additions beyond the limit are refused. Nothing existing is locked."""
from datetime import timedelta

import psycopg
from psycopg.rows import dict_row

from app import billing, plan_limits
from app.pricing import today_ist
from tests.conftest import TEST_DSN, resident

PROP = {"gender_policy": "girls", "address": "Plot 1", "locality": "Gachibowli", "city": "Hyderabad"}


def _conn():
    return psycopg.connect(TEST_DSN, row_factory=dict_row)


def set_plan(db, op, plan_key: str) -> None:
    db.execute("""UPDATE operator_billing SET plan_key = %s, period_start = current_date,
                      period_end = current_date + 30,
                      locked_price_paise = 0 WHERE operator_id = %s""", (plan_key, op))


def add_property(client, h, name="Test PG"):
    return client.post("/v1/properties", headers=h, json=PROP | {"name": name})


def add_room(client, h, prop_id, label, sharing):
    return client.post(f"/v1/properties/{prop_id}/rooms", headers=h, json={
        "label": label, "floor": 1, "sharing": sharing, "monthly_rent_paise": 900000})


def sql_property(db, op, name) -> str:
    return str(db.execute("""INSERT INTO properties (operator_id, name, gender_policy, address, locality, city)
                             VALUES (%s, %s, 'girls', 'x', 'Gachibowli', 'Hyderabad') RETURNING id""",
                          (op, name)).fetchone()[0])


def start_notice(op, days_ago: int) -> None:
    """A notice that started `days_ago` (what the worker's job would have done then)."""
    with _conn() as c:
        plan_limits.sync(c, op, today_ist() - timedelta(days=days_ago))
        c.commit()


def limits(client, h) -> dict:
    r = client.get("/v1/owner/plan/limits", headers=h)
    assert r.status_code == 200, r.text
    return {x["limit"]: x for x in r.json()["limits"]}


def test_property_refused_at_the_limit_allowed_below_and_after_an_upgrade(client, db, world):
    h = world["owner"]["h"]
    assert add_property(client, h, "First").status_code == 201  # Free allows 1
    r = add_property(client, h, "Second")
    assert r.status_code == 409 and r.json()["code"] == "plan_limit_properties"
    assert r.json()["counts"] == {"limit": 1, "current": 1}
    assert "Ramesh" not in r.text and "+91" not in r.text  # no personal data
    assert db.execute("SELECT count(*) FROM properties WHERE operator_id = %s",
                      (world["operator_id"],)).fetchone()[0] == 1
    set_plan(db, world["operator_id"], "standard")  # 3 properties
    assert add_property(client, h, "Second").status_code == 201


def test_beds_refused_beyond_the_limit_for_owner_and_warden(client, db, world):
    h = world["owner"]["h"]
    prop = add_property(client, h).json()
    for i in range(6):  # 30 beds: exactly what Free allows
        assert add_room(client, h, prop["id"], f"10{i}", 5).status_code == 201
    r = add_room(client, h, prop["id"], "201", 1)
    assert r.status_code == 409 and r.json() == r.json() | {"code": "plan_limit_beds",
                                                            "counts": {"limit": 30, "current": 30}}
    room = db.execute("SELECT id FROM rooms WHERE label = '101'").fetchone()[0]
    db.execute("UPDATE rooms SET sharing = 4 WHERE id = %s", (room,))
    db.execute("DELETE FROM beds WHERE room_id = %s AND label = 'E'", (room,))
    # 29 beds: one more fits, a 2-bed room doesn't.
    assert add_room(client, h, prop["id"], "201", 2).json()["code"] == "plan_limit_beds"
    assert client.post(f"/v1/rooms/{room}/beds", headers=world["warden"]["h"], json={"label": "E"}).status_code == 201
    r = client.post(f"/v1/rooms/{room}/beds", headers=world["warden"]["h"], json={"label": "F"})
    assert r.status_code == 409 and r.json()["code"] == "plan_limit_beds"


def test_team_logins_count_against_the_plan(client, db, world):
    op = str(world["operator_id"])
    set_plan(db, world["operator_id"], "basic")  # 2 warden/staff logins: the world has a warden and a staff
    h = world["owner"]["h"]
    r = client.post("/v1/role-grants", headers=h, json={"phone": "+919000200044", "role": "staff", "operator_id": op})
    assert r.status_code == 409 and r.json()["code"] == "plan_limit_team"
    assert r.json()["counts"] == {"limit": 2, "current": 2}
    # A platform admin can still add one (support), and the owner can once someone leaves.
    admin = client.post("/v1/role-grants", headers=world["admin"]["h"],
                        json={"phone": "+919000200045", "role": "staff", "operator_id": op})
    assert admin.status_code == 201
    for g in client.get("/v1/role-grants", headers=h).json():
        if g["role"] in ("staff", "warden") and g["phone_last4"] in ("0003", "0045"):
            assert client.post(f"/v1/role-grants/{g['id']}/revoke", headers=h,
                               json={"reason": "Left the job"}).status_code == 200
    assert client.post("/v1/role-grants", headers=h,
                       json={"phone": "+919000200044", "role": "staff", "operator_id": op}).status_code == 201


def test_already_over_gets_30_days_then_only_additions_are_refused(client, db, world):
    op, h = world["operator_id"], world["owner"]["h"]
    for name in ("One", "Two"):
        sql_property(db, op, name)  # 2 properties on Free (1): over before enforcement
    # During the notice additions still work, and the owner sees the date they stop.
    assert add_property(client, h, "Three").status_code == 201
    state = limits(client, h)["properties"]
    assert state | {"notice_started_on": None} == {"limit": "properties", "allowed": 1, "have": 3, "over": True,
                                                   "notice_started_on": None, "blocked": False,
                                                   "blocked_from": (today_ist() + timedelta(days=30)).isoformat()}
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'plan_limit.notice_started' AND entity_id = %s",
                      (str(op),)).fetchone()[0] >= 1


def test_after_the_notice_only_additions_stop_and_existing_operations_still_work(client, db, world, girls_pg):
    op, h = world["operator_id"], world["owner"]["h"]
    sql_property(db, op, "Second")  # 2 properties on Free
    start_notice(op, 31)  # the 30 days are over
    state = limits(client, h)["properties"]
    assert state["over"] and state["blocked"] and state["blocked_from"] == (today_ist() - timedelta(days=1)).isoformat()
    r = add_property(client, h, "Third")
    assert r.status_code == 409 and r.json()["counts"] == {"limit": 1, "current": 2}
    # Nothing existing is locked: move-in to an existing bed, edits, repair and back, reads.
    bed = girls_pg["r101"]["beds"][0]["id"]
    moved = client.post("/v1/stays/move-in", headers=h, json={
        "bed_id": bed, "resident": resident(), "deposit_paise": 1000000, "deposit_paid": True,
        "deposit_method": "upi", "deposit_ref": "UPI-1"})
    assert moved.status_code == 201, moved.text
    room = girls_pg["r102"]["id"]
    assert client.patch(f"/v1/rooms/{room}", headers=h, json={"monthly_rent_paise": 800000}).status_code == 200
    spare = girls_pg["r102"]["beds"][0]["id"]
    assert client.patch(f"/v1/beds/{spare}", headers=h, json={"active": False}).status_code == 200
    assert client.patch(f"/v1/beds/{spare}", headers=h, json={"active": True}).status_code == 200
    assert client.get(f"/v1/properties/{girls_pg['property']['id']}/beds", headers=h).status_code == 200
    assert client.get("/v1/owner/plan", headers=h).status_code == 200


def test_notice_clears_when_back_within_the_limit_or_on_a_bigger_plan(client, db, world):
    op, h = world["operator_id"], world["owner"]["h"]
    for name in ("One", "Two"):
        sql_property(db, op, name)
    start_notice(op, 31)
    assert limits(client, h)["properties"]["blocked"]
    set_plan(db, op, "standard")  # allows 3: the notice clears
    assert limits(client, h)["properties"] | {"notice_started_on": None} == {
        "limit": "properties", "allowed": 3, "have": 2, "over": False, "notice_started_on": None,
        "blocked_from": None, "blocked": False}
    assert db.execute("""SELECT cleared_why FROM plan_limit_notices WHERE operator_id = %s
                         AND limit_key = 'properties'""", (op,)).fetchone()[0] == "plan_changed"
    # Back on Free and over: a plan change gives a new notice (additions work again for 30 days).
    set_plan(db, op, "free")
    db.execute("UPDATE operator_billing SET period_start = NULL, period_end = NULL, locked_price_paise = NULL "
               "WHERE operator_id = %s", (op,))
    assert not limits(client, h)["properties"]["blocked"]
    # Within the limit again on the same plan clears it (Free allows 1 warden or staff login; both leave); going
    # over again on that plan gives no second notice, so freeing and refilling can't restart the 30 days.
    assert limits(client, h)["team"]["over"]
    db.execute("UPDATE role_grants SET revoked_at = now() WHERE operator_id = %s AND role IN ('warden', 'staff')",
               (op,))
    assert not limits(client, h)["team"]["over"]
    assert [r[0] for r in db.execute("""SELECT cleared_why FROM plan_limit_notices WHERE operator_id = %s
                         AND limit_key = 'team' ORDER BY created_at""", (op,))] == ["plan_changed", "under_limit"]
    db.execute("""INSERT INTO role_grants (user_id, role, operator_id) VALUES (%s, 'warden', %s), (%s, 'staff', %s)""",
               (world["warden"]["id"], op, world["staff"]["id"], op))
    state = limits(client, h)["team"]
    assert state["over"] and state["blocked"] and state["blocked_from"] is None
    r = client.post("/v1/role-grants", headers=h, json={"phone": "+919000200044", "role": "staff",
                                                         "operator_id": str(op)})
    assert r.json()["code"] == "plan_limit_team" and r.json()["counts"] == {"limit": 1, "current": 2}


def test_messages_once_at_the_start_and_7_days_before_the_end(client, db, world):
    op = world["operator_id"]
    sql_property(db, op, "One")
    sql_property(db, op, "Two")
    today = today_ist()

    def run(on):
        with _conn() as c:
            out = billing.run_daily(c, on)
            c.commit()
        return out

    assert run(today)["plan_limit_started"] >= 1
    run(today)
    started = db.execute("""SELECT channel::text, language, variables FROM notifications_outbox
                            WHERE event_key = 'billing.plan_limit_started' ORDER BY id""").fetchall()
    # properties and team (the world's warden and staff on Free): one email each, once (no phone has the app here).
    assert [r[0] for r in started] == ["email_ses", "email_ses"]
    email = next(r[2] for r in started if r[0] == "email_ses" and r[2]["what"] in ("properties", "ప్రాపర్టీలు"))
    assert email["allowed"] == "1" and email["have"] == "2" and "/owner/billing" in email["link"]
    assert run(today + timedelta(days=22)).get("plan_limit_ending") is None
    assert run(today + timedelta(days=23))["plan_limit_ending"] == 2
    run(today + timedelta(days=24))
    assert db.execute("SELECT count(*) FROM notifications_outbox WHERE event_key = 'billing.plan_limit_ending'"
                      ).fetchone()[0] == 2
    assert db.execute("SELECT count(*) FROM notifications_outbox WHERE event_key LIKE 'billing.plan_limit%%' "
                      "AND channel::text = 'sms_dlt'").fetchone()[0] == 0


def test_another_operator_gets_404_and_its_limits_are_its_own(client, db, world, girls_pg):
    other = world["other_owner"]["h"]
    assert add_room(client, other, girls_pg["property"]["id"], "999", 1).json()["code"] == "property_not_found"
    room = girls_pg["r101"]["id"]
    assert client.post(f"/v1/rooms/{room}/beds", headers=other, json={"label": "Z"}).status_code == 404
    mine = limits(client, other)
    assert mine["properties"]["have"] == 0 and mine["beds"]["have"] == 0
    assert client.get("/v1/owner/plan/limits", headers=world["warden"]["h"]).status_code == 403


def test_admin_sees_over_limit_since(client, db, world):
    op = world["operator_id"]
    sql_property(db, op, "One")
    sql_property(db, op, "Two")
    start_notice(op, 3)
    rows = client.get("/v1/admin/pricing/owners", headers=world["admin"]["h"]).json()["items"]
    mine = next(r for r in rows if r["operator_id"] == str(op))
    assert mine["over_limit_since"] == (today_ist() - timedelta(days=3)).isoformat()


def test_a_notice_keeps_its_dates(db, world):
    op = world["operator_id"]
    sql_property(db, op, "One")
    sql_property(db, op, "Two")
    start_notice(op, 0)
    try:
        db.execute("UPDATE plan_limit_notices SET ends_on = ends_on + 30")
    except psycopg.errors.CheckViolation:
        pass
    else:
        raise AssertionError("a notice's dates changed")


def test_console_add_property_by_slugs_keeps_kind_and_writes_audit(client, db, world):
    """The console's Add property sends the city/locality slugs and the type, like onboarding."""
    h = world["owner"]["h"]
    body = {"name": "Second Home", "gender_policy": "boys", "kind": "hostel", "address": "Plot 2",
            "city_slug": "hyderabad", "locality_slug": "gachibowli", "food_included": False}
    r = client.post("/v1/properties", headers=h, json=body)
    assert r.status_code == 201, r.text
    assert (r.json()["locality"], r.json()["city"]) == ("Gachibowli", "Hyderabad")
    row = db.execute("SELECT kind, operator_id FROM properties WHERE id = %s", (r.json()["id"],)).fetchone()
    assert (row[0], row[1]) == ("hostel", world["operator_id"])
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'property.create' AND entity_id = %s",
                      (r.json()["id"],)).fetchone()[0] == 1
    # At Free's limit now: refused with the counts the plan-limit prompt shows.
    again = client.post("/v1/properties", headers=h, json=body | {"name": "Third Home"})
    assert again.status_code == 409 and again.json()["counts"] == {"limit": 1, "current": 1}
    unknown = client.post("/v1/properties", headers=h, json=body | {"locality_slug": "nowhere"})
    assert unknown.status_code == 404 and unknown.json()["code"] == "locality_not_found"
    # Wardens can't add properties (properties.create is the owner's).
    assert client.post("/v1/properties", headers=world["warden"]["h"], json=body).status_code == 403


def test_weekly_reminder_while_over_at_most_once_in_7_days(client, db, world):
    """Srini, 2026-12-07: the warning left Today; owners still over a limit get a weekly email and push instead,
    never in the week a notice started (that message told them) nor in the 7 days before one ends."""
    op = world["operator_id"]
    sql_property(db, op, "One")
    sql_property(db, op, "Two")
    today = today_ist()

    def run(on):
        with _conn() as c:
            out = billing.run_daily(c, on)
            c.commit()
        return out.get("plan_limit_weekly", 0)

    assert run(today) == 0  # the notice starts today: the started message is enough
    assert run(today + timedelta(days=6)) == 0
    assert run(today + timedelta(days=7)) == 1
    assert run(today + timedelta(days=8)) == 0 and run(today + timedelta(days=13)) == 0
    assert run(today + timedelta(days=14)) == 1
    assert run(today + timedelta(days=23)) == 0  # the 7 days before the notice ends: the ending message
    assert run(today + timedelta(days=31)) == 1  # still over after it ended: weekly again
    rows = db.execute("""SELECT channel::text, language, variables FROM notifications_outbox
                         WHERE event_key = 'billing.plan_limit_weekly' ORDER BY id""").fetchall()
    assert [r[0] for r in rows] == ["email_ses"] * 3  # no SMS (and no app installed here, so no push)
    assert "/owner/billing" in rows[0][2]["link"] and rows[0][2]["plan"]

    # On a plan that allows what they have: the notices clear and the reminders stop.
    set_plan(db, op, "standard")
    assert run(today + timedelta(days=40)) == 0
