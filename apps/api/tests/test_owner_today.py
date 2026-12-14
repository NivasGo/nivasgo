"""Today, the owner's day on one screen (docs/adr/0032 §5): beds, Pending rent, money in and out today, cash in
hand, bills to pay and expense claims waiting, from the same sources as the money book and the dashboard; each
part only for the permissions that may see it (left out, never 0); another operator gets 404."""
from datetime import timedelta

import pytest

from app import book
from tests.conftest import make_user, resident

TODAY = book.today_ist()


@pytest.fixture()
def place(client, world, girls_pg):
    return girls_pg["property"]["id"]


def cat(client, h, key):
    return next(c["id"] for c in client.get("/v1/book/categories", headers=h).json() if c["key"] == key)


def today(client, h, pid=None, **headers):
    r = client.get("/v1/owner/today", headers=h | headers, params={"property_id": pid} if pid else {})
    assert r.status_code == 200, r.text
    return r.json()


def add(client, h, pid, direction, amount, key, method="cash", **extra):
    r = client.post("/v1/book/entries", headers=h, json={
        "property_id": pid, "direction": direction, "amount_paise": amount, "method": method,
        "category_id": cat(client, h, key), **extra})
    assert r.status_code == 201, r.text


def test_the_day_matches_the_money_book_and_the_dashboard(client, db, world, place):
    h = world["owner"]["h"]
    t = today(client, h, place)
    assert t["today"] == str(TODAY) and t["property_id"] == place
    assert t["money"] == {"in_paise": 0, "out_paise": 0, "cash_expected_paise": 0, "last_count": None,
                          "bills_to_pay": 0, "bills_to_pay_paise": 0, "bills_overdue": 0}
    assert t["claims"] == {"waiting": 0, "waiting_paise": 0}

    assert client.post("/v1/book/openings", headers=h, json={
        "property_id": place, "account": "cash", "amount_paise": 500000, "as_of": str(TODAY)}).status_code == 201
    add(client, h, place, "in", 20000, "laundry")
    add(client, h, place, "out", 64000, "groceries")
    add(client, h, place, "out", 99900, "internet", method="upi")
    add(client, h, place, "out", 30000, "gas", entry_date=str(TODAY - timedelta(days=1)))  # not today
    assert client.post("/v1/book/cash-counts", headers=h,
                       json={"property_id": place, "counted_paise": 450000}).status_code == 201

    # Bills: one due today, one overdue, one paid (not counted), one due tomorrow (not yet).
    rec = client.post("/v1/book/recurring", headers=h, json={
        "property_id": place, "category_id": cat(client, h, "salaries"), "amount_paise": 600000, "method": "cash",
        "frequency": "monthly", "day_of_month": 1, "starts_on": str(TODAY - timedelta(days=90))}).json()
    for days, amount, status in ((0, 600000, "due"), (-3, 150000, "due"), (-5, 10000, "paid"), (1, 70000, "due")):
        db.execute("""INSERT INTO book_bills (recurring_id, operator_id, property_id, due_on, amount_paise, status,
                                              done_at)
                      VALUES (%s, %s, %s, %s, %s, %s, CASE WHEN %s = 'paid' THEN now() END)""",
                   (rec["id"], world["operator_id"], place, TODAY + timedelta(days=days), amount, status, status))

    # A claim from the warden waits for the owner.
    claim = client.post("/v1/expense-claims", headers=world["warden"]["h"], json={
        "property_id": place, "amount_paise": 25000, "category_id": cat(client, h, "cleaning")})
    assert claim.status_code == 201, claim.text

    t = today(client, h, place)
    s = client.get("/v1/book/summary", headers=h, params={"property_id": place}).json()
    m = t["money"]
    assert (m["in_paise"], m["out_paise"]) == (20000, 163900)
    assert (m["in_paise"], m["out_paise"]) == (s["today_totals"]["in_paise"], s["today_totals"]["out_paise"])
    assert m["cash_expected_paise"] == s["cash"]["balance_paise"] == 500000 + 20000 - 64000
    assert m["last_count"] == {"counted_on": str(TODAY), "counted_paise": 450000, "expected_paise": 456000,
                               "difference_paise": -6000}
    assert (m["bills_to_pay"], m["bills_to_pay_paise"], m["bills_overdue"]) == (2, 750000, 1)
    assert t["claims"] == {"waiting": 1, "waiting_paise": 25000}
    assert "profit_paise" not in str(t)

    d = client.get(f"/v1/properties/{place}/dashboard", headers=h).json()
    assert t["beds"] == {"total": d["total_beds"], "occupied": d["occupied_beds"], "available": d["available_beds"],
                         "held": d["held_beds"], "on_notice": d["on_notice"], "repair": d["repair_beds"]}
    assert t["beds"]["available"] == 5 and t["beds"]["total"] == 5
    assert t["rent"] == {"pending_rent_paise": d["pending_rent_paise"],
                         "residents_with_pending": d["residents_with_pending"],
                         "rent_due_this_month_paise": d["rent_due_this_month_paise"]}

    # All properties of the operator (X-Operator-Id): the same figures here, as there is one property.
    every = today(client, h, None, **{"X-Operator-Id": str(world["operator_id"])})
    assert every["property_id"] is None and every["money"]["in_paise"] == 20000
    assert every["money"]["last_count"] is None and every["claims"]["waiting"] == 1


def test_who_sees_what(client, db, world, place):
    # Warden: beds, rent and money, but not the claims the owner approves.
    w = today(client, world["warden"]["h"], place)
    assert w["money"] is not None and w["rent"] is not None and w["claims"] is None
    # Staff and tenants: no Today at all (no money, no personal data).
    assert client.get("/v1/owner/today", headers=world["staff"]["h"],
                      params={"property_id": place}).status_code == 403
    tenant = make_user(db, "+919000200077", "Tenant", [("tenant", None)])
    assert client.get("/v1/owner/today", headers=tenant["h"], params={"property_id": place}).status_code == 403
    assert client.get("/v1/owner/today", params={"property_id": place}).status_code == 401


def test_another_operator_gets_404_and_sees_none_of_ours(client, db, world, place):
    add(client, world["owner"]["h"], place, "in", 20000, "laundry")
    other = world["other_owner"]["h"]
    r = client.get("/v1/owner/today", headers=other, params={"property_id": place})
    assert r.status_code == 404 and r.json()["code"] == "property_not_found"
    mine = today(client, other)  # all of their own properties: none
    assert mine["beds"]["total"] == 0 and mine["money"]["in_paise"] == 0 and mine["rent"]["pending_rent_paise"] == 0


def test_tasks_due_today_and_overdue_match_the_tasks_page(client, db, world, place):
    h = world["owner"]["h"]
    r = client.post("/v1/tasks", headers=h, json={"property_id": place, "title": "Fix the geyser in room 102",
                                                   "due_on": str(TODAY)})
    assert r.status_code == 201, r.text
    db.execute("UPDATE tasks SET due_on = due_on - 3 WHERE id = %s", (r.json()["id"],))  # now overdue
    t = today(client, h, place)["tasks"]
    s = client.get("/v1/tasks/summary", headers=h, params={"property_id": place}).json()
    assert (t["today"], t["overdue"]) == (s["today"], s["overdue"]) and t["overdue"] == 1
    page = client.get("/v1/tasks", headers=h, params={"property_id": place, "view": "today", "limit": 5}).json()
    assert [x["id"] for x in t["items"]] == [x["id"] for x in page["items"]]
    assert t["items"][0]["title"] == "Fix the geyser in room 102" and t["items"][0]["overdue"]
    assert today(client, world["warden"]["h"], place)["tasks"]["overdue"] == 1


def test_open_complaints_oldest_first_with_the_room_and_no_names(client, db, world, place, girls_pg):
    h = world["owner"]["h"]
    stay = client.post("/v1/stays/move-in", headers=h, json={
        "bed_id": girls_pg["r101"]["beds"][0]["id"], "resident": resident(phone="+919000200071"),
        "move_in_date": str(TODAY - timedelta(days=20))})
    assert stay.status_code == 201, stay.text
    made = []
    for category in ("plumbing", "electricity", "water", "furniture"):
        r = client.post("/v1/complaints", headers=h, json={
            "stay_id": stay.json()["id"], "category": category, "description": f"Something wrong: {category}."})
        assert r.status_code == 201, r.text
        made.append(r.json())
    db.execute("UPDATE complaints SET created_at = created_at - interval '3 days' WHERE id = %s", (made[1]["id"],))
    closed = client.post(f"/v1/complaints/{made[3]['id']}/update", headers=h,
                         json={"status": "closed", "note": "Fixed the cupboard door."})
    assert closed.status_code == 200, closed.text
    c = today(client, h, place)["complaints"]
    assert c["open"] == 3 and [i["ref"] for i in c["items"]] == [made[1]["ref"], made[0]["ref"], made[2]["ref"]]
    first = c["items"][0]
    assert first["open_days"] == 3 and first["category"] == "electricity" and first["room"] == "101"
    assert set(first) == {"id", "ref", "category", "room", "status", "open_days"}  # no names, no phone
    assert "Priya" not in str(c) and "9000200071" not in str(c)
    assert today(client, world["warden"]["h"], place)["complaints"]["open"] == 3
    assert today(client, world["other_owner"]["h"])["complaints"] == {"open": 0, "items": []}


# --- Needs you now (Srini, owner experience pass 2026-12-07) -------------------------------------------------

def _request(db, world, place, kind, hours, name, phone):
    tenant = make_user(db, phone, name, [("tenant", None)])
    if kind == "visit":
        row = db.execute("""INSERT INTO visits (property_id, tenant_user_id, slot_at, respond_by)
                            VALUES (%s, %s, now() + interval '2 days', now() + make_interval(hours => %s))
                            RETURNING id, ref""", (place, tenant["id"], hours)).fetchone()
    else:
        row = db.execute("""INSERT INTO bookings (property_id, tenant_user_id, sharing, ac, attached_bath, rent_paise,
                                                  deposit_paise, booking_amount_paise, move_in_date, stay_months,
                                                  tenant_name, consent_shared_at, respond_by)
                            VALUES (%s, %s, 2, false, false, 900000, 900000, 200000, current_date + 5, 3, %s,
                                    now(), now() + make_interval(hours => %s)) RETURNING id, ref""",
                         (place, tenant["id"], name, hours)).fetchone()
    return {"id": str(row[0]), "ref": row[1]}


def _move_in(client, h, bed, phone, name, days_ago):
    r = client.post("/v1/stays/move-in", headers=h, json={
        "bed_id": bed, "resident": resident(phone=phone, full_name=name),
        "move_in_date": str(TODAY - timedelta(days=days_ago))})
    assert r.status_code == 201, r.text
    return r.json()["id"]


@pytest.fixture()
def busy_day(client, db, world, place, girls_pg):
    """Two requests, two residents who haven't paid (one for longer), an overdue task, a task due today and an open
    complaint, at a property whose beds were last confirmed yesterday (moving in doesn't count as the check)."""
    h = world["owner"]["h"]
    visit = _request(db, world, place, "visit", 20, "Anil Kumar", "+919000200081")
    booking = _request(db, world, place, "booking", 3, "Divya Rao", "+919000200082")
    beds = girls_pg["r101"]["beds"] + girls_pg["r102"]["beds"]
    recent = _move_in(client, h, beds[0]["id"], "+919000200083", "Sneha Patel", 3)
    older = _move_in(client, h, beds[1]["id"], "+919000200084", "Kavya Iyer", 3)
    # This month's rent for both; Kavya also owes last month, so her oldest unpaid month is earlier: she comes
    # first although Sneha owes as much this month.
    month = TODAY.replace(day=1)
    last = (month - timedelta(days=1)).replace(day=1)
    for stay, period, amount in ((recent, month, 900000), (older, month, 900000), (older, last, 50000)):
        db.execute("""INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, period, created_by)
                      VALUES (%s, 'rent_due', %s, %s, %s) ON CONFLICT DO NOTHING""",
                   (stay, amount, period, world["owner"]["id"]))
    late = client.post("/v1/tasks", headers=h, json={"property_id": place, "title": "Fix the geyser",
                                                     "due_on": str(TODAY)}).json()
    db.execute("UPDATE tasks SET due_on = due_on - 2 WHERE id = %s", (late["id"],))
    now = client.post("/v1/tasks", headers=h, json={"property_id": place, "title": "Clean the tank",
                                                    "due_on": str(TODAY)}).json()
    complaint = client.post("/v1/complaints", headers=h, json={
        "stay_id": recent, "category": "plumbing", "description": "The tap leaks all night."}).json()
    db.execute("""INSERT INTO vacancy_confirmations (property_id, via, confirmed_by, confirmed_at)
                  VALUES (%s, 'web', %s, now() - interval '1 day')""", (place, world["owner"]["id"]))
    return {"visit": visit, "booking": booking, "recent": recent, "older": older, "late": late["id"],
            "now": now["id"], "complaint": complaint}


def test_needs_you_now_is_one_list_ordered_by_urgency(client, db, world, place, busy_day):
    t = today(client, world["owner"]["h"], place)
    items = t["needs_you_now"]["items"]
    kinds = [i["kind"] for i in items]
    assert kinds == sorted(kinds, key=["request", "unpaid_rent", "task", "complaint", "confirm_beds"].index)
    by = {k: [i for i in items if i["kind"] == k] for k in kinds}
    assert [i["id"] for i in by["request"]] == [busy_day["booking"]["id"], busy_day["visit"]["id"]]
    assert [i["id"] for i in by["unpaid_rent"]] == [busy_day["older"], busy_day["recent"]]
    tasks = [i["id"] for i in by["task"]]
    assert tasks[0] == busy_day["late"] and busy_day["now"] in tasks  # overdue first, then due today
    assert [i["id"] for i in by["complaint"]] == [busy_day["complaint"]["id"]]
    assert [i["id"] for i in by["confirm_beds"]] == [place]
    (booking, visit), (kavya, sneha), late = by["request"], by["unpaid_rent"], by["task"][0]
    complaint, beds = by["complaint"][0], by["confirm_beds"][0]
    assert booking["ref"] == busy_day["booking"]["ref"] and booking["ref"].startswith("BK-")
    assert booking["actions"] == ["accept", "decline"] and visit["actions"] == ["confirm_visit", "decline"]
    assert booking["first_name"] == "Divya" and booking["deadline"] < visit["deadline"]
    assert kavya["first_name"] == "Kavya" and kavya["days"] > sneha["days"]
    assert kavya["actions"] == ["record_rent", "remind_all"] and kavya["amount_paise"] > sneha["amount_paise"]
    assert late["days"] == 2 and late["task"]["title"] == "Fix the geyser" and late["actions"] == ["mark_done"]
    assert complaint["actions"] == ["assign"] and complaint["room"] == "101" and complaint["days"] == 0
    assert beds["actions"] == ["confirm_beds"] and beds["property_name"] == "Sri Sai Ladies Hostel"
    # People see first names and readable references only: no phone, full name or surname.
    for leak in ("9000200083", "Patel", "Iyer", "Rao", "+91"):
        assert leak not in str(t["needs_you_now"])
    assert t["needs_you_now"]["more"] == ({"task": len(tasks) - 5} if len(tasks) > 5 else {})


def test_confirming_beds_today_takes_it_off_the_list(client, db, world, place, busy_day):
    h = world["owner"]["h"]
    assert client.post(f"/v1/properties/{place}/vacancy/confirm", headers=h).status_code == 201
    kinds = [i["kind"] for i in today(client, h, place)["needs_you_now"]["items"]]
    assert "confirm_beds" not in kinds and kinds[0] == "request"


def test_at_most_five_of_a_kind_and_the_rest_counted(client, db, world, place):
    h = world["owner"]["h"]
    for n in range(7):
        r = client.post("/v1/tasks", headers=h, json={"property_id": place, "title": f"Task {n}",
                                                      "due_on": str(TODAY)})
        assert r.status_code == 201, r.text
    n = today(client, h, place)["needs_you_now"]
    due = client.get("/v1/tasks/summary", headers=h, params={"property_id": place}).json()["today"]
    assert due >= 7  # with the starter tasks of a new property
    assert sum(i["kind"] == "task" for i in n["items"]) == 5 and n["more"] == {"task": due - 5}


def test_needs_you_now_warden_owner_staff_and_another_operator(client, db, world, place, busy_day):
    owner = today(client, world["owner"]["h"], place)["needs_you_now"]
    warden = today(client, world["warden"]["h"], place)["needs_you_now"]
    # A warden may act on every kind here (bookings, rent, tasks, complaints, beds): the same list.
    assert [(i["kind"], i["id"], i["actions"]) for i in warden["items"]] == \
        [(i["kind"], i["id"], i["actions"]) for i in owner["items"]]
    # Staff never reach Today (no personal data); another operator gets 404 and an empty list of its own.
    assert client.get("/v1/owner/today", headers=world["staff"]["h"],
                      params={"property_id": place}).status_code == 403
    r = client.get("/v1/owner/today", headers=world["other_owner"]["h"], params={"property_id": place})
    assert r.status_code == 404 and r.json()["code"] == "property_not_found"
    assert today(client, world["other_owner"]["h"])["needs_you_now"] == {"items": [], "more": {}, "hold_hours": 24}


def test_request_items_say_who_and_what_room(client, db, world, place, busy_day):
    """Srini, owner walk fixes 2026-12-07, item 2: "Kiran · IT employee · 3 sharing · ₹7,500". The occupation is the
    requester's personal data: owners and wardens see it (the read is logged), staff never reach Today."""
    db.execute("UPDATE bookings SET occupation = 'IT employee' WHERE id = %s", (busy_day["booking"]["id"],))
    items = today(client, world["warden"]["h"], place)["needs_you_now"]["items"]
    booking = next(i for i in items if i["id"] == busy_day["booking"]["id"])
    visit = next(i for i in items if i["id"] == busy_day["visit"]["id"])
    assert (booking["first_name"], booking["occupation"], booking["sharing"], booking["rent_paise"]) == \
        ("Divya", "IT employee", 2, 900000)
    assert booking["ac"] is False and booking["attached_bath"] is False and booking["booking_amount_paise"] == 200000
    assert (visit["occupation"], visit["sharing"], visit["rent_paise"]) == (None, None, None)
    logged = db.execute("SELECT actor_id, detail FROM audit_log WHERE action = 'requests.today'").fetchall()
    assert [(str(a), m["count"]) for a, m in logged] == [(str(world["warden"]["id"]), 1)]
    # Without an occupation the item leaves it out (nothing to log).
    db.execute("UPDATE bookings SET occupation = NULL WHERE id = %s", (busy_day["booking"]["id"],))
    item = next(i for i in today(client, world["owner"]["h"], place)["needs_you_now"]["items"]
                if i["id"] == busy_day["booking"]["id"])
    assert item["occupation"] is None and item["sharing"] == 2
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'requests.today'").fetchone()[0] == 1


# --- All properties (Srini, 2026-12-13): Today without a property shows every property of the operator --------

def _property(db, operator_id, name):
    return db.execute("""INSERT INTO properties (operator_id, name, gender_policy, address, locality, city)
                         VALUES (%s, %s, 'girls', 'Road 1', 'Madhapur', 'Hyderabad') RETURNING id""",
                      (operator_id, name)).fetchone()[0]


def test_all_properties_lists_every_property_of_the_operator_and_never_another(client, db, world, place, busy_day):
    second = _property(db, world["operator_id"], "Lotus Gents Hostel")
    other = _property(db, db.execute("SELECT id FROM operators WHERE name = 'Other PG'").fetchone()[0],
                      "Someone Else Residency")
    elsewhere = _request(db, world, second, "booking", 2, "Meena Roy", "+919000200091")
    foreign = _request(db, world, other, "booking", 2, "Zara Khan", "+919000200092")
    items = today(client, world["owner"]["h"])["needs_you_now"]["items"]  # no property_id: all of them
    assert {i["property_name"] for i in items} == {"Sri Sai Ladies Hostel", "Lotus Gents Hostel"}
    ids = {i["id"] for i in items}
    assert elsewhere["id"] in ids and busy_day["booking"]["id"] in ids and foreign["id"] not in ids
    assert next(i for i in items if i["id"] == elsewhere["id"])["property_name"] == "Lotus Gents Hostel"
    # The other operator sees only their own property, and a property of ours is 404 for them.
    mine = today(client, world["other_owner"]["h"])["needs_you_now"]["items"]
    assert {i["property_name"] for i in mine} <= {"Someone Else Residency"} and ids.isdisjoint(i["id"] for i in mine)
    r = client.get("/v1/owner/today", headers=world["other_owner"]["h"], params={"property_id": str(second)})
    assert r.status_code == 404 and r.json()["code"] == "property_not_found"


def test_a_confirmed_visit_past_its_time_asks_did_the_visit_happen(client, db, world, place, busy_day):
    """Srini, request 2026-12-13: after the visit time Needs you now asks "Did the visit happen?" (Yes/No);
    only the owner's people see it, another operator never does, and answering takes it off the list."""
    h, vid = world["owner"]["h"], busy_day["visit"]["id"]
    client.post(f"/v1/owner/visits/{vid}/confirm", headers=h)

    def asked(headers):
        items = today(client, headers, place)["needs_you_now"]["items"]
        return [i for i in items if i["kind"] == "visit_check"]

    assert asked(h) == []  # confirmed, but the time has not come
    db.execute("UPDATE visits SET slot_at = now() - interval '2 hours' WHERE id = %s", (vid,))
    [item] = asked(h)
    assert item["id"] == vid and item["actions"] == ["visit_happened", "visit_no_show"]
    assert item["first_name"] and " " not in item["first_name"] and "phone" not in str(item)
    assert asked(world["warden"]["h"])
    listed = client.get("/v1/owner/requests", headers=h).json()["items"]
    assert [i["visit_check"] for i in listed if i["id"] == vid] == [True]  # the Requests page asks the same
    assert today(client, world["other_owner"]["h"])["needs_you_now"]["items"] == []
    assert client.post(f"/v1/owner/visits/{vid}/complete", headers=h).status_code == 200
    assert asked(h) == []
