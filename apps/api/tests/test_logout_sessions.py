"""Logout ends the session on the server, also once the access token has expired; logging in again on the same
device replaces that device's earlier session (QA run 18 Dec: 7 "signed-in devices" after a few logins)."""
import jwt

from tests.conftest import make_user

PHONE = "+919000077001"
PASSWORD = "Long enough pass 1"
EMAIL = "logout77001@example.com"
DEVICE_A = "device-aaaaaaaaaaaaaaaa"
DEVICE_B = "device-bbbbbbbbbbbbbbbb"


def _user(db):
    return make_user(db, PHONE, "Asha Rao", [("tenant", None)], email=EMAIL, password=PASSWORD)


def _login(client, device=None):
    headers = {"X-Device-Id": device} if device else {}
    r = client.post("/v1/auth/password/login", json={"email": EMAIL, "password": PASSWORD, "client": "web"},
                    headers=headers)
    assert r.status_code == 200, r.text
    return r.json()


def _sid(auth) -> str:
    return jwt.decode(auth["access_token"], options={"verify_signature": False})["sid"]


def _live(db, user_id) -> int:
    return db.execute("""SELECT count(*) FROM auth_sessions
                         WHERE user_id = %s AND revoked_at IS NULL AND expires_at > now()""",
                      (user_id,)).fetchone()[0]


def test_logout_with_the_refresh_token_alone_ends_the_session(client, db):
    """The web logs out after the 15-minute access token expired: only the refresh cookie is left."""
    user = _user(db)
    auth = _login(client, DEVICE_A)
    before = _live(db, user["id"])
    r = client.post("/v1/auth/logout/refresh-token", json={"refresh_token": auth["refresh_token"]})
    assert r.status_code == 200 and r.json() == {"status": "logged_out"}
    assert _live(db, user["id"]) == before - 1
    row = db.execute("SELECT revoke_reason FROM auth_sessions WHERE id = %s", (_sid(auth),)).fetchone()
    assert row[0] == "logout"
    audit = db.execute("SELECT detail FROM audit_log WHERE action = 'auth.logout'").fetchone()
    assert audit[0] == {"client": "web", "by": "refresh_token"}
    # The token is dead: it can neither refresh nor reach the API.
    assert client.post("/v1/auth/refresh", json={"refresh_token": auth["refresh_token"]}).status_code == 401
    me = client.get("/v1/me", headers={"Authorization": f"Bearer {auth['access_token']}"})
    assert me.status_code == 401


def test_an_unknown_refresh_token_gets_the_same_answer_and_ends_nothing(client, db):
    user = _user(db)
    _login(client, DEVICE_A)
    before = _live(db, user["id"])
    r = client.post("/v1/auth/logout/refresh-token", json={"refresh_token": "ngr_" + "x" * 60})
    assert r.status_code == 200 and r.json() == {"status": "logged_out"}
    assert _live(db, user["id"]) == before


def test_logging_in_again_on_the_same_device_replaces_its_session(client, db):
    user = _user(db)  # make_user's own session (no device) stays live
    base = _live(db, user["id"])
    first = _login(client, DEVICE_A)
    second = _login(client, DEVICE_A)
    assert _live(db, user["id"]) == base + 1
    row = db.execute("SELECT revoke_reason FROM auth_sessions WHERE id = %s", (_sid(first),)).fetchone()
    assert row[0] == "replaced"
    assert client.get("/v1/me", headers={"Authorization": f"Bearer {first['access_token']}"}).status_code == 401
    assert client.get("/v1/me", headers={"Authorization": f"Bearer {second['access_token']}"}).status_code == 200
    # Another device is another session; no device id at all never replaces anything.
    _login(client, DEVICE_B)
    _login(client)
    assert _live(db, user["id"]) == base + 3


def test_the_device_is_stored_only_as_a_keyed_hash(client, db):
    _user(db)
    auth = _login(client, DEVICE_A)
    stored = db.execute("SELECT device_hash FROM auth_sessions WHERE id = %s", (_sid(auth),)).fetchone()[0]
    assert stored and DEVICE_A not in stored and len(stored) >= 16


def test_logout_with_the_access_token_still_works(client, db):
    user = _user(db)
    auth = _login(client, DEVICE_A)
    r = client.post("/v1/auth/logout", headers={"Authorization": f"Bearer {auth['access_token']}"})
    assert r.status_code == 200
    assert db.execute("SELECT revoked_at IS NOT NULL FROM auth_sessions WHERE id = %s",
                      (_sid(auth),)).fetchone()[0]
    assert _live(db, user["id"]) >= 1  # make_user's session is another device: untouched
