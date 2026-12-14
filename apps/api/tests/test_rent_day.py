"""Rent falls due on each resident's rent day (docs/adr/0035, migration 078)."""
from datetime import date
from uuid import UUID

import psycopg
import pytest
from psycopg.rows import dict_row

from app import clock, rent
from app.config import settings
from tests.conftest import TEST_DSN, resident
from tests.test_upi_ids import outbox


@pytest.fixture(autouse=True)
def automatic_since_january(db, world):
    """Automatic rent began long before these test dates (it begins on the day migration 078 ran, or creation)."""
    db.execute("UPDATE operators SET rent_auto_from = '2026-01-01'")


def run(on=None, operator_id=None):
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        out = rent.raise_due(c, on, operator_id)
        c.commit()
    return out["raised"]


def move_in(client, world, girls_pg, on="2026-11-16", bed=0, **who):
    r = client.post("/v1/stays/move-in", headers=world["owner"]["h"], json={
        "bed_id": girls_pg["r101"]["beds"][bed]["id"], "resident": resident(**who), "move_in_date": on,
        "deposit_paise": 900000})
    assert r.status_code == 201, r.text
    return r.json()


def charges(db, stay_id):
    return [(p.isoformat(), a) for p, a in db.execute(
        "SELECT period, amount_paise FROM ledger_entries WHERE stay_id = %s AND entry_type = 'rent_due' ORDER BY id",
        (stay_id,)).fetchall()]


def test_rent_dates_periods_and_proration():
    assert rent.rent_date(2027, 2, 31) == date(2027, 2, 28)  # a short month: its last day
    assert rent.period_containing(date(2026, 12, 14), 20) == (date(2026, 11, 20), date(2026, 12, 20))
    assert rent.period_containing(date(2026, 12, 20), 20) == (date(2026, 12, 20), date(2027, 1, 20))
    assert rent.period_containing(date(2027, 3, 1), 31) == (date(2027, 2, 28), date(2027, 3, 31))
    assert rent.charge_for(900000, date(2026, 12, 20), date(2026, 12, 20), date(2027, 1, 20)) == 900000
    # 16 Nov to 4 Dec of the period 5 Nov – 4 Dec: 19 of 30 days, to the rupee
    assert rent.charge_for(900000, date(2026, 11, 16), date(2026, 11, 5), date(2026, 12, 5)) == 570000
    assert rent.next_rent_date(16, date(2026, 12, 13)) == date(2026, 12, 16)
    assert rent.next_rent_date(16, date(2026, 12, 16)) == date(2026, 12, 16)


def test_move_in_day_by_default_full_rent_on_each_rent_day_once(client, db, world, girls_pg):
    stay = move_in(client, world, girls_pg)
    assert db.execute("SELECT rent_day FROM stays WHERE id = %s", (stay["id"],)).fetchone()[0] == 16
    assert run(date(2026, 11, 15)) == 0  # before move-in
    assert run(date(2026, 11, 16)) == 1
    assert run(date(2026, 11, 16)) + run(date(2026, 11, 30)) + run(date(2026, 12, 15)) == 0  # idempotent
    assert run(date(2026, 12, 16)) == 1
    assert charges(db, stay["id"]) == [("2026-11-01", 900000), ("2026-12-01", 900000)]
    sent = outbox(db, "rent.due")
    assert len(sent) == 2  # one message per charge (SMS, else WhatsApp), never twice
    assert all('"amount": "₹9,000"' in v and '"date": "Wed, 16 Dec"' in v for _, v, _ in sent[1:])


def test_a_fixed_date_prorates_the_first_period(client, db, world, girls_pg):
    h = world["owner"]["h"]
    r = client.put("/v1/payment-settings/rent-day", headers=h, json={"mode": "fixed", "fixed_day": 5})
    assert r.status_code == 200 and r.json()["rent_day"] == {"mode": "fixed", "fixed_day": 5}
    stay = move_in(client, world, girls_pg)
    assert run(date(2026, 11, 16)) == 1  # moved in after the 5th: 16 Nov – 4 Dec now
    assert run(date(2026, 12, 4)) == 0
    assert run(date(2026, 12, 5)) == 1
    assert charges(db, stay["id"]) == [("2026-11-01", 570000), ("2026-12-01", 900000)]


def test_changing_the_setting_never_moves_an_existing_residents_rent_day(client, db, world, girls_pg):
    stay = move_in(client, world, girls_pg)
    h = world["owner"]["h"]
    assert client.put("/v1/payment-settings/rent-day", headers=h, json={"mode": "fixed"}).json()["code"] == \
        "rent_fixed_day_required"
    assert client.put("/v1/payment-settings/rent-day", headers=h,
                      json={"mode": "fixed", "fixed_day": 29}).status_code == 422
    client.put("/v1/payment-settings/rent-day", headers=h, json={"mode": "fixed", "fixed_day": 1})
    later = move_in(client, world, girls_pg, on="2026-11-20", bed=1, phone="+919000400002", full_name="Anu K")
    days = dict(db.execute("SELECT id::text, rent_day FROM stays").fetchall())
    assert (days[stay["id"]], days[later["id"]]) == (16, 1)
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("UPDATE stays SET rent_day = 1 WHERE id = %s", (stay["id"],))
    detail = db.execute("SELECT detail::text FROM audit_log WHERE action = 'payment_settings.rent_day' "
                        "ORDER BY id DESC LIMIT 1").fetchone()[0]
    assert '"was_mode": "move_in_day"' in detail


def test_only_the_owner_sets_it_and_only_for_their_operator(client, db, world, girls_pg):
    body = {"mode": "fixed", "fixed_day": 10}
    assert client.put("/v1/payment-settings/rent-day", headers=world["warden"]["h"], json=body).status_code == 403
    assert client.put("/v1/payment-settings/rent-day", headers=world["other_owner"]["h"], json=body).status_code == 200
    mine = client.get("/v1/payment-settings", headers=world["owner"]["h"]).json()["rent_day"]
    assert mine == {"mode": "move_in_day", "fixed_day": None}


def test_the_button_raises_this_months_rent_early_and_the_job_then_skips_it(client, db, world, girls_pg):
    stay = move_in(client, world, girls_pg)
    h = world["owner"]["h"]
    out = client.post("/v1/billing/run", headers=h, json={"period": "2026-12"}).json()
    assert (out["open_stays"], out["charges_created"]) == (1, 1)  # Dec's period (from 16 Dec) raised early
    assert client.post("/v1/billing/run", headers=h, json={"period": "2026-12"}).json()["charges_created"] == 0
    assert run(date(2026, 12, 16)) == 0
    assert charges(db, stay["id"]) == [("2026-12-01", 900000)]
    assert client.post("/v1/billing/run", headers=world["other_owner"]["h"],
                       json={"period": "2026-12"}).json()["charges_created"] == 0  # another operator's stay


def test_the_job_follows_the_test_clock(client, db, world, girls_pg, monkeypatch):
    monkeypatch.setattr(settings, "test_clock", True)
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        today = rent.today(c)
    stay = move_in(client, world, girls_pg, on=str(today))
    assert run() == 1  # rent day = today (move-in day)
    with psycopg.connect(TEST_DSN) as c:
        clock.advance(c, 20 * 86400)
        c.commit()
        try:
            assert run() == 0  # still in the first period
            clock.advance(c, 15 * 86400)
            c.commit()
            assert run() == 1  # 35 days on: the next rent day has passed
        finally:
            clock.reset(c)
            c.commit()
    assert len(charges(db, stay["id"])) == 2


def test_moved_out_residents_are_not_charged(client, db, world, girls_pg):
    stay = move_in(client, world, girls_pg)
    assert client.post(f"/v1/stays/{stay['id']}/move-out", headers=world["owner"]["h"],
                       json={"move_out_date": "2026-11-30"}).status_code in (200, 201)
    assert run(date(2026, 12, 16)) == 0


def credits(db, stay_id):
    return [(p.isoformat(), a, r) for p, a, r in db.execute(
        "SELECT period, amount_paise, reason FROM ledger_entries WHERE stay_id = %s AND entry_type = 'adjustment' "
        "ORDER BY id", (stay_id,)).fetchall()]


def move_out(client, world, stay, on):
    r = client.post(f"/v1/stays/{stay['id']}/move-out", headers=world["owner"]["h"], json={"move_out_date": on})
    assert r.status_code in (200, 201), r.text


def test_on_notice_is_charged_across_a_rent_day_and_the_last_period_is_prorated(client, db, world, girls_pg):
    stay = move_in(client, world, girls_pg, on="2026-10-16")  # rent day 16
    db.execute("UPDATE stays SET notice_given_on = '2026-11-01', expected_move_out_date = '2026-12-10' WHERE id = %s",
               (stay["id"],))
    assert run(date(2026, 10, 16)) + run(date(2026, 11, 16)) == 2  # on notice, still living there: charged
    assert charges(db, stay["id"]) == [("2026-10-01", 900000), ("2026-11-01", 900000)]
    preview = client.get(f"/v1/stays/{stay['id']}/move-out-preview", headers=world["owner"]["h"],
                         params={"move_out_date": "2026-12-10"}).json()
    assert preview == {"move_out_date": "2026-12-10", "final_rent_paise": 0, "rent_credit_paise": 150000,
                       "pending_rent_paise": 1800000 - 150000}
    move_out(client, world, stay, "2026-12-10")
    # 16 Nov – 15 Dec is 30 days; stayed 16 Nov – 10 Dec, 25 days: ₹7,500 owed, ₹1,500 back. October untouched.
    assert credits(db, stay["id"]) == [("2026-11-01", 150000, "Moved out 10 Dec 2026: rent for 25 of 30 days")]
    assert run(date(2026, 12, 16)) == 0  # moved out: no more rent
    assert db.execute("SELECT rent_outstanding_paise FROM stay_balances WHERE stay_id = %s",
                      (stay["id"],)).fetchone()[0] == preview["pending_rent_paise"]


@pytest.mark.parametrize("waived, credit", [
    (0, 150000),        # no waiver: 25 of 30 days of ₹9,000 owed, ₹1,500 back
    (300000, 100000),   # ₹3,000 waived: 25 of 30 days of the ₹6,000 asked for owed (₹5,000), ₹1,000 back
    (900000, 0),        # waived in full: nothing was asked for, nothing comes back
])
def test_the_move_out_credit_nets_out_waivers_of_that_period(client, db, world, girls_pg, waived, credit):
    stay = move_in(client, world, girls_pg, on="2026-10-16")  # rent day 16
    assert run(date(2026, 10, 16)) + run(date(2026, 11, 16)) == 2
    if waived:
        db.execute("""INSERT INTO ledger_entries (stay_id, entry_type, adjustment_kind, amount_paise, period, reason)
                      VALUES (%s, 'adjustment', 'waiver', %s, '2026-11-01', 'Festival discount')""",
                   (stay["id"], waived))
    preview = client.get(f"/v1/stays/{stay['id']}/move-out-preview", headers=world["owner"]["h"],
                         params={"move_out_date": "2026-12-10"}).json()
    assert preview["rent_credit_paise"] == credit
    move_out(client, world, stay, "2026-12-10")
    got = [(p, a) for p, a, _ in credits(db, stay["id"]) if _ != "Festival discount"]
    assert got == ([("2026-11-01", credit)] if credit else [])
    pending = 1800000 - waived - credit
    assert db.execute("SELECT rent_outstanding_paise FROM stay_balances WHERE stay_id = %s",
                      (stay["id"],)).fetchone()[0] == preview["pending_rent_paise"] == pending
    s = client.get(f"/v1/stays/{stay['id']}/resident", headers=world["owner"]["h"]).json()["settlement"]
    assert (s["rent_paid_paise"], s["rent_credited_paise"], s["pending_rent_paise"]) == (waived, credit, pending)
    assert s["rent_credits"] == ([{"amount_paise": credit, "period_start": "2026-11-16", "period_end": "2026-12-15",
                                   "days_stayed": 25, "days_charged": 30}] if credit else [])


def test_every_new_adjustment_names_its_kind_and_period_and_one_credit_per_period(client, db, world, girls_pg):
    stay = move_in(client, world, girls_pg, on="2026-10-16")
    for kind, period in (("NULL", "'2026-11-01'"), ("'waiver'", "NULL"), ("'waiver'", "'2026-11-02'")):
        with pytest.raises(psycopg.errors.CheckViolation), db.transaction():
            db.execute(f"INSERT INTO ledger_entries (stay_id, entry_type, adjustment_kind, amount_paise, period) "
                       f"VALUES (%s, 'adjustment', {kind}, 100, {period})", (stay["id"],))
    with pytest.raises(psycopg.errors.CheckViolation), db.transaction():
        db.execute("INSERT INTO ledger_entries (stay_id, entry_type, adjustment_kind, amount_paise) "
                   "VALUES (%s, 'payment', 'waiver', 100)", (stay["id"],))
    insert = ("INSERT INTO ledger_entries (stay_id, entry_type, adjustment_kind, amount_paise, period) "
              "VALUES (%s, 'adjustment', 'move_out_credit', 100, '2026-11-01')")
    db.execute(insert, (stay["id"],))
    with pytest.raises(psycopg.errors.UniqueViolation), db.transaction():
        db.execute(insert, (stay["id"],))


def test_moved_out_before_the_rent_day_is_not_charged_for_the_next_period(client, db, world, girls_pg):
    stay = move_in(client, world, girls_pg, on="2026-10-16")  # rent day 16
    assert run(date(2026, 10, 16)) == 1
    move_out(client, world, stay, "2026-11-15")  # the day before the next rent day: the whole period was stayed
    assert run(date(2026, 11, 16)) == 0
    assert charges(db, stay["id"]) == [("2026-10-01", 900000)] and credits(db, stay["id"]) == []


def test_moving_out_on_the_rent_day_pays_that_one_day(client, db, world, girls_pg):
    stay = move_in(client, world, girls_pg, on="2026-10-16")
    assert run(date(2026, 10, 16)) + run(date(2026, 11, 16)) == 2  # the job ran before the owner recorded it
    move_out(client, world, stay, "2026-11-16")
    # 16 Nov – 15 Dec charged that morning; one day of it is owed (₹300), the rest comes back.
    assert credits(db, stay["id"]) == [("2026-11-01", 870000, "Moved out 16 Nov 2026: rent for 1 of 30 days")]


def test_a_last_period_never_charged_is_charged_for_the_days_stayed_without_a_message(client, db, world, girls_pg):
    stay = move_in(client, world, girls_pg, on="2026-10-16")
    assert run(date(2026, 10, 16)) == 1  # the job never ran on 16 Nov
    sent = len(outbox(db, "rent.due"))
    move_out(client, world, stay, "2026-11-20")  # 16–20 Nov: 5 of 30 days, ₹1,500
    assert charges(db, stay["id"]) == [("2026-10-01", 900000), ("2026-11-01", 150000)]
    assert credits(db, stay["id"]) == [] and len(outbox(db, "rent.due")) == sent


def test_the_last_period_of_a_prorated_first_period_is_prorated_on_the_days_charged(client, db, world, girls_pg):
    client.put("/v1/payment-settings/rent-day", headers=world["owner"]["h"], json={"mode": "fixed", "fixed_day": 5})
    stay = move_in(client, world, girls_pg)  # 16 Nov: ₹5,700 for 16 Nov – 4 Dec (19 days)
    assert run(date(2026, 11, 16)) == 1
    move_out(client, world, stay, "2026-11-26")  # stayed 11 of the 19 days charged: ₹3,300 owed
    assert credits(db, stay["id"]) == [("2026-11-01", 240000, "Moved out 26 Nov 2026: rent for 11 of 19 days")]


def test_a_move_out_is_recorded_once_and_dated_between_move_in_and_today(client, db, world, girls_pg):
    stay = move_in(client, world, girls_pg, on="2026-10-16")
    h = world["owner"]["h"]
    for bad in ("2026-10-15", "2099-01-01"):
        assert client.post(f"/v1/stays/{stay['id']}/move-out", headers=h,
                           json={"move_out_date": bad}).json()["code"] == "validation_failed"
        assert client.get(f"/v1/stays/{stay['id']}/move-out-preview", headers=h,
                          params={"move_out_date": bad}).json()["code"] == "validation_failed"
    move_out(client, world, stay, "2026-11-20")
    again = client.post(f"/v1/stays/{stay['id']}/move-out", headers=h, json={"move_out_date": "2026-11-20"})
    assert again.status_code == 409 and again.json()["code"] == "stay_closed"
    assert charges(db, stay["id"]) == [("2026-11-01", 150000)] and credits(db, stay["id"]) == []  # once
    other = client.get(f"/v1/stays/{stay['id']}/move-out-preview", headers=world["other_owner"]["h"])
    assert other.status_code == 404


def test_the_job_never_charges_a_stay_closed_after_it_read_the_list(client, db, world, girls_pg):
    stay = move_in(client, world, girls_pg, on="2026-10-16")
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        listed = c.execute(rent._OPEN_STAYS, {"on": date(2026, 11, 16), "op": None}).fetchall()
        mine = next(s for s in listed if s["id"] == UUID(stay["id"]))
        move_out(client, world, stay, "2026-11-10")  # committed between the job's read and its insert
        assert rent._raise(c, mine, date(2026, 11, 16), date(2026, 12, 16), None) is False
    assert charges(db, stay["id"]) == [("2026-10-01", 754800)]  # only the move-out's own: 26 of 31 days


def test_the_first_run_never_back_charges_a_period_already_started(client, db, world, girls_pg):
    stay = move_in(client, world, girls_pg, on="2026-11-01")  # rent day 1
    db.execute("UPDATE operators SET rent_auto_from = '2026-12-13'")  # the deploy day
    assert run(date(2026, 12, 13)) == 0  # December began before automatic rent: not raised, nobody texted
    assert run(date(2027, 1, 1)) == 1
    assert charges(db, stay["id"]) == [("2027-01-01", 900000)] and outbox(db, "rent.due") != []
    # The owner's button still raises December on purpose.
    assert client.post("/v1/billing/run", headers=world["owner"]["h"],
                       json={"period": "2026-12"}).json()["charges_created"] == 1


def test_rent_overdue_counts_from_the_rent_day_not_the_first_of_the_month(client, db, world, girls_pg):
    from datetime import datetime

    from app import tasks
    from app.book import IST

    client.put("/v1/payment-settings/rent-day", headers=world["owner"]["h"], json={"mode": "fixed", "fixed_day": 20})
    move_in(client, world, girls_pg, on="2026-10-20")
    assert run(date(2026, 11, 20)) == 1  # November's period (period 1 Nov), due 20 Nov

    def overdue(day):
        with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
            tasks.sync_system_tasks(c, datetime(2026, 11, day, 10, tzinfo=IST))
            c.commit()
        return db.execute("SELECT count(*) FROM tasks WHERE system_key LIKE 'rent_overdue:%%' "
                          "AND status = 'open'").fetchone()[0]

    assert overdue(20) == 0  # due today, not overdue
    assert overdue(25) == 1  # 5 days' grace passed
