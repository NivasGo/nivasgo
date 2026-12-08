"""Staff and expense claims (docs/adr/0032 §2, §6, §7): staff members, salary and advances as money-book entries,
advances outstanding per person, expense claims that reach the book only when the owner approves, rejections with
a reason the submitter sees, scoping (another operator gets 404), permissions and audit rows."""
import uuid
from datetime import UTC, datetime, timedelta

import psycopg
import pytest

from app import book
from tests.conftest import completed_upload, make_user, unlimited_plan
from tests.test_money_book import audits, cat, rows, summary, worker

TODAY = book.today_ist()


@pytest.fixture()
def place(client, world, girls_pg):
    return girls_pg["property"]["id"]


def member(client, h, place, **extra):
    r = client.post("/v1/staff", headers=h, json={
        "property_id": place, "name": "Ramu", "job": "cleaner", "salary_paise": 600000,
        "joined_on": str(TODAY - timedelta(days=100)), **extra})
    assert r.status_code == 201, r.text
    return r.json()


def claim(client, h, place, amount=64000, key="groceries", **extra):
    r = client.post("/v1/expense-claims", headers=h, json={
        "property_id": place, "amount_paise": amount, "category_id": cat_any(client, h, key), **extra})
    assert r.status_code == 201, r.text
    return r.json()


def cat_any(client, h, key):
    return next(c["id"] for c in client.get("/v1/expense-claims/categories", headers=h).json() if c["key"] == key)


def test_salary_and_advances_are_book_entries_with_the_advance_outstanding(client, db, world, place):
    h = world["owner"]["h"]
    m = member(client, h, place, phone="+919000200055")
    assert m["advances_outstanding_paise"] == 0 and m["phone"] == "+919000200055"
    pay = lambda **b: client.post(f"/v1/staff/{m['id']}/payments", headers=h, json=b)  # noqa: E731
    adv = pay(kind="advance", amount_paise=200000, note="School fees")
    assert adv.status_code == 201 and adv.json()["ref"].startswith("MB-")
    # A salary may hold back part of the advance, never more than is outstanding.
    assert pay(kind="salary", amount_paise=300000, recovered_paise=250000).json()["code"] == "staff_recovery_too_large"
    sal = pay(kind="salary", amount_paise=500000, recovered_paise=100000, method="upi")
    assert sal.status_code == 201
    got = client.get(f"/v1/staff/{m['id']}", headers=h).json()
    assert got["advances_outstanding_paise"] == 100000 and got["last_salary_on"] == str(TODAY)
    assert [p["kind"] for p in got["payments"]] and len(got["payments"]) == 2
    # In the book: two expenses in Salaries, tagged with the person; profit counts what left the drawer.
    lines = [r for r in rows(client, h, place) if r["category_key"] == "salaries"]
    assert sorted(r["amount_paise"] for r in lines) == [200000, 500000]
    assert summary(client, h, place)["month_totals"]["out_paise"] == 700000
    entry = client.get(f"/v1/book/entries/{sal.json()['id']}", headers=h).json()
    assert entry["staff_member"] == "Ramu" and entry["staff_kind"] == "salary" and entry["recovered_paise"] == 100000
    # Reversing the advance: it no longer counts as outstanding (the recovery stays recorded).
    assert client.post(f"/v1/book/entries/{adv.json()['id']}/reverse", headers=h,
                       json={"reason": "Entered by mistake"}).status_code == 201
    assert client.get(f"/v1/staff/{m['id']}", headers=h).json()["advances_outstanding_paise"] == -100000
    assert audits(db, "staff.add") == 1 and audits(db, "staff.advance") == 1 and audits(db, "staff.salary") == 1


def test_staff_list_update_and_who_may_see_it(client, db, world, place):
    h = world["owner"]["h"]
    m = member(client, h, place, phone="+919000200055")
    r = client.put(f"/v1/staff/{m['id']}", headers=h, json={
        "name": "Ramu K", "job": "cleaner", "salary_paise": 650000, "phone": None, "active": False})
    assert r.status_code == 200 and r.json()["active"] is False and r.json()["phone"] is None
    assert [x["name"] for x in client.get("/v1/staff", headers=h).json()] == ["Ramu K"]
    # Staff management is the owner's: wardens and staff are refused; another operator gets 404.
    for who in ("warden", "staff"):
        assert client.get("/v1/staff", headers=world[who]["h"]).status_code == 403
    other = world["other_owner"]["h"]
    assert client.get(f"/v1/staff/{m['id']}", headers=other).status_code == 404
    assert client.post(f"/v1/staff/{m['id']}/payments", headers=other,
                       json={"kind": "salary", "amount_paise": 100}).status_code == 404
    assert client.post("/v1/staff", headers=other, json={
        "property_id": place, "name": "X Y", "job": "cook", "salary_paise": 1,
        "joined_on": str(TODAY)}).status_code == 404
    assert audits(db, "staff.update") == 1
    # Never in the logs: the phone number.
    assert not db.execute("SELECT 1 FROM audit_log WHERE detail::text LIKE '%%9000200055%%'").fetchone()


def test_owner_links_a_staff_member_to_a_warden_or_staff_login(client, db, world, place):
    """Follow-up 3: the owner picks one of the operator's warden/staff logins (or none) for a person on the payroll;
    only that operator's logins, another operator gets 404, the database refuses anyone else, audit-logged."""
    h = world["owner"]["h"]
    logins = client.get("/v1/staff/logins", headers=h).json()
    assert {(x["name"], x["role"]) for x in logins} == {("Lakshmi", "warden"), ("Cook Raju", "staff")}
    assert all(set(x) == {"user_id", "name", "role"} for x in logins)  # no phone, no email
    m = member(client, h, place, user_id=str(world["staff"]["id"]))
    assert m["user_id"] == str(world["staff"]["id"]) and m["login_name"] == "Cook Raju"
    base = {"name": "Ramu", "job": "cleaner", "salary_paise": 600000, "phone": None, "active": True}
    # Left out: the link stays. Sent: changes (warden), or null: none.
    assert client.put(f"/v1/staff/{m['id']}", headers=h, json=base).json()["user_id"] == str(world["staff"]["id"])
    r = client.put(f"/v1/staff/{m['id']}", headers=h, json=base | {"user_id": str(world["warden"]["id"])})
    assert r.status_code == 200 and r.json()["login_name"] == "Lakshmi"
    assert client.put(f"/v1/staff/{m['id']}", headers=h, json=base | {"user_id": None}).json()["user_id"] is None
    # Not on this operator's team as warden/staff: the owner themself, another operator's owner, a stranger.
    for who in (world["owner"]["id"], world["other_owner"]["id"], uuid.uuid4()):
        r = client.put(f"/v1/staff/{m['id']}", headers=h, json=base | {"user_id": str(who)})
        assert r.json()["code"] == "staff_login_invalid", r.text
    assert client.post("/v1/staff", headers=h, json={
        "property_id": place, "name": "X Y", "job": "cook", "salary_paise": 1, "joined_on": str(TODAY),
        "user_id": str(world["other_owner"]["id"])}).json()["code"] == "staff_login_invalid"
    # Another operator: 404 for the member, and their own logins list holds none of ours.
    other = world["other_owner"]["h"]
    assert client.put(f"/v1/staff/{m['id']}", headers=other,
                      json=base | {"user_id": str(world["staff"]["id"])}).status_code == 404
    assert client.get("/v1/staff/logins", headers=other).json() == []
    for who in ("warden", "staff"):
        assert client.get("/v1/staff/logins", headers=world[who]["h"]).status_code == 403
    # The database refuses a login that is not this operator's warden or staff (migration 057).
    with pytest.raises(psycopg.errors.CheckViolation):
        with db.transaction():
            db.execute("UPDATE staff_members SET user_id = %s WHERE id = %s", (world["owner"]["id"], m["id"]))
    details = [d[0] for d in db.execute("SELECT detail FROM audit_log WHERE action = 'staff.update' "
                                        "ORDER BY at").fetchall()]
    assert [d.get("login_user_id") for d in details] == [None, str(world["warden"]["id"]), None]
    assert ["login_user_id" in d for d in details] == [False, True, True]


def test_a_claim_reaches_the_book_only_when_the_owner_approves(client, db, world, place):
    h_staff, h_owner = world["staff"]["h"], world["owner"]["h"]
    receipt = completed_upload(db, world["staff"]["id"], place, "claim_photo", "image/jpeg")
    c = claim(client, h_staff, place, vendor="Vijaya Dairy", note="Milk", receipt_upload_id=receipt,
              spent_on=str(TODAY - timedelta(days=1)))
    assert c["ref"].startswith("EC-") and c["status"] == "submitted" and c["mine"]
    assert not [r for r in rows(client, h_owner, place) if r["category_key"] == "groceries"]
    # The owner hears about it (push; email when verified), never by SMS.
    sent = db.execute("SELECT channel::text FROM notifications_outbox WHERE event_key = 'expense.claim_submitted'"
                      ).fetchall()
    assert ("email_ses",) in sent and ("sms",) not in sent
    # Staff see only their own claims; the warden (who did not submit it) does not see it.
    assert [x["ref"] for x in client.get("/v1/expense-claims", headers=h_staff).json()["items"]] == [c["ref"]]
    assert client.get("/v1/expense-claims", headers=world["warden"]["h"]).json()["items"] == []
    assert client.post(f"/v1/expense-claims/{c['id']}/approve", headers=world["warden"]["h"],
                       json={}).status_code == 403
    ok = client.post(f"/v1/expense-claims/{c['id']}/approve", headers=h_owner, json={"method": "cash"})
    assert ok.status_code == 200 and ok.json()["status"] == "approved" and ok.json()["entry_ref"].startswith("MB-")
    line = next(r for r in rows(client, h_owner, place) if r["ref"] == ok.json()["entry_ref"])
    assert line["amount_paise"] == 64000 and line["entry_date"] == str(TODAY - timedelta(days=1))
    assert line["receipt_upload_id"] == receipt  # the claim's receipt shows on the entry
    assert client.post(f"/v1/expense-claims/{c['id']}/approve", headers=h_owner,
                       json={}).json()["code"] == "expense_claim_decided"
    assert audits(db, "expense_claim.submit") == 1 and audits(db, "expense_claim.approve") == 1
    # The claim row can't be changed afterwards (the database refuses).
    with pytest.raises(psycopg.errors.RestrictViolation):
        db.execute("UPDATE expense_claims SET amount_paise = 1 WHERE id = %s", (c["id"],))


def test_a_rejected_claim_carries_the_reason_the_submitter_sees(client, db, world, place):
    h_warden, h_owner = world["warden"]["h"], world["owner"]["h"]
    c = claim(client, h_warden, place, amount=45000, key="repairs")
    assert client.post(f"/v1/expense-claims/{c['id']}/reject", headers=h_owner,
                       json={"reason": "no"}).status_code == 422
    r = client.post(f"/v1/expense-claims/{c['id']}/reject", headers=h_owner,
                    json={"reason": "Bought twice; Ravi already fixed it"})
    assert r.status_code == 200 and r.json()["status"] == "rejected"
    mine = client.get("/v1/expense-claims", headers=h_warden).json()["items"][0]
    assert mine["reason"] == "Bought twice; Ravi already fixed it" and mine["entry_ref"] is None
    assert not [x for x in rows(client, h_owner, place) if x["category_key"] == "repairs"]
    assert audits(db, "expense_claim.reject") == 1


def test_claims_are_scoped_and_checked(client, db, world, place):
    h_staff = world["staff"]["h"]
    other = world["other_owner"]["h"]
    c = claim(client, h_staff, place)
    assert client.post(f"/v1/expense-claims/{c['id']}/approve", headers=other, json={}).status_code == 404
    assert client.post("/v1/expense-claims", headers=other, json={
        "property_id": place, "amount_paise": 100, "category_id": cat_any(client, other, "gas")}).status_code == 404
    # An income category can't be claimed.
    laundry = cat(client, world["owner"]["h"], "laundry")
    assert client.post("/v1/expense-claims", headers=h_staff, json={
        "property_id": place, "amount_paise": 100, "category_id": laundry}).json()["code"] == "book_category_mismatch"
    # A tenant can't submit claims.
    tenant = make_user(db, "+919000200071", "Tenant", [("tenant", None)])
    assert client.post("/v1/expense-claims", headers=tenant["h"], json={
        "property_id": place, "amount_paise": 100, "category_id": laundry}).status_code == 403
    # The offline queue: the same key once, even when the receipt was uploaded again.
    h = h_staff | {"Idempotency-Key": str(uuid.uuid4())}
    body = {"property_id": place, "amount_paise": 9900, "category_id": cat_any(client, h_staff, "gas")}
    a = client.post("/v1/expense-claims", headers=h, json=body)
    b = client.post("/v1/expense-claims", headers=h, json=body | {"receipt_upload_id": str(c["id"])})
    assert a.status_code == 201 and a.json()["ref"] == b.json()["ref"]
    # Staff may upload a claim receipt but not a money-book receipt.
    up = {"content_type": "image/jpeg", "size_bytes": 1000, "property_id": place}
    assert client.post("/v1/uploads", headers=h_staff, json=up | {"purpose": "claim_photo"}).status_code == 201
    assert client.post("/v1/uploads", headers=h_staff, json=up | {"purpose": "receipt_photo"}).status_code == 403


def test_book_summary_says_when_salaries_went_out_this_month(client, world, place):
    """Money's "So far this month" explains a loss from data: the salaries paid this month and the day."""
    h = world["owner"]["h"]
    s = summary(client, h, place)
    assert s["month_salaries_paise"] == 0 and s["month_salaries_paid_on"] is None
    m = member(client, h, place)
    sal = client.post(f"/v1/staff/{m['id']}/payments", headers=h, json={"kind": "salary", "amount_paise": 600000})
    assert sal.status_code == 201, sal.text
    s = summary(client, h, place)
    assert s["month_salaries_paise"] == 600000 and s["month_salaries_paid_on"] == str(TODAY)
    # A reversed salary no longer counts.
    client.post(f"/v1/book/entries/{sal.json()['id']}/reverse", headers=h, json={"reason": "Entered twice"})
    assert summary(client, h, place)["month_salaries_paise"] == 0
    # Another operator never sees these figures.
    other = client.get("/v1/book/summary", headers=world["other_owner"]["h"], params={"property_id": place})
    assert other.status_code == 404


# --- daily-ops follow-ups 2026-12-08 --------------------------------------------------------------------------------

def second_place(client, db, world):
    unlimited_plan(db, world["operator_id"])
    r = client.post("/v1/properties", headers=world["owner"]["h"], json={
        "name": "Ashoka Men's PG", "gender_policy": "boys", "address": "Plot 4, Gachibowli",
        "locality": "Gachibowli", "city": "Hyderabad", "food_included": True})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_all_properties_claims_with_status_filter_and_cursor(client, db, world, place):
    """Follow-up 2: the owner sees claims across every property (each names its property), filters by status and
    pages with a cursor; staff and wardens see only their own; another operator sees none and gets 404."""
    h_owner, h_staff, h_warden = world["owner"]["h"], world["staff"]["h"], world["warden"]["h"]
    ashoka = second_place(client, db, world)
    a = claim(client, h_staff, place, amount=10000)
    b = claim(client, h_warden, ashoka, amount=20000)
    c = claim(client, h_warden, ashoka, amount=30000)
    client.post(f"/v1/expense-claims/{c['id']}/reject", headers=h_owner, json={"reason": "Bought twice already"})
    got = client.get("/v1/expense-claims", headers=h_owner).json()
    # Waiting first (newest first), then the decided ones; every row names its property.
    assert [x["ref"] for x in got["items"]] == [b["ref"], a["ref"], c["ref"]] and got["next_cursor"] is None
    assert {x["property"] for x in got["items"]} == {"Sri Sai Ladies Hostel", "Ashoka Men's PG"}
    waiting = client.get("/v1/expense-claims", headers=h_owner, params={"status": "submitted"}).json()["items"]
    assert [x["ref"] for x in waiting] == [b["ref"], a["ref"]]
    rejected = client.get("/v1/expense-claims", headers=h_owner, params={"status": "rejected"}).json()["items"]
    assert [x["ref"] for x in rejected] == [c["ref"]]
    one = client.get("/v1/expense-claims", headers=h_owner, params={"property_id": ashoka}).json()["items"]
    assert [x["ref"] for x in one] == [b["ref"], c["ref"]]
    # Cursor pagination: one at a time, every claim once, in the same order.
    seen, cursor = [], None
    for _ in range(5):
        page = client.get("/v1/expense-claims", headers=h_owner,
                          params={"limit": 1} | ({"cursor": cursor} if cursor else {})).json()
        seen += [x["ref"] for x in page["items"]]
        cursor = page["next_cursor"]
        if not cursor:
            break
    assert seen == [b["ref"], a["ref"], c["ref"]]
    assert client.get("/v1/expense-claims", headers=h_owner, params={"cursor": "forged.abc"}).status_code == 422
    # Staff and wardens: their own only, across properties too.
    assert [x["ref"] for x in client.get("/v1/expense-claims", headers=h_staff).json()["items"]] == [a["ref"]]
    assert {x["ref"] for x in client.get("/v1/expense-claims", headers=h_warden).json()["items"]} == {
        b["ref"], c["ref"]}
    # Another operator: nothing of ours, and 404 for our property.
    other = world["other_owner"]["h"]
    assert client.get("/v1/expense-claims", headers=other).json()["items"] == []
    assert client.get("/v1/expense-claims", headers=other, params={"property_id": ashoka}).status_code == 404


def test_a_claims_receipt_opens_only_through_the_checked_file_link(client, db, world, place):
    """Follow-up 1: the receipt thumbnail is GET /v1/files/{id}: the owner and wardens open it (audit-logged, a link
    of at most 5 minutes); staff who did not send it and another operator get 404."""
    receipt = completed_upload(db, world["warden"]["id"], place, "claim_photo", "image/jpeg")
    db.execute("UPDATE uploads SET status = 'processed', scan_status = 'clean', scanned_at = now() WHERE id = %s",
               (receipt,))
    claim(client, world["warden"]["h"], place, receipt_upload_id=receipt)
    r = client.get(f"/v1/files/{receipt}", headers=world["owner"]["h"])
    assert r.status_code == 200, r.text
    expires = datetime.fromisoformat(r.json()["expires_at"].replace("Z", "+00:00"))
    assert expires <= datetime.now(UTC) + timedelta(seconds=301)
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'file.read' AND entity_id = %s",
                      (receipt,)).fetchone()[0] == 1
    assert client.get(f"/v1/files/{receipt}", headers=world["other_owner"]["h"]).status_code == 404
    assert client.get(f"/v1/files/{receipt}", headers=world["staff"]["h"]).status_code in (403, 404)


def test_salary_posting_makes_a_bill_to_pay_never_a_payment(client, db, world, place):
    """Follow-up 3: off by default; turned on, the worker posts the monthly salary as a bill on the day; nothing is
    paid until the owner marks it paid, which writes the person's salary entry dated today. Audit-logged; another
    operator gets 404; wardens may not pay a salary bill."""
    h = world["owner"]["h"]
    m = member(client, h, place)
    assert m["salary_posting"] is None
    url = f"/v1/staff/{m['id']}/salary-posting"
    # Another operator, a warden and staff can't touch it.
    assert client.put(url, headers=world["other_owner"]["h"], json={"on": True}).status_code == 404
    for who in ("warden", "staff"):
        assert client.put(url, headers=world[who]["h"], json={"on": True}).status_code == 403
    on = client.put(url, headers=h, json={"on": True, "day_of_month": TODAY.day, "method": "upi"})
    assert on.status_code == 200, on.text
    assert on.json()["salary_posting"] == {"on": True, "day_of_month": TODAY.day, "method": "upi",
                                           "next_due": str(TODAY)}
    rec = db.execute("SELECT * FROM book_recurring WHERE staff_member_id = %s", (m["id"],)).fetchone()
    assert rec is not None
    # The worker posts it as a bill once; nothing reaches the book on its own.
    assert worker(book.post_bills, TODAY) == 1 and worker(book.post_bills, TODAY) == 0
    bills = client.get("/v1/book/bills", headers=h, params={"property_id": place}).json()
    bill = next(b for b in bills if b["staff_member_id"] == m["id"])
    assert bill["amount_paise"] == 600000 and bill["vendor"] == "Ramu" and bill["category_key"] == "salaries"
    assert not [r for r in rows(client, h, place) if r["category_key"] == "salaries"]
    # Moving the day in the same month does not post a second bill this month.
    other_day = 1 if TODAY.day != 1 else 2
    client.put(url, headers=h, json={"on": True, "day_of_month": other_day})
    first = TODAY.replace(day=1)
    for n in range(0, 31):
        if (first + timedelta(days=n)).month == TODAY.month:
            worker(book.post_bills, first + timedelta(days=n), 0)
    assert db.execute("SELECT count(*) FROM book_bills WHERE recurring_id = %s", (rec[0],)).fetchone()[0] == 1
    # A warden sees the bill but can't pay a salary; the owner pays it: the person's salary entry, today.
    assert client.post(f"/v1/book/bills/{bill['id']}/pay", headers=world["warden"]["h"], json={}).status_code == 403
    paid = client.post(f"/v1/book/bills/{bill['id']}/pay", headers=h, json={})
    assert paid.status_code == 201, paid.text
    entry = paid.json()
    assert entry["staff_member"] == "Ramu" and entry["staff_kind"] == "salary" and entry["entry_date"] == str(TODAY)
    detail = client.get(f"/v1/staff/{m['id']}", headers=h).json()
    assert detail["last_salary_on"] == str(TODAY) and [p["kind"] for p in detail["payments"]] == ["salary"]
    # The posting follows the salary; it pauses when the person leaves; and turns off.
    base = {"name": "Ramu", "job": "cleaner", "salary_paise": 650000, "phone": None, "active": True}
    client.put(f"/v1/staff/{m['id']}", headers=h, json=base)
    assert db.execute("SELECT amount_paise FROM book_recurring WHERE id = %s", (rec[0],)).fetchone()[0] == 650000
    left = client.put(f"/v1/staff/{m['id']}", headers=h, json=base | {"active": False}).json()
    assert left["salary_posting"]["on"] is False
    assert client.put(url, headers=h, json={"on": True}).json()["code"] == "staff_salary_missing"
    client.put(f"/v1/staff/{m['id']}", headers=h, json=base)
    assert client.put(url, headers=h, json={"on": True, "day_of_month": 5}).json()["salary_posting"]["on"] is True
    off = client.put(url, headers=h, json={"on": False}).json()
    assert off["salary_posting"]["on"] is False and off["salary_posting"]["next_due"] is None
    assert audits(db, "staff.salary_posting") >= 4
    # The database keeps a salary posting monthly, in salaries, at the person's property.
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("UPDATE book_recurring SET frequency = 'weekly', day_of_month = NULL, weekday = 1 WHERE id = %s",
                   (rec[0],))
