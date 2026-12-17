"""Changing an operator's payout account (Srini, #209; migration 076): an admin's change waits for an owner's code to
their mobile or a second admin, the owners are told at once, the current account stays until then, audit-logged."""
import psycopg
import pytest

from tests.conftest import make_user
from tests.test_auth import latest_code

# The SMS ways in are tested with mobile login on (MOBILE_LOGIN_ENABLED, docs/adr/0036 §2); off is tested in
# tests/test_email_signup.py.
pytestmark = pytest.mark.usefixtures("mobile_login_on")

ACC = "acc_N4kQ7Hq2"
NEW = "acc_P8tR2Wm5"


def put(client, who, operator_id, account, last4, status="active"):
    return client.put(f"/v1/admin/operators/{operator_id}/payment-account", headers=who["h"],
                      json={"provider": "razorpay", "provider_account_id": account, "status": status,
                            "bank_last4": last4})


def account_row(db, operator_id):
    return db.execute("SELECT provider_account_id, bank_last4, status FROM payment_accounts "
                      "WHERE operator_id = %s AND provider = 'razorpay'", (operator_id,)).fetchone()


def audits(db, action):
    return db.execute("SELECT actor_id, detail FROM audit_log WHERE action = %s ORDER BY id", (action,)).fetchall()


@pytest.fixture()
def finance(db):
    return make_user(db, "+919000200006", "Asha", [("finance", None)], mfa=True)


@pytest.fixture()
def linked(db, world):
    db.execute("""INSERT INTO payment_accounts (operator_id, provider, provider_account_id, status, bank_last4)
                  VALUES (%s, 'razorpay', %s, 'active', '4321')""", (world["operator_id"], ACC))


def test_a_new_account_waits_and_the_owners_are_told_at_once(client, db, world, linked):
    op = world["operator_id"]
    r = put(client, world["admin"], op, NEW, "7788")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["account"]["provider_account_id"] == ACC  # the current account stays
    w = body["waiting_change"]
    assert (w["provider_account_id"], w["bank_last4"], w["requested_by_name"]) == (NEW, "7788", "Srini")
    assert account_row(db, op) == (ACC, "4321", "active")
    told = db.execute("""SELECT recipient_user_id, variables->>'bank', not_before <= now() + interval '1 minute'
                         FROM notifications_outbox WHERE event_key = 'payment_account.change_requested'""").fetchall()
    assert told and {t[0] for t in told} == {world["owner"]["id"]}  # owners only, not the warden
    assert all(t[1] == "7788" and t[2] for t in told)  # at once, even in quiet hours
    [(actor, detail)] = audits(db, "payment_account.change_requested")
    assert actor == world["admin"]["id"] and detail["change_id"] == w["id"] and NEW not in str(detail)
    # One waiting change per account; the owner sees it in Payment settings.
    assert put(client, world["admin"], op, "acc_Other1", "1111").json()["code"] == "account_change_waiting"
    s = client.get("/v1/payment-settings", headers=world["owner"]["h"]).json()
    assert s["online_change"]["id"] == w["id"] and s["online_change"]["bank_last4"] == "7788"
    rows = {a["operator"]: a for a in client.get("/v1/admin/payment-accounts", headers=world["admin"]["h"]).json()}
    assert rows["Sri Sai Hostels"]["change_waiting"] is True


def test_a_second_admin_approves_but_never_the_one_who_asked(client, db, world, linked, finance):
    op = world["operator_id"]
    cid = put(client, world["admin"], op, NEW, "7788").json()["waiting_change"]["id"]
    approve = f"/v1/admin/payment-account-changes/{cid}/approve"
    r = client.post(approve, headers=world["admin"]["h"])
    assert r.status_code == 403 and r.json()["code"] == "second_admin_required"
    for who in ("owner", "warden"):
        assert client.post(approve, headers=world[who]["h"]).status_code == 403
    r = client.post(approve, headers=finance["h"])
    assert r.status_code == 200, r.text
    assert r.json()["account"]["provider_account_id"] == NEW and r.json()["waiting_change"] is None
    assert account_row(db, op) == (NEW, "7788", "active")
    [(actor, detail)] = audits(db, "payment_account.change_applied")
    assert actor == finance["id"] and detail["how"] == "second_admin"
    assert client.post(approve, headers=finance["h"]).json()["code"] == "account_change_not_found"


def test_the_owner_confirms_only_with_a_code_to_their_mobile(client, db, world, linked):
    op = world["operator_id"]
    cid = put(client, world["admin"], op, NEW, "7788").json()["waiting_change"]["id"]
    confirm = f"/v1/payment-settings/online-account-changes/{cid}/confirm"
    r = client.post(confirm, headers=world["owner"]["h"])
    assert r.status_code == 403 and r.json()["code"] == "reauth_code_required"
    # A password confirmation does not count here.
    db.execute("UPDATE auth_sessions SET reauth_at = now(), reauth_method = 'password' WHERE id = %s",
               (world["owner"]["session_id"],))
    assert client.post(confirm, headers=world["owner"]["h"]).json()["code"] == "reauth_code_required"
    # Another business's owner, even with a fresh code: 404. Wardens can't.
    assert client.post(confirm, headers=world["warden"]["h"]).status_code == 403
    db.execute("UPDATE auth_sessions SET reauth_at = now(), reauth_method = 'phone_code' WHERE id = %s",
               (world["other_owner"]["session_id"],))
    assert client.post(confirm, headers=world["other_owner"]["h"]).status_code == 404
    assert account_row(db, op) == (ACC, "4321", "active")
    # The code to the owner's own mobile (POST /me/reauth/code, then /me/reauth).
    assert client.post("/v1/me/reauth/code", headers=world["owner"]["h"]).status_code == 202
    r = client.post("/v1/me/reauth", headers=world["owner"]["h"],
                    json={"phone_code": latest_code(db, world["owner"]["phone"])})
    assert r.status_code == 200, r.text
    r = client.post(confirm, headers=world["owner"]["h"])
    assert r.status_code == 200, r.text
    assert r.json()["online_change"] is None and account_row(db, op) == (NEW, "7788", "active")
    [(actor, detail)] = audits(db, "payment_account.change_applied")
    assert actor == world["owner"]["id"] and detail["how"] == "owner_code"


def test_cancel_keeps_the_account_and_a_status_change_applies_at_once(client, db, world, linked):
    op = world["operator_id"]
    cid = put(client, world["admin"], op, NEW, "7788").json()["waiting_change"]["id"]
    r = client.post(f"/v1/admin/payment-account-changes/{cid}/cancel", headers=world["admin"]["h"])
    assert r.status_code == 200 and r.json()["waiting_change"] is None
    assert account_row(db, op) == (ACC, "4321", "active") and audits(db, "payment_account.change_cancelled")
    # Suspending the same account is protective: at once, no change row, no message.
    r = put(client, world["admin"], op, ACC, "4321", status="suspended")
    assert r.status_code == 200 and r.json()["waiting_change"] is None
    assert account_row(db, op) == (ACC, "4321", "suspended")
    assert db.execute("SELECT count(*) FROM payment_account_changes").fetchone()[0] == 1
    # The first link of an operator waits too.
    other = db.execute("SELECT operator_id FROM role_grants WHERE user_id = %s",
                       (world["other_owner"]["id"],)).fetchone()[0]
    r = put(client, world["admin"], other, "acc_First01", "2222")
    assert r.json()["account"] is None and r.json()["waiting_change"]["provider_account_id"] == "acc_First01"
    # A linked account of another business is refused.
    assert put(client, world["admin"], other, ACC, "4321").json()["code"] == "payment_account_in_use"


def test_the_database_keeps_four_eyes_and_decided_changes(db, world, linked):
    op = world["operator_id"]
    cid = db.execute("""INSERT INTO payment_account_changes (operator_id, provider, provider_account_id, status,
                                                             requested_by)
                        VALUES (%s, 'razorpay', %s, 'active', %s) RETURNING id""",
                     (op, NEW, world["admin"]["id"])).fetchone()[0]
    with pytest.raises(psycopg.errors.CheckViolation), db.transaction():
        db.execute("""UPDATE payment_account_changes SET state = 'applied', decided_how = 'second_admin',
                          decided_by = requested_by, decided_at = now() WHERE id = %s""", (cid,))
    db.execute("""UPDATE payment_account_changes SET state = 'cancelled', decided_how = 'cancelled',
                      decided_by = requested_by, decided_at = now() WHERE id = %s""", (cid,))
    with pytest.raises(psycopg.errors.CheckViolation), db.transaction():
        db.execute("UPDATE payment_account_changes SET state = 'waiting' WHERE id = %s", (cid,))
    with pytest.raises(psycopg.errors.CheckViolation), db.transaction():
        db.execute("DELETE FROM payment_account_changes WHERE id = %s", (cid,))


def test_the_admin_who_asked_cant_confirm_as_an_owner_and_a_suspension_stays(client, db, world, linked):
    op = world["operator_id"]
    cid = put(client, world["admin"], op, NEW, "7788").json()["waiting_change"]["id"]
    # The admin grants themselves owner of the business, then tries to confirm with their own code.
    db.execute("INSERT INTO role_grants (user_id, role, operator_id) VALUES (%s, 'owner', %s)",
               (world["admin"]["id"], op))
    db.execute("UPDATE auth_sessions SET reauth_at = now(), reauth_method = 'phone_code' WHERE id = %s",
               (world["admin"]["session_id"],))
    r = client.post(f"/v1/payment-settings/online-account-changes/{cid}/confirm",
                    headers={**world["admin"]["h"], "X-Operator-Id": str(op)})
    assert r.status_code == 403 and r.json()["code"] == "second_admin_required"
    with pytest.raises(psycopg.errors.CheckViolation), db.transaction():
        db.execute("""UPDATE payment_account_changes SET state = 'applied', decided_how = 'owner_code',
                          decided_by = requested_by, decided_at = now() WHERE id = %s""", (cid,))
    # Suspended while the change waited: the new account starts suspended too.
    assert put(client, world["admin"], op, ACC, "4321", status="suspended").json()["waiting_change"]["id"] == cid
    db.execute("UPDATE auth_sessions SET reauth_at = now(), reauth_method = 'phone_code' WHERE id = %s",
               (world["owner"]["session_id"],))
    r = client.post(f"/v1/payment-settings/online-account-changes/{cid}/confirm", headers=world["owner"]["h"])
    assert r.status_code == 200, r.text
    assert account_row(db, op) == (NEW, "7788", "suspended")
