"""While mobile login is off, changing the mobile is a contact edit (no SMS code): saved unverified, told by email,
audited, and it never makes the number a way in or takes it from anyone (QA run 18 Dec)."""
from tests.conftest import make_user

PHONE = "+919000088001"
NEW = "+919000088002"
OTHER = "+919000088003"


def _user(db, **kw):
    return make_user(db, PHONE, "Ravi Teja", [("tenant", None)], email="ravi88001@example.com", **kw)


def _stale(db, user):
    db.execute("UPDATE auth_sessions SET reauth_at = now() - interval '11 minutes' WHERE id = %s",
               (user["session_id"],))


def test_the_mobile_is_edited_without_a_code_and_saved_unverified(client, db):
    user = _user(db)
    r = client.post("/v1/me/contact/phone", json={"phone": NEW}, headers=user["h"])
    assert r.status_code == 200, r.text
    assert r.json()["phone"] == NEW and r.json()["phone_verified"] is False
    row = db.execute("SELECT phone, phone_verified_at FROM users WHERE id = %s", (user["id"],)).fetchone()
    assert row == (NEW, None)
    # Told by email (the verified inbox), with the last 4 digits only; audited without the number.
    mail = db.execute("""SELECT to_address, variables FROM notifications_outbox
                         WHERE event_key = 'account.phone_changed' AND channel = 'email_ses'""").fetchone()
    assert mail[0] == "ravi88001@example.com" and mail[1] == {"last4": NEW[-4:]}
    detail = db.execute("SELECT detail FROM audit_log WHERE action = 'account.phone_changed'").fetchone()[0]
    assert detail == {"verified": False, "last4": NEW[-4:]}
    assert NEW not in str(detail)


def test_it_needs_a_recent_confirm_its_you(client, db):
    user = _user(db)
    _stale(db, user)
    r = client.post("/v1/me/contact/phone", json={"phone": NEW}, headers=user["h"])
    assert r.status_code == 403 and r.json()["code"] == "reauth_required"
    assert db.execute("SELECT phone FROM users WHERE id = %s", (user["id"],)).fetchone()[0] == PHONE


def test_a_number_another_account_proved_stays_theirs(client, db):
    """The edit claims nothing: the other account keeps its verified number and the same answer comes back."""
    other = make_user(db, OTHER, "Owner of it", [("tenant", None)])
    user = _user(db)
    r = client.post("/v1/me/contact/phone", json={"phone": OTHER}, headers=user["h"])
    assert r.status_code == 200 and r.json()["phone_verified"] is False
    kept = db.execute("SELECT phone, phone_verified_at IS NOT NULL FROM users WHERE id = %s",
                      (other["id"],)).fetchone()
    assert kept == (OTHER, True)


def test_while_mobile_login_is_on_the_code_is_required(client, db, mobile_login_on):
    user = _user(db)
    r = client.post("/v1/me/contact/phone", json={"phone": NEW}, headers=user["h"])
    assert r.status_code == 403 and r.json()["code"] == "phone_needs_code"


def test_a_bad_number_is_refused(client, db):
    user = _user(db)
    assert client.post("/v1/me/contact/phone", json={"phone": "12345"}, headers=user["h"]).status_code == 422
