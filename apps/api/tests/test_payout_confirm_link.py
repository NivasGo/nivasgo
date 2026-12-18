"""An owner confirms NivasGo's payout account change with a link emailed to their own verified email (Srini, 17 Dec
2026; migration 086): it needs both the owner's signed-in session and the link; 30 minutes, once, bound to that
owner, that business and that change; audited without the token. SMS codes are off (the default here)."""
import hashlib
import logging
from urllib.parse import parse_qs, urlparse

import psycopg
import pytest

from tests.conftest import make_user
from tests.test_payment_account_changes import ACC, NEW, account_row, audits, put

BASE = "/v1/payment-settings/online-account-changes"


@pytest.fixture()
def linked(db, world):
    db.execute("""INSERT INTO payment_accounts (operator_id, provider, provider_account_id, status, bank_last4)
                  VALUES (%s, 'razorpay', %s, 'active', '4321')""", (world["operator_id"], ACC))


def waiting_change(client, world):
    return put(client, world["admin"], world["operator_id"], NEW, "7788").json()["waiting_change"]["id"]


def emailed(db, user):
    """The latest confirm link's outbox row: (to_address, token)."""
    row = db.execute("""SELECT to_address, variables FROM notifications_outbox
                        WHERE event_key = 'payment_account.confirm_link' AND recipient_user_id = %s
                        ORDER BY id DESC LIMIT 1""", (user["id"],)).fetchone()
    return row[0], parse_qs(urlparse(row[1]["link"]).query)["token"][0]


def send(client, who, cid):
    return client.post(f"{BASE}/{cid}/email-link", headers=who["h"])


def use(client, who, token):
    return client.post(f"{BASE}/confirm-by-email", headers=who["h"], json={"token": token})


def test_the_link_goes_only_to_the_owners_verified_email_and_confirms_once(client, db, world, linked, caplog):
    caplog.set_level(logging.DEBUG)
    op, owner = world["operator_id"], world["owner"]
    cid = waiting_change(client, world)
    # With SMS off the code path answers as before: no code can be sent.
    assert client.post(f"{BASE}/{cid}/confirm", headers=owner["h"]).json()["code"] == "reauth_code_required"
    assert client.post("/v1/me/reauth/code", headers=owner["h"]).json()["code"] == "mobile_login_off"
    # An address in the request is ignored: the link goes to the account's own verified email.
    r = client.post(f"{BASE}/{cid}/email-link", headers=owner["h"], json={"email": "attacker@example.com"})
    assert r.status_code == 202, r.text
    to, token = emailed(db, owner)
    assert to == db.execute("SELECT email FROM users WHERE id = %s", (owner["id"],)).fetchone()[0]
    link = db.execute("""SELECT change_id, operator_id, user_id, token_hash, expires_at - created_at AS ttl
                         FROM payment_account_change_links""").fetchone()
    assert (str(link[0]), link[1], link[2]) == (cid, op, owner["id"]) and link[4].total_seconds() == 1800
    assert token not in link[3]  # only the SHA-256 is stored
    tpl = db.execute("""SELECT category, priority, sensitive FROM notification_templates
                        WHERE event_key = 'payment_account.confirm_link'""").fetchall()
    assert {tuple(t) for t in tpl} == {("security", "urgent", True)} and len(tpl) == 3  # en + te + hi
    assert account_row(db, op) == (ACC, "4321", "active")  # nothing changes until the link is used

    r = use(client, owner, token)
    assert r.status_code == 200, r.text
    assert r.json()["online_change"] is None and account_row(db, op) == (NEW, "7788", "active")
    assert db.execute("SELECT decided_how, decided_by FROM payment_account_changes WHERE id = %s",
                      (cid,)).fetchone() == ("owner_email", owner["id"])
    [(actor, detail)] = audits(db, "payment_account.change_applied")
    assert actor == owner["id"] and detail == {"change_id": cid, "how": "owner_email"}
    [(actor, detail)] = audits(db, "payment_account.confirm_link_sent")
    assert actor == owner["id"] and detail == {"change_id": cid}
    # Used once: a second use is refused and changes nothing.
    r = use(client, owner, token)
    assert r.status_code == 410 and r.json()["code"] == "link_invalid"
    assert db.execute("SELECT count(*) FROM payment_account_changes WHERE decided_how IS NOT NULL").fetchone()[0] == 1
    # The token is never in the audit log or a log line.
    assert token not in str(db.execute("SELECT array_agg(detail::text) FROM audit_log").fetchone()[0])
    assert token not in "\n".join(rec.getMessage() for rec in caplog.records)


def test_the_link_alone_or_another_session_is_not_enough(client, db, world, linked):
    op, owner = world["operator_id"], world["owner"]
    cid = waiting_change(client, world)
    assert send(client, owner, cid).status_code == 202
    _, token = emailed(db, owner)
    # No session at all (only the inbox): 401.
    assert client.post(f"{BASE}/confirm-by-email", json={"token": token}).status_code == 401
    # Another owner of the same business, signed in, with the owner's link: refused.
    second = make_user(db, "+919000200011", "Second Owner", [("owner", op)])
    r = use(client, second, token)
    assert r.status_code == 403 and r.json()["code"] == "link_other_account"
    # Another business's owner: 404. A warden can't use it at all.
    assert use(client, world["other_owner"], token).status_code == 404
    assert use(client, world["warden"], token).status_code == 403
    # A made-up token (the session alone): 404.
    assert use(client, owner, "x" * 43).status_code == 404
    assert account_row(db, op) == (ACC, "4321", "active")
    refused = [d["code"] for _, d in audits(db, "payment_account.confirm_link_refused")]
    assert refused == ["link_other_account", "link_invalid", "link_invalid"]
    # The right owner still can.
    assert use(client, owner, token).status_code == 200


def test_an_inbox_alone_cannot_reset_the_password_and_confirm(client, db, world, linked):
    """Whoever holds only the inbox could reset the password and sign in: refused for 24 hours after a change."""
    op, owner = world["operator_id"], world["owner"]
    cid = waiting_change(client, world)
    assert send(client, owner, cid).status_code == 202
    _, token = emailed(db, owner)
    db.execute("""UPDATE users SET created_at = now() - interval '30 days', password_changed_at = now()
                  WHERE id = %s""", (owner["id"],))
    r = use(client, owner, token)
    assert r.status_code == 403 and r.json()["code"] == "password_changed_recently"
    assert account_row(db, op) == (ACC, "4321", "active")
    assert [d["code"] for _, d in audits(db, "payment_account.confirm_link_refused")] == ["password_changed_recently"]
    db.execute("UPDATE users SET password_changed_at = now() - interval '25 hours' WHERE id = %s", (owner["id"],))
    assert use(client, owner, token).status_code == 200


def test_an_expired_link_or_one_for_a_decided_change_does_nothing(client, db, world, linked):
    op, owner = world["operator_id"], world["owner"]
    cid = waiting_change(client, world)
    token = "expired-link-token-0123456789abcdef"
    db.execute("""INSERT INTO payment_account_change_links (change_id, operator_id, user_id, token_hash, created_at,
                                                             expires_at)
                  VALUES (%s, %s, %s, %s, now() - interval '31 minutes', now() - interval '1 minute')""",
               (cid, op, owner["id"], hashlib.sha256(token.encode()).hexdigest()))
    r = use(client, owner, token)
    assert r.status_code == 410 and r.json()["code"] == "link_invalid"
    # A fresh link, but NivasGo cancelled the change meanwhile: nothing applies, and the link stays unused.
    send(client, owner, cid)
    _, token2 = emailed(db, owner)
    cancel = client.post(f"/v1/admin/payment-account-changes/{cid}/cancel", headers=world["admin"]["h"])
    assert cancel.status_code == 200
    assert use(client, owner, token2).json()["code"] == "account_change_not_found"
    assert account_row(db, op) == (ACC, "4321", "active")
    # A link for a decided change can't be asked for either.
    assert send(client, owner, cid).status_code == 404


def test_sending_needs_a_verified_email_the_business_and_is_rate_limited(client, db, world, linked):
    op, owner = world["operator_id"], world["owner"]
    cid = waiting_change(client, world)
    assert send(client, world["other_owner"], cid).status_code == 404
    assert send(client, world["warden"], cid).status_code == 403
    unverified = make_user(db, "+919000200012", "New Owner", [("owner", op)])
    db.execute("UPDATE users SET email_verified_at = NULL WHERE id = %s", (unverified["id"],))
    r = send(client, unverified, cid)
    assert r.status_code == 403 and r.json()["code"] == "email_not_verified"
    for _ in range(5):
        assert send(client, owner, cid).status_code == 202
    r = send(client, owner, cid)
    assert r.status_code == 429 and r.json()["code"] == "rate_limited"


def test_the_database_keeps_a_link_single_use_and_its_hash_format(db, world, linked, client):
    cid = waiting_change(client, world)
    send(client, world["owner"], cid)
    lid = db.execute("SELECT id FROM payment_account_change_links").fetchone()[0]
    db.execute("UPDATE payment_account_change_links SET used_at = now() WHERE id = %s", (lid,))
    with pytest.raises(psycopg.errors.CheckViolation), db.transaction():
        db.execute("UPDATE payment_account_change_links SET used_at = now() WHERE id = %s", (lid,))
    with pytest.raises(psycopg.errors.CheckViolation), db.transaction():
        db.execute("""INSERT INTO payment_account_change_links (change_id, operator_id, user_id, token_hash, expires_at)
                      VALUES (%s, %s, %s, 'not-a-hash', now() + interval '10 minutes')""",
                   (cid, world["operator_id"], world["owner"]["id"]))
    with pytest.raises(psycopg.errors.CheckViolation), db.transaction():
        db.execute("""INSERT INTO payment_account_change_links (change_id, operator_id, user_id, token_hash, expires_at)
                      VALUES (%s, %s, %s, repeat('a', 64), now() + interval '2 hours')""",
                   (cid, world["operator_id"], world["owner"]["id"]))
