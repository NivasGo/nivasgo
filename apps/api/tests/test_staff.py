"""Staff and expense claims (docs/adr/0032 §2, §6, §7): staff members, salary and advances as money-book entries,
advances outstanding per person, expense claims that reach the book only when the owner approves, rejections with
a reason the submitter sees, scoping (another operator gets 404), permissions and audit rows."""
import uuid
from datetime import timedelta

import psycopg
import pytest

from app import book
from tests.conftest import completed_upload, make_user
from tests.test_money_book import audits, cat, rows, summary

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
    assert [x["ref"] for x in client.get("/v1/expense-claims", headers=h_staff).json()] == [c["ref"]]
    assert client.get("/v1/expense-claims", headers=world["warden"]["h"]).json() == []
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
    mine = client.get("/v1/expense-claims", headers=h_warden).json()[0]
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
