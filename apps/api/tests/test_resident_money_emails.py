"""Rent-due, receipt and refund messages reach a resident by email too (docs/adr/0036 §8): only the account linked
to the resident record, only a verified email, in that account's language. Until SMS (DLT) is approved, email is how
residents on QA hear about money."""
import re
from datetime import date

import psycopg
from psycopg.rows import dict_row

from app import datefmt
from app.config import settings
from app.notifications.catalog import CATALOG
from app.resident_accounts import email_resident as _email_resident
from tests.conftest import TEST_DSN
from tests.test_invites import account, stay  # noqa: F401  (fixture)

VARS = {"amount": "₹9,000", "date": "1 Jan 2027", "payer": "Priya Reddy", "payee": "Sri Sai Girls PG",
        "purpose": "Rent for January 2027", "method": "UPI", "ref": "PY-ABC234", "number": "RCT/2026-27/00001"}
ENGLISH_NAMES = re.compile(r"\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)")


def emails(db, event):
    return db.execute("""SELECT to_address, language, variables FROM notifications_outbox
                         WHERE event_key = %s AND channel = 'email_ses' ORDER BY id""", (event,)).fetchall()


def test_email_templates_exist_in_en_and_te_with_a_subject():
    for event in ("rent.due", "payment.receipt", "payment.refund"):
        got = {t.language: t for t in CATALOG if t.event_key == event and t.channel == "email_ses"}
        assert set(got) >= {"en", "te"}, event
        assert all(t.subject for t in got.values()), event


def email_resident(_db, *args, **kwargs) -> bool:
    with psycopg.connect(TEST_DSN, row_factory=dict_row, autocommit=True) as c:  # dict rows, like the app
        return _email_resident(c, *args, **kwargs)


def test_only_a_linked_verified_account_gets_the_email(client, db, world, stay):  # noqa: F811
    rid = stay["resident_id"]

    assert email_resident(db, rid, "payment.receipt", VARS, dedupe="t:1") is False  # no account linked
    assert emails(db, "payment.receipt") == []

    unverified = account(db, "+919000400031", 31)
    db.execute("UPDATE users SET email_verified_at = NULL WHERE id = %s", (unverified["id"],))
    db.execute("UPDATE residents SET user_id = %s WHERE id = %s", (unverified["id"], rid))
    assert email_resident(db, rid, "payment.receipt", VARS, dedupe="t:2") is False
    assert emails(db, "payment.receipt") == []

    db.execute("UPDATE users SET email_verified_at = now(), language = 'te' WHERE id = %s", (unverified["id"],))
    assert email_resident(db, rid, "payment.receipt", VARS, dedupe="t:3") is True
    assert email_resident(db, rid, "payment.receipt", VARS, dedupe="t:3") is True  # same key: queued once
    sent = emails(db, "payment.receipt")
    assert [(to, lang) for to, lang, _ in sent] == [("person31@example.com", "te")]
    assert sent[0][2]["number"] == VARS["number"]


def test_the_rent_run_emails_a_linked_resident(client, db, world, stay):  # noqa: F811
    linked = account(db, "+919000400032", 32)
    db.execute("UPDATE residents SET user_id = %s WHERE id = %s", (linked["id"], stay["resident_id"]))
    r = client.post("/v1/billing/run", headers=world["owner"]["h"], json={"period": date.today().strftime("%Y-%m")})
    assert r.status_code < 300, r.text
    sent = emails(db, "rent.due")
    assert sent and sent[-1][0] == "person32@example.com"
    assert set(sent[-1][2]) == {"property", "amount", "date", "period", "link"}
    assert sent[-1][2]["link"].startswith(f"{settings.web_base_url}/pay/")  # the pay link, for what is pending


def test_telugu_rent_due_and_receipt_emails(client, db, world, stay):  # noqa: F811
    """A Telugu reader gets Telugu dates (never English day or month names); the receipt says when, who paid whom,
    for what, how, the PY- reference and the receipt number."""
    linked = account(db, "+919000400033", 33)
    db.execute("UPDATE users SET language = 'te' WHERE id = %s", (linked["id"],))
    db.execute("UPDATE residents SET user_id = %s WHERE id = %s", (linked["id"], stay["resident_id"]))
    client.post("/v1/billing/run", headers=world["owner"]["h"], json={"period": date.today().strftime("%Y-%m")})
    due = emails(db, "rent.due")[-1]
    assert due[1] == "te"
    for key in ("date", "period"):
        assert not ENGLISH_NAMES.search(due[2][key]), due[2][key]
    assert due[2]["date"].split(", ")[1] in datefmt.DAYS_TE  # "1 జన, శుక్ర", as on the web

    r = client.post(f"/v1/stays/{stay['id']}/payment-link", headers=world["owner"]["h"], json={"purpose": "rent"})
    assert r.status_code == 201, r.text
    token = r.json()["url"].rsplit("/", 1)[1].split("?")[0]
    ref = client.post(f"/v1/pay/{token}/start").json()["reference"]
    assert client.post(f"/v1/payments/simulated/{ref}/complete", json={"outcome": "success"}).status_code == 200
    v = emails(db, "payment.receipt")[-1][2]
    assert set(v) == set(VARS)
    assert v["ref"].startswith("PY-") and v["number"].startswith("RCT/") and v["payer"]
    assert "Sri Sai" in v["payee"] and v["purpose"].endswith("అద్దె") and v["method"]
    for key in ("date", "purpose"):
        assert not ENGLISH_NAMES.search(v[key]), v[key]

