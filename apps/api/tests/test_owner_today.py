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
