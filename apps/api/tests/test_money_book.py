"""Income & expenses, the money book (docs/adr/0032 §1, §6, §7): append-only entries with reversals, rent and
deposits read from the rent ledger without copies, cash and bank balances, cash counts, recurring bills, reports,
downloads, scoping (another operator gets 404) and audit rows."""
from datetime import date, timedelta

import psycopg
import pytest
from psycopg.rows import dict_row

from app import book
from app.notifications.service import render
from tests.conftest import TEST_DSN, completed_upload, make_user, resident
from tests.test_payments import accepted_booking, complete, pg  # noqa: F401  (fixture)


def today() -> date:
    """IST today, read at each use: a module-level date goes stale when the run crosses midnight IST."""
    return book.today_ist()


def cat(client, h, key):
    return next(c["id"] for c in client.get("/v1/book/categories", headers=h).json() if c["key"] == key)


def add(client, h, pid, direction, amount, key, method="cash", **extra):
    r = client.post("/v1/book/entries", headers=h, json={
        "property_id": pid, "direction": direction, "amount_paise": amount, "method": method,
        "category_id": cat(client, h, key), **extra})
    assert r.status_code == 201, r.text
    return r.json()


def rows(client, h, pid=None, **q):
    params = {"limit": 100, **q} | ({"property_id": pid} if pid else {})
    r = client.get("/v1/book/rows", headers=h, params=params)
    assert r.status_code == 200, r.text
    return r.json()["items"]


def summary(client, h, pid=None):
    r = client.get("/v1/book/summary", headers=h, params={"property_id": pid} if pid else {})
    assert r.status_code == 200, r.text
    return r.json()


def worker(fn, *args):
    """What the worker does: its own connection with dict rows, committed."""
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        return fn(c, *args)


def audits(db, action):
    return db.execute("SELECT count(*) FROM audit_log WHERE action = %s", (action,)).fetchone()[0]


@pytest.fixture()
def place(client, world, girls_pg):
    return girls_pg["property"]["id"]


def test_entries_balances_and_a_cash_count(client, db, world, place):
    h = world["owner"]["h"]
    assert client.post("/v1/book/openings", headers=h, json={
        "property_id": place, "account": "cash", "amount_paise": 500000,
        "as_of": str(today() - timedelta(days=3))}).status_code == 201
    groceries = add(client, h, place, "out", 245000, "groceries", vendor="Ratnadeep", note="Rice and dal",
                    entry_date=str(today() - timedelta(days=1)))
    assert groceries["ref"].startswith("MB-") and groceries["category_key"] == "groceries"
    add(client, h, place, "in", 30000, "laundry")
    add(client, h, place, "out", 99900, "internet", method="upi")
    # Before the opening's date: on record, but not in the cash balance.
    add(client, h, place, "out", 10000, "gas", entry_date=str(today() - timedelta(days=5)))

    s = summary(client, h, place)
    assert s["cash"] == {"balance_paise": 500000 - 245000 + 30000, "opening_paise": 500000,
                         "opening_as_of": str(today() - timedelta(days=3))}
    assert s["bank"]["balance_paise"] == -99900
    assert s["today_totals"]["in_paise"] == 30000 and s["today_totals"]["out_paise"] == 99900
    # The running balance per account (one property).
    lines = rows(client, h, place)
    assert [r["ref"] for r in lines][0:1] and lines[-1]["category_key"] == "gas"
    # Before the opening's day: the book for that day has no opening yet, so the row shows that day's book (₹0 − ₹100),
    # the same figure Cash & bank gives for that day (one source of truth, migration 055).
    assert lines[-1]["balance_after_paise"] == -10000
    cash = [r for r in lines[:-1] if r["account"] == "cash" and r["balance_after_paise"] is not None]
    assert cash[0]["balance_after_paise"] == 285000 and cash[-1]["balance_after_paise"] == 255000

    count = client.post("/v1/book/cash-counts", headers=world["warden"]["h"],
                        json={"property_id": place, "counted_paise": 280000, "note": "Counted at 9 PM"})
    assert count.status_code == 201, count.text
    assert count.json()["expected_paise"] == 285000 and count.json()["difference_paise"] == -5000
    assert summary(client, h, place)["last_count"]["counted_paise"] == 280000
    assert audits(db, "book.entry_add") == 4 and audits(db, "book.cash_count") == 1
    # A future date is refused.
    r = client.post("/v1/book/entries", headers=h, json={
        "property_id": place, "direction": "out", "amount_paise": 100, "method": "cash",
        "category_id": cat(client, h, "gas"), "entry_date": str(today() + timedelta(days=1))})
    assert r.json()["code"] == "book_date_in_future"


def test_entries_are_append_only_and_reversed_once_with_a_reason(client, db, world, place):
    h = world["owner"]["h"]
    e = add(client, h, place, "out", 120000, "repairs", vendor="Plumber")
    for sql in ("UPDATE book_entries SET amount_paise = 1", "DELETE FROM book_entries"):
        with pytest.raises(psycopg.errors.RestrictViolation):
            db.execute(sql)
    url = f"/v1/book/entries/{e['id']}/reverse"
    assert client.post(url, headers=world["warden"]["h"], json={"reason": "Typed twice"}).status_code == 403
    assert client.post(url, headers=h, json={"reason": "no"}).status_code == 422
    r = client.post(url, headers=h, json={"reason": "Typed twice by mistake"})
    assert r.status_code == 201, r.text
    assert r.json()["reversed"]["reason"] == "Typed twice by mistake" and r.json()["reversed"]["ref"].startswith("MB-")
    assert client.post(url, headers=h, json={"reason": "Again please"}).json()["code"] == "book_entry_reversed"
    reversal = db.execute("SELECT id FROM book_entries WHERE kind = 'reversal'").fetchone()[0]
    assert client.post(f"/v1/book/entries/{reversal}/reverse", headers=h,
                       json={"reason": "Undo the undo"}).json()["code"] == "reversal_of_reversal"
    assert rows(client, h, place) == [] and summary(client, h, place)["cash"]["balance_paise"] == 0
    assert audits(db, "book.entry_reverse") == 1
    # The database copies what a reversal undoes: it can't move a different amount.
    other = add(client, h, place, "out", 5000, "gas")
    db.execute("""INSERT INTO book_entries (operator_id, property_id, kind, direction, amount_paise, method,
                      category_id, entry_date, reverses_id, reason)
                  SELECT operator_id, property_id, 'reversal', 'in', 999999, 'bank', category_id, entry_date, id,
                         'Direct insert' FROM book_entries WHERE id = %s""", (other["id"],))
    assert db.execute("SELECT amount_paise, direction FROM book_entries WHERE reverses_id = %s",
                      (other["id"],)).fetchone() == (5000, "out")


def test_rent_and_deposits_come_from_the_ledger_without_copies(client, db, world, place, girls_pg):
    h = world["owner"]["h"]
    stay = client.post("/v1/stays/move-in", headers=h, json={
        "bed_id": girls_pg["r101"]["beds"][0]["id"], "resident": resident(),
        "move_in_date": str(today() - timedelta(days=10))})
    assert stay.status_code == 201, stay.text
    sid = stay.json()["id"]
    pay = client.post("/v1/ledger/payments", headers=h, json={"stay_id": sid, "amount_paise": 900000,
                                                              "method": "upi"})
    assert pay.status_code == 201, pay.text
    for kind, amount, method in (("deposit_received", 900000, "cash"), ("deposit_deduction", 50000, None),
                                 ("deposit_refund", 200000, "cash")):
        db.execute("""INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, method, reason)
                      VALUES (%s, %s, %s, %s, 'Broken chair, see photo')""", (sid, kind, amount, method))
    assert db.execute("SELECT count(*) FROM book_entries").fetchone()[0] == 0  # nothing copied
    got = {r["source"]: r for r in rows(client, h, place)}
    assert got["rent"]["document_number"].startswith("RCT/") and got["rent"]["ref"] == got["rent"]["document_number"]
    assert got["rent"]["account"] == "bank" and got["rent"]["in_profit"]
    assert not got["deposit_received"]["in_profit"] and got["deposit_received"]["moves_balance"]
    assert got["deposit_deduction"]["in_profit"] and not got["deposit_deduction"]["moves_balance"]
    assert got["deposit_refund"]["direction"] == "out" and not got["deposit_refund"]["in_profit"]
    s = summary(client, h, place)
    assert s["month_totals"]["in_paise"] == 900000 + 50000 and s["month_totals"]["out_paise"] == 0
    assert s["month_totals"]["deposits_received_paise"] == 900000
    assert s["deposits_held_paise"] == 900000 - 50000 - 200000
    assert s["cash"]["balance_paise"] == 900000 - 200000 and s["bank"]["balance_paise"] == 900000
    # Corrected where it was recorded: reversing the rent payment in the ledger takes it out of the book.
    assert client.post(f"/v1/ledger/{pay.json()['id']}/reverse", headers=h,
                       json={"reason": "Wrong resident"}).status_code == 201
    assert "rent" not in {r["source"] for r in rows(client, h, place)}


def test_a_gateway_booking_amount_shows_once_before_and_after_move_in(client, db, world, pg):  # noqa: F811
    b = accepted_booking(client, world, pg)
    co = client.post(f"/v1/bookings/{b['id']}/pay", headers=pg["tenant"]["h"]).json()
    complete(client, co["reference"])
    h = world["owner"]["h"]
    before = [r for r in rows(client, h, pg["id"]) if r["source"] == "booking_amount"]
    assert len(before) == 1 and before[0]["ref"].startswith("PY-") and before[0]["amount_paise"] == co["amount_paise"]
    r = client.post("/v1/stays/move-in", headers=h, json={"bed_id": b["bed_id"], "booking_id": b["id"],
                                                          "resident": resident(phone=pg["tenant"]["phone"])})
    assert r.status_code == 201, r.text
    after = [r for r in rows(client, h, pg["id"]) if r["source"] == "booking_amount"]
    assert len(after) == 1 and after[0]["document_number"].startswith("RCT/")
    assert after[0]["entry_date"] == before[0]["entry_date"] and after[0]["payment_ref"] == before[0]["ref"]


def test_another_operator_gets_404_and_staff_get_403(client, db, world, place):
    h, other = world["owner"]["h"], world["other_owner"]["h"]
    e = add(client, h, place, "out", 10000, "gas")
    for method, url, body in (
            ("get", f"/v1/book/rows?property_id={place}", None),
            ("get", f"/v1/book/summary?property_id={place}", None),
            ("get", f"/v1/book/entries/{e['id']}", None),
            ("post", f"/v1/book/entries/{e['id']}/reverse", {"reason": "Not mine at all"}),
            ("post", "/v1/book/cash-counts", {"property_id": place, "counted_paise": 0}),
            ("post", "/v1/book/entries", {"property_id": place, "direction": "out", "amount_paise": 100,
                                          "method": "cash", "category_id": cat(client, h, "gas")}),
            ("get", f"/v1/book/export.csv?property_id={place}", None)):
        r = client.request(method.upper(), url, headers=other, json=body)
        assert r.status_code == 404, (url, r.text)
    assert client.get("/v1/book/rows", headers=world["staff"]["h"]).status_code == 403
    assert client.get("/v1/book/report", headers=world["warden"]["h"]).status_code == 403  # reports: owners
    assert rows(client, other) == []  # all properties of their own operator: none of ours


def test_categories_own_hidden_and_checked(client, db, world, place):
    h = world["owner"]["h"]
    r = client.post("/v1/book/categories", headers=h, json={"direction": "out", "name": "  Pest   control "})
    assert r.status_code == 201 and r.json()["name"] == "Pest control" and r.json()["own"]
    assert client.post("/v1/book/categories", headers=h,
                       json={"direction": "out", "name": "pest control"}).json()["code"] == "book_category_exists"
    assert client.post("/v1/book/categories", headers=world["warden"]["h"],
                       json={"direction": "in", "name": "Fines"}).status_code == 403
    own = r.json()["id"]
    add(client, h, place, "out", 70000, "gas")
    used = client.post("/v1/book/entries", headers=h, json={
        "property_id": place, "direction": "out", "amount_paise": 70000, "method": "cash", "category_id": own})
    assert used.status_code == 201
    wrong = client.post("/v1/book/entries", headers=h, json={
        "property_id": place, "direction": "in", "amount_paise": 100, "method": "cash", "category_id": own})
    assert wrong.json()["code"] == "book_category_mismatch"
    hide = client.put(f"/v1/book/categories/{own}", headers=h, json={"hidden": True})
    assert hide.status_code == 200 and hide.json()["hidden"]
    with pytest.raises(psycopg.errors.ForeignKeyViolation):
        db.execute("DELETE FROM book_categories WHERE id = %s", (own,))
    builtin = cat(client, h, "gas")
    assert client.put(f"/v1/book/categories/{builtin}", headers=h, json={"hidden": True}).status_code == 404
    # Another owner can't use or see our category.
    theirs = client.get("/v1/book/categories", headers=world["other_owner"]["h"]).json()
    assert own not in {c["id"] for c in theirs} and len(theirs) == 16


def test_recurring_bills_are_posted_once_then_paid_or_skipped(client, db, world, place):
    h = world["owner"]["h"]
    db.execute("UPDATE users SET email = 'owner@example.com', email_verified_at = now() WHERE id = %s",
               (world["owner"]["id"],))
    r = client.post("/v1/book/recurring", headers=h, json={
        "property_id": place, "category_id": cat(client, h, "internet"), "amount_paise": 99900, "method": "upi",
        "vendor": "ACT Fibernet", "frequency": "monthly", "day_of_month": today().day,
        "starts_on": str(today() - timedelta(days=60))})
    assert r.status_code == 201, r.text
    assert r.json()["next_due"] == str(today())
    weekly = client.post("/v1/book/recurring", headers=h, json={
        "property_id": place, "category_id": cat(client, h, "cleaning"), "amount_paise": 40000, "method": "cash",
        "frequency": "weekly", "weekday": today().isoweekday(), "starts_on": str(today())})
    assert weekly.status_code == 201
    assert client.post("/v1/book/recurring", headers=h, json={
        "property_id": place, "category_id": cat(client, h, "laundry"), "amount_paise": 100, "method": "cash",
        "frequency": "weekly", "weekday": 1}).json()["code"] == "book_category_mismatch"

    assert worker(book.run_daily, today())["bills"] == 2
    assert worker(book.run_daily, today()) == {}  # once
    pushes = db.execute("SELECT channel::text FROM notifications_outbox WHERE event_key = 'book.due_today'"
                        " ORDER BY channel").fetchall()
    assert [p[0] for p in pushes] == ["email_ses", "email_ses"]  # push only to registered phones (none here)
    bills = client.get("/v1/book/bills", headers=h, params={"property_id": place}).json()
    assert len(bills) == 2 and summary(client, h, place)["bills_open"] == 2
    internet = next(d for d in bills if d["amount_paise"] == 99900)
    cleaning = next(d for d in bills if d["amount_paise"] == 40000)
    paid = client.post(f"/v1/book/bills/{internet['id']}/pay", headers=world["warden"]["h"], json={})
    assert paid.status_code == 201, paid.text
    assert paid.json()["bill_id"] == internet["id"] and paid.json()["method"] == "upi"
    assert paid.json()["vendor"] == "ACT Fibernet"
    assert client.post(f"/v1/book/bills/{internet['id']}/pay", headers=h, json={}).json()["code"] == "book_bill_closed"
    assert client.post(f"/v1/book/bills/{cleaning['id']}/skip", headers=h, json={"reason": "no"}).status_code == 422
    sk = client.post(f"/v1/book/bills/{cleaning['id']}/skip", headers=h, json={"reason": "Cleaner on leave"})
    assert sk.status_code == 200 and sk.json()["status"] == "skipped"
    assert summary(client, h, place)["bank"]["balance_paise"] == -99900  # only the paid one moved money
    # Pause: no more bills.
    assert client.put(f"/v1/book/recurring/{weekly.json()['id']}", headers=h, json={
        "amount_paise": 40000, "method": "cash", "active": False}).json()["next_due"] is None
    assert audits(db, "book.bill_paid") == 1 and audits(db, "book.bill_skipped") == 1


def test_monthly_summary_on_the_first_once(client, db, world, place):
    h = world["owner"]["h"]
    db.execute("UPDATE users SET email = 'owner@example.com', email_verified_at = now() WHERE id = %s",
               (world["owner"]["id"],))
    add(client, h, place, "out", 245000, "groceries")
    first = (today().replace(day=1) + timedelta(days=32)).replace(day=1)
    assert worker(book.monthly_summaries, first - timedelta(days=1)) == 0  # only on the 1st
    assert worker(book.monthly_summaries, first) == 1
    assert worker(book.monthly_summaries, first) == 0  # once
    v = db.execute("SELECT variables, language FROM notifications_outbox "
                   "WHERE event_key = 'book.monthly_summary'").fetchone()
    assert v[0]["expenses"] == "₹2,450"
    # A loss in Income & expenses' words, never "-₹" (Srini, 2026-12-08), in English and Telugu.
    assert v[0]["result"] == "Spent more than received (deposits not counted): ₹2,450"
    for lang in ("en", "te"):
        t = db.execute("SELECT subject, body FROM notification_templates WHERE event_key = 'book.monthly_summary' "
                       "AND channel = 'email_ses' AND language = %s AND active", (lang,)).fetchone()
        variables = {**v[0], "result": book.result_text(-245000, lang)}
        text = render(t[0] or "", variables) + render(t[1], variables)
        assert "-₹" not in text and "₹2,450" in text and "{" not in text
    assert "వచ్చిన దానికంటే ఖర్చు ఎక్కువ" in book.result_text(-245000, "te")
    assert book.result_text(120000, "en") == "Profit (deposits not counted): ₹1,200"


def test_reports_and_downloads_are_audited(client, db, world, place):
    h = world["owner"]["h"]
    add(client, h, place, "out", 245000, "groceries", vendor="Ratnadeep")
    add(client, h, place, "in", 30000, "laundry")
    rep = client.get("/v1/book/report", headers=h)
    assert rep.status_code == 200, rep.text
    assert rep.json()["totals"]["profit_paise"] == 30000 - 245000
    assert {c["category_key"] for c in rep.json()["categories"]} == {"groceries", "laundry"}
    assert rep.json()["properties"][0]["out_paise"] == 245000
    csv = client.get("/v1/book/export.csv", headers=h, params={"property_id": place})
    assert csv.status_code == 200 and "Groceries / mess" in csv.text and "2450.00" in csv.text
    te = client.get("/v1/book/export.csv", headers=h, params={"language": "te"})
    assert "కిరాణా / మెస్" in te.text
    pdf = client.get("/v1/book/export.pdf", headers=h, params={"property_id": place})
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")
    assert audits(db, "export.money_book") == 3
    assert client.get("/v1/book/report", headers=h, params={"start": str(today()), "end": str(today() - timedelta(
        days=1))}).status_code == 422


def test_the_pdf_says_a_loss_in_words_without_a_minus(client, db, world, place):
    """Srini, owner walk fixes 2026-12-07: the PDF's summary line says "Spent more than received" (with "so far"
    while the range is still running) and the amount without "-"; the CSV keeps the signed number."""
    from tests.test_authority import pdf_text

    h = world["owner"]["h"]
    add(client, h, place, "out", 245000, "groceries")
    add(client, h, place, "in", 30000, "laundry")
    now = pdf_text(client.get("/v1/book/export.pdf", headers=h, params={"property_id": place}).content)
    assert "Spentmorethanreceivedsofar" in now and "₹2,150" in now and "-₹" not in now
    te = pdf_text(client.get("/v1/book/export.pdf", headers=h,
                             params={"property_id": place, "language": "te"}).content)
    assert "-₹" not in te and "₹2,150" in te
    # A closed range in the past: no "so far".
    past = today().replace(day=1) - timedelta(days=10)
    add(client, h, place, "out", 50000, "groceries", entry_date=str(past))
    closed = pdf_text(client.get("/v1/book/export.pdf", headers=h, params={
        "property_id": place, "start": str(past), "end": str(past)}).content)
    assert "Spentmorethanreceived(" in closed and "sofar" not in closed and "-₹" not in closed
    # A profit keeps "Profit".
    add(client, h, place, "in", 500000, "laundry")
    gain = pdf_text(client.get("/v1/book/export.pdf", headers=h, params={"property_id": place}).content)
    assert "Profit(depositsnotcounted)" in gain and "Spentmore" not in gain


def test_receipt_photo_is_private_attached_once(client, db, world, place, girls_pg):
    h = world["owner"]["h"]
    up = completed_upload(db, world["owner"]["id"], place, purpose="receipt_photo", content_type="image/jpeg")
    e = add(client, h, place, "out", 50000, "repairs", receipt_upload_id=up)
    assert e["receipt_upload_id"] == up
    again = client.post("/v1/book/entries", headers=h, json={
        "property_id": place, "direction": "out", "amount_paise": 100, "method": "cash",
        "category_id": cat(client, h, "gas"), "receipt_upload_id": up})
    assert again.status_code == 409
    doc = completed_upload(db, world["owner"]["id"], place)
    wrong = client.post("/v1/book/entries", headers=h, json={
        "property_id": place, "direction": "out", "amount_paise": 100, "method": "cash",
        "category_id": cat(client, h, "gas"), "receipt_upload_id": doc})
    assert wrong.json()["code"] == "upload_purpose_mismatch"
    # Staff cannot upload receipts; the warden can (book.write).
    assert client.post("/v1/uploads", headers=world["staff"]["h"], json={
        "purpose": "receipt_photo", "content_type": "image/jpeg", "size_bytes": 1000,
        "property_id": place}).status_code == 403


def test_the_offline_queue_records_an_entry_once(client, db, world, place):
    h = world["owner"]["h"] | {"Idempotency-Key": "6f1b2c3d-1111-4222-8333-944455566677"}
    body = {"property_id": place, "direction": "out", "amount_paise": 12000, "method": "cash",
            "category_id": cat(client, world["owner"]["h"], "gas")}
    a = client.post("/v1/book/entries", headers=h, json=body)
    b = client.post("/v1/book/entries", headers=h, json=body)
    assert a.status_code == 201 and a.json()["ref"] == b.json()["ref"]
    # The phone uploads the receipt again on a retry: a new upload id is still the same request.
    again = client.post("/v1/book/entries", headers=h,
                        json=body | {"receipt_upload_id": "6f1b2c3d-2222-4222-8333-944455566677"})
    assert again.status_code == 201 and again.json()["ref"] == a.json()["ref"]
    # Another amount with the same key is refused.
    other = client.post("/v1/book/entries", headers=h, json=body | {"amount_paise": 13000})
    assert other.status_code == 422 and other.json()["code"] == "idempotency_key_reused"
    assert db.execute("SELECT count(*) FROM book_entries").fetchone()[0] == 1


def test_a_warden_of_one_operator_with_two_operators_needs_the_header(client, db, world, place):
    other_op = db.execute("SELECT operator_id FROM role_grants WHERE user_id = %s",
                          (world["other_owner"]["id"],)).fetchone()[0]
    both = make_user(db, "+919000200077", "Two Hats", [("warden", world["operator_id"]), ("warden", other_op)])
    assert client.get("/v1/book/rows", headers=both["h"]).json()["code"] == "validation_failed"
    ok = client.get("/v1/book/rows", headers=both["h"] | {"X-Operator-Id": str(world["operator_id"])})
    assert ok.status_code == 200
    assert date.fromisoformat(summary(client, world["owner"]["h"], place)["today"]) == today()
