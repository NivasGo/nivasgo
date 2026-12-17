"""Rent-due, receipt and refund messages reach a resident by email too (docs/adr/0036 §8): only the account linked
to the resident record, only a verified email, in that account's language. Until SMS (DLT) is approved, email is how
residents on QA hear about money."""
from datetime import date

import psycopg
from psycopg.rows import dict_row

from app.notifications.catalog import CATALOG
from app.resident_accounts import email_resident as _email_resident
from tests.conftest import TEST_DSN
from tests.test_invites import account, stay  # noqa: F401  (fixture)

VARS = {"amount": "₹9,000", "property": "Sri Sai Girls PG", "number": "RCT/2026-27/00001"}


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
    assert sent and sent[-1][0] == "person32@example.com" and set(sent[-1][2]) >= {"name", "amount", "date"}
