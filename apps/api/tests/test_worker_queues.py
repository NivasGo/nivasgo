"""Operations (SaaradhiGo lessons, item 6): every queue the worker owns is consumed, and connection use per process
is limited and alarmed at 80%.

SaaradhiGo had queues that something wrote to and no worker read. Here the queues are the outbox (one per channel),
the upload scan (its own thread) and the periodic jobs in jobs/send_outbox.py PERIODIC. These tests list them.
"""
import logging

import psycopg
import pytest
from psycopg.rows import dict_row

from app import ops
from app.config import Settings, settings
from app.db import close_pool, open_pool
from app.notifications.adapters import build_adapters
from app.notifications.service import drain
from app.payments import reconcile
from app.requests import expire_due
from app.routers import waitlist
from jobs import cleanup, scan_uploads, send_outbox, vacancy_ping
from tests.conftest import TEST_DSN

# Every periodic job the worker runs. Adding a job means adding it here; a job missing from PERIODIC never runs.
EXPECTED_JOBS = {
    "request_expiry": expire_due,
    "authority_expiry": send_outbox.authority.expire,
    "db_connections": ops.check_database,
    "payments_reconcile": send_outbox._reconcile,
    "gateway_settle": send_outbox._settle,
    "availability_reminders": vacancy_ping.remind,
    "waitlist_notices": waitlist.notify_when_beds_open,
    "waitlist_expiry": waitlist.expire_waitlist,
    "cleanup": cleanup.run,
    "transparency_report": send_outbox._transparency,
    "owner_billing": send_outbox._billing,
    "system_tasks": send_outbox._system_tasks,
    "money_book": send_outbox._book,
    "rent_due": send_outbox._rent,
    "upi_refund_followups": send_outbox._upi_refunds,
    "photo_backfill": send_outbox.photo_backfill.worker_pass,
}


def test_the_worker_runs_every_periodic_job():
    assert {name: job for name, _, job in send_outbox.PERIODIC} == EXPECTED_JOBS
    assert all(0 < every <= 3600 for _, every, _ in send_outbox.PERIODIC)
    assert send_outbox.reconcile is reconcile  # the wrapper calls the real job


def test_every_channel_has_an_adapter_whatever_the_configuration(db):
    channels = {r[0] for r in db.execute("SELECT unnest(enum_range(NULL::notification_channel))::text")}
    for adapter in ("log", "msg91", "gupshup", "smtp", "ses", "cloud", "expo"):
        s = Settings()
        s.sms_adapter = s.whatsapp_adapter = s.email_adapter = s.push_adapter = adapter
        assert set(build_adapters(s)) == channels, adapter


def test_one_worker_pass_sends_a_due_message_on_every_channel(db):
    """A pending message on each channel (urgent and normal) is gone after one drain: nothing is left unread."""
    templates = db.execute(
        """SELECT DISTINCT ON (channel, priority) id, channel::text AS channel, priority, variables
           FROM notification_templates WHERE active AND kind = 'template'
           ORDER BY channel, priority, event_key""").fetchall()
    assert {t[1] for t in templates} == {"whatsapp", "sms_dlt", "email_ses", "push_expo"}
    for i, (tid, channel, priority, variables) in enumerate(templates):
        to = {"email_ses": f"q{i}@example.com",
              "push_expo": f"fcmtoken_q{i}:APA91bExampleExampleExample"}.get(channel, f"+9190000000{i:02d}")
        db.execute(
            """INSERT INTO notifications_outbox (event_key, channel, language, template_id, to_address, variables,
                                                 priority)
               SELECT event_key, channel, language, id, %s, %s, %s FROM notification_templates WHERE id = %s""",
            (to, psycopg.types.json.Jsonb({v: "1" for v in variables}), priority, tid))
    dev = Settings()  # the dev adapters: this checks every queue is read, not that providers are reachable
    dev.sms_adapter = dev.whatsapp_adapter = dev.email_adapter = dev.push_adapter = "log"
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as conn:
        assert drain(conn, build_adapters(dev)) == len(templates)
        conn.commit()
    assert db.execute("SELECT count(*) FROM notifications_outbox WHERE status = 'pending'").fetchone()[0] == 0


def test_uploads_are_scanned_by_the_worker_thread(monkeypatch):
    """The scan queue is consumed in loop mode (the deployed worker runs with LOOP=1)."""
    started = []

    class Thread:
        def __init__(self, target, name, daemon):
            started.append((target, name, daemon))

        def start(self):
            pass

    monkeypatch.setattr(send_outbox.threading, "Thread", Thread)
    monkeypatch.setattr(send_outbox, "run_due", lambda *a: (_ for _ in ()).throw(KeyboardInterrupt()))
    monkeypatch.setattr(send_outbox.settings, "database_url", TEST_DSN)
    with pytest.raises(KeyboardInterrupt):
        send_outbox.main(loop=True)
    assert started == [(scan_uploads.loop, "scan_uploads", True)]


def test_a_failing_job_does_not_stop_the_others(db, monkeypatch, caplog):
    ran = []
    jobs = [("first", 60, lambda c: (_ for _ in ()).throw(RuntimeError("boom"))),
            ("second", 60, lambda c: ran.append("second"))]
    monkeypatch.setattr(send_outbox, "PERIODIC", jobs)
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as conn, caplog.at_level(logging.WARNING):
        last: dict[str, float] = {}
        send_outbox.run_due(conn, last, 1000.0)
        send_outbox.run_due(conn, last, 1030.0)  # not due again yet
    assert ran == ["second"]
    assert "worker job first failed: RuntimeError" in caplog.text


# --- Connection limits ----------------------------------------------------------------------------------------

@pytest.fixture()
def fresh_ops():
    ops.reset()
    yield
    ops.reset()


def test_the_api_pool_is_capped_by_config(monkeypatch):
    close_pool()
    monkeypatch.setattr(settings, "db_pool_max", 3)
    monkeypatch.setattr(settings, "db_pool_timeout_seconds", 1)
    try:
        pool = open_pool()
        assert pool.max_size == 3 and pool.timeout == 1
        with pool.connection() as conn:
            name = conn.execute("SELECT current_setting('application_name') AS n").fetchone()["n"]
        assert name == "nivasgo-api"
    finally:
        close_pool()


def test_a_full_pool_answers_503_busy_and_logs_one_alert(client, monkeypatch, caplog, fresh_ops):
    close_pool()
    monkeypatch.setattr(settings, "db_pool_max", 1)
    monkeypatch.setattr(settings, "db_pool_timeout_seconds", 1)
    try:
        held = open_pool().getconn()  # the only connection is in use
        with caplog.at_level(logging.WARNING, logger="app.ops"):
            r = client.get("/v1/public/cities")
        assert r.status_code == 503 and r.json()["code"] == "service_busy"
        assert r.headers["retry-after"] == "5"
        open_pool().putconn(held)
        with caplog.at_level(logging.WARNING, logger="app.ops"):
            assert client.get("/v1/public/cities").status_code == 200  # 1 of 1 in use: at the alert level again
        assert caplog.text.count("ops_event") == 1  # once a minute at most
        assert '"event": "db_pool_high"' in caplog.text
    finally:
        close_pool()


def test_pool_alert_fires_at_80_percent_not_below(fresh_ops):
    assert not ops.check_pool({"pool_max": 10, "pool_size": 7, "pool_available": 0, "requests_waiting": 0})
    assert ops.check_pool({"pool_max": 10, "pool_size": 8, "pool_available": 0, "requests_waiting": 0})
    ops.reset()
    assert ops.check_pool({"pool_max": 10, "pool_size": 2, "pool_available": 1, "requests_waiting": 3})


def test_database_wide_alert_at_80_percent_of_max_connections(db, monkeypatch, caplog, fresh_ops):
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as conn:
        quiet = ops.check_database(conn)
        assert 0 < quiet["in_use"] < quiet["max"]
        assert "ops_event" not in caplog.text
        monkeypatch.setattr(settings, "db_alert_percent", 0)  # any use is "high": the alert path
        with caplog.at_level(logging.WARNING, logger="app.ops"):
            ops.check_database(conn)
    assert '"event": "db_connections_high"' in caplog.text
    assert "@" not in caplog.text and "+91" not in caplog.text  # numbers only
