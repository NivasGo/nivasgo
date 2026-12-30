"""India's date, not the server's (SaaradhiGo lessons, item 5). The database and servers run in UTC, which is
5 h 30 m behind: 00:10 IST on 1 January is still 31 December in UTC. These tests put payments at 23:50 and 00:10 IST
across a month end, a rent due date at month end, and check that statements, reports, the dashboard, reminders and
"Updated today" use India's calendar day.
"""
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import psycopg
import pytest
from psycopg.rows import dict_row

from app import db as app_db
from app.config import DB_TIMEZONE, settings
from app.routers import owner as owner_router
from app.routers.ledger import prorated_rent
from jobs import vacancy_ping
from tests.conftest import TEST_DSN, resident
from tests.test_owner import pg  # noqa: F401  (fixture: a listed property with rooms 101 and 102)

IST = ZoneInfo("Asia/Kolkata")
LATE = datetime(2026, 12, 31, 23, 50, tzinfo=IST)  # 18:20 UTC on 31 Dec
EARLY = datetime(2027, 1, 1, 0, 10, tzinfo=IST)  # 18:40 UTC on 31 Dec: already January in India


def at(monkeypatch, when: datetime) -> None:
    """Freeze the owner console's clock (now_ist) at `when`."""
    monkeypatch.setattr(owner_router, "now_ist", lambda: when)


def test_every_database_session_uses_india_time(db):
    app_db.close_pool()
    with app_db.open_pool().connection() as conn:  # the API's pool
        assert conn.execute("SELECT current_setting('TimeZone') AS tz").fetchone()["tz"] == DB_TIMEZONE
    with psycopg.connect(settings.database_url) as conn:  # the worker, jobs and scripts
        tz, today = conn.execute("SELECT current_setting('TimeZone'), current_date").fetchone()
    assert tz == DB_TIMEZONE
    assert today == datetime.now(IST).date()  # SQL's "today" is India's today


def test_production_refuses_a_database_session_in_utc(monkeypatch):
    from app import config
    monkeypatch.setenv("PGTZ", "UTC")
    problems = config.check_database_role("api", TEST_DSN)
    assert any("TimeZone Asia/Kolkata" in p for p in problems), problems


def _stay(client, world, pg, move_in="2026-11-01"):  # noqa: F811
    return client.post("/v1/stays/move-in", headers=world["owner"]["h"], json={
        "bed_id": pg["r102"]["beds"][0]["id"], "resident": resident(), "move_in_date": move_in}).json()


def _payment(db, stay_id, paise: int, when: datetime) -> None:
    db.execute("""INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, method, created_at)
                  VALUES (%s, 'payment', %s, 'upi', %s)""", (stay_id, paise, when))


def test_payments_at_2350_and_0010_ist_fall_in_india_months(client, db, world, pg, monkeypatch):  # noqa: F811
    h = world["owner"]["h"]
    stay = _stay(client, world, pg)
    _payment(db, stay["id"], 300000, LATE)
    _payment(db, stay["id"], 450000, EARLY)
    at(monkeypatch, datetime(2027, 1, 1, 0, 20, tzinfo=IST))

    months = client.get(f"/v1/properties/{pg['id']}/reports", headers=h, params={"months": 2}).json()["months"]
    collected = {m["month"][:7]: m["rent_collected_paise"] for m in months}
    assert collected == {"2026-12": 300000, "2027-01": 450000}

    # The resident's statement shows each payment on its India date and time.
    entries = client.get(f"/v1/stays/{stay['id']}/statement", headers=h).json()["entries"]
    paid = sorted(e["created_at"] for e in entries if e["entry_type"] == "payment")
    assert [datetime.fromisoformat(p).astimezone(IST).date() for p in paid] == [date(2026, 12, 31), date(2027, 1, 1)]
    assert [p[:10] for p in paid] == ["2026-12-31", "2027-01-01"]  # the API's own text is India's date too


def test_rent_due_at_month_end(client, db, world, pg, monkeypatch):  # noqa: F811
    """Moving in on the last day of a month is billed for that one day; the next month is due in full from 00:00 IST
    on the 1st, and the dashboard's "this month" changes at India's midnight, not UTC's."""
    assert prorated_rent(750000, date(2027, 1, 31), date(2027, 1, 1)) == 24200  # 1 of 31 days, to the rupee
    assert prorated_rent(750000, date(2028, 2, 29), date(2028, 2, 1)) == 25900  # leap year: 1 of 29 days
    h = world["owner"]["h"]
    client.put("/v1/payment-settings/rent-day", headers=h, json={"mode": "fixed", "fixed_day": 1})  # calendar months
    assert _stay(client, world, pg, move_in="2026-10-31")["id"]  # a past month end (move-ins can't be in the future)
    client.post("/v1/billing/run", headers=h, json={"period": "2026-10"})
    client.post("/v1/billing/run", headers=h, json={"period": "2026-11"})

    at(monkeypatch, datetime(2026, 10, 31, 23, 50, tzinfo=IST))
    october = client.get(f"/v1/properties/{pg['id']}/dashboard", headers=h).json()
    at(monkeypatch, datetime(2026, 11, 1, 0, 10, tzinfo=IST))  # 18:40 UTC on 31 Oct
    november = client.get(f"/v1/properties/{pg['id']}/dashboard", headers=h).json()
    assert october["rent_due_this_month_paise"] == 24200  # 1 of 31 days
    assert november["rent_due_this_month_paise"] == 750000


def test_pending_rent_reminder_is_dated_by_india_day(client, db, world, pg, monkeypatch):  # noqa: F811
    monkeypatch.setattr(settings, "payments_provider", "none")
    h = world["owner"]["h"]
    _stay(client, world, pg)
    client.post("/v1/billing/run", headers=h, json={"period": "2026-11"})
    at(monkeypatch, EARLY)
    assert client.post("/v1/pending-rent/remind", headers=h, json={"property_id": pg["id"]}).json()["sent"] == 1
    key = db.execute("SELECT dedupe_key FROM notifications_outbox WHERE event_key = 'rent.reminder'").fetchone()[0]
    assert key.endswith(":2027-01-01")  # India's day, so "one reminder a day" resets at India's midnight


def _week_turn(monday: bool) -> datetime:
    """Sunday 23:50 or Monday 00:10 IST, three or more weeks from today: the fixture confirms availability today,
    so a fixed date stops being "weeks after the last confirmation" once the calendar reaches it."""
    d = datetime.now(IST).date() + timedelta(days=21)
    sunday = d + timedelta(days=6 - d.weekday())
    return datetime.combine(sunday + timedelta(days=1), time(0, 10), IST) if monday \
        else datetime.combine(sunday, time(23, 50), IST)


@pytest.mark.parametrize("monday", [False, True])  # Sunday night in India; Monday 00:10 IST (Sunday 18:40 UTC)
def test_availability_reminders_use_india_week(db, pg, monday):  # noqa: F811
    """One reminder per property, person and ISO week: the week turns at Monday 00:00 IST."""
    when = _week_turn(monday)
    iso = when.date().isocalendar()
    week = f"{iso.year}-{iso.week:02d}"
    assert (when.astimezone(UTC).weekday() == 6) and (when.weekday() == (0 if monday else 6))
    db.execute("UPDATE properties SET listed = true WHERE id = %s", (pg["id"],))
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as conn:
        assert vacancy_ping.remind(conn, now=when) > 0  # weeks after the last confirmation
        conn.commit()
    keys = [r[0] for r in db.execute(
        "SELECT dedupe_key FROM notifications_outbox WHERE event_key LIKE 'availability.%'")]
    assert keys and all(k.endswith(f":{week}") for k in keys), keys
