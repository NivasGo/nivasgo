"""Push through FCM HTTP v1 (app/notifications/fcm.py): the adapter's requests and error handling, with the network
faked, and the token registration the phone app uses (a native FCM token, not an Expo one)."""
import io
import json
import urllib.error
from urllib.parse import parse_qs

import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

from app.config import Settings
from app.notifications import fcm
from app.notifications.adapters import LogAdapter, OutgoingMessage, PushTokenGone, build_adapters
from app.notifications.fcm import FcmError, FcmPushAdapter
from tests.conftest import TEST_DSN, make_user

TOKEN = "fcmtoken_phone_one:APA91bExampleExampleExampleExampleExample"
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
PEM = KEY.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                        serialization.NoEncryption()).decode()
CREDS = json.dumps({"type": "service_account", "project_id": "nivasgo-test", "client_email": "push@nivasgo-test.iam",
                    "private_key": PEM, "token_uri": "https://oauth2.example/token"})


class Resp:
    def __init__(self, body):
        self.body = body

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def read(self):
        return json.dumps(self.body).encode()


def http_error(code, body):
    return urllib.error.HTTPError("https://fcm.example", code, "x", {}, io.BytesIO(json.dumps(body).encode()))


def message(link="/owner/requests"):
    return OutgoingMessage(channel="push_expo", to=TOKEN, language="en", event_key="booking.requested",
                           provider_template_id=None, kind="session", subject="NivasGo", text="Open NivasGo.",
                           values=[], variables={"link": link}, sensitive=False)


@pytest.fixture()
def network(monkeypatch):
    """Records every request; `script` maps a URL fragment to a response body or an exception."""
    calls: list = []
    script: dict = {"oauth2.example": {"access_token": "ya29.test", "expires_in": 3600},
                    "fcm.googleapis.com": {"name": "projects/nivasgo-test/messages/0:123"}}

    def fake(req, timeout=None):
        calls.append(req)
        for part, out in script.items():
            if part in req.full_url:
                if isinstance(out, Exception):
                    raise out
                return Resp(out)
        raise AssertionError(req.full_url)

    monkeypatch.setattr(fcm.urllib.request, "urlopen", fake)
    return calls, script


def adapter(creds=CREDS, project=""):
    return FcmPushAdapter(Settings(fcm_credentials_json=creds, fcm_project_id=project))


def test_a_push_is_one_v1_request_with_a_signed_oauth_token(network):
    calls, _ = network
    assert adapter().send(message()) == "projects/nivasgo-test/messages/0:123"
    oauth, send = calls
    form = parse_qs(oauth.data.decode())
    assert form["grant_type"] == ["urn:ietf:params:oauth:grant-type:jwt-bearer"]
    claims = jwt.decode(form["assertion"][0], KEY.public_key(), algorithms=["RS256"], audience=oauth.full_url)
    assert claims["iss"] == "push@nivasgo-test.iam" and claims["scope"].endswith("/firebase.messaging")
    assert send.full_url == "https://fcm.googleapis.com/v1/projects/nivasgo-test/messages:send"
    assert send.get_header("Authorization") == "Bearer ya29.test"
    body = json.loads(send.data)["message"]
    assert body["token"] == TOKEN and body["notification"] == {"title": "NivasGo", "body": "Open NivasGo."}
    assert body["data"] == {"event": "booking.requested", "url": "/owner/requests"}
    assert all(isinstance(v, str) for v in body["data"].values())
    assert body["android"]["notification"]["channel_id"] == "default"


def test_the_access_token_is_reused_and_a_401_drops_it(network):
    calls, script = network
    a = adapter()
    a.send(message())
    a.send(message())
    assert sum("oauth2.example" in c.full_url for c in calls) == 1
    script["fcm.googleapis.com"] = http_error(401, {"error": {"status": "UNAUTHENTICATED"}})
    with pytest.raises(FcmError) as e:
        a.send(message())
    assert e.value.code == "fcm_unauthenticated" and e.value.response.status_code == 401
    script["fcm.googleapis.com"] = {"name": "n"}
    a.send(message())
    assert sum("oauth2.example" in c.full_url for c in calls) == 2  # fetched again


@pytest.mark.parametrize("code,error", [
    (404, {"status": "NOT_FOUND", "details": [{"errorCode": "UNREGISTERED"}]}),
    (400, {"status": "INVALID_ARGUMENT"}),
])
def test_an_uninstalled_or_foreign_token_is_reported_as_gone(network, code, error):
    network[1]["fcm.googleapis.com"] = http_error(code, {"error": error})
    with pytest.raises(PushTokenGone):
        adapter().send(message())


def test_a_server_error_is_a_coded_failure_without_the_token_in_it(network):
    network[1]["fcm.googleapis.com"] = http_error(503, {"error": {"status": "UNAVAILABLE"}})
    with pytest.raises(FcmError) as e:
        adapter().send(message())
    assert e.value.code == "fcm_unavailable" and TOKEN not in str(e.value)


def test_missing_or_broken_credentials_fail_with_a_code_and_never_echo_the_key(network):
    adapter("")  # building it never raises: the API and worker still start
    for raw, code in (("", "fcm_not_configured"), ("not json " + PEM, "fcm_bad_credentials"),
                      (json.dumps({"client_email": "a", "private_key": "not a key", "project_id": "p"}),
                       "fcm_bad_credentials")):
        with pytest.raises(FcmError) as e:
            adapter(raw).send(message())
        assert e.value.code == code and "PRIVATE KEY" not in str(e.value) and "not a key" not in str(e.value)
    assert not network[0]  # nothing was sent


def test_the_project_id_can_come_from_the_setting(network):
    creds = json.dumps(json.loads(CREDS) | {"project_id": ""})
    adapter(creds, project="other-project").send(message())
    assert network[0][-1].full_url.endswith("/projects/other-project/messages:send")


def test_the_adapter_is_chosen_by_environment():
    assert isinstance(build_adapters(Settings(push_adapter="log"))["push_expo"], LogAdapter)
    assert isinstance(build_adapters(Settings(push_adapter="fcm"))["push_expo"], FcmPushAdapter)


# --- the phone registers its native FCM token -----------------------------------------------------------

def test_the_app_registers_an_fcm_token_and_expo_tokens_are_refused(client, db, world):
    tenant = make_user(db, "+919000300077", "Ravi", [("tenant", None)])
    ok = client.post("/v1/me/push-tokens", headers=tenant["h"], json={"token": TOKEN, "platform": "android"})
    assert ok.status_code == 201 and "token" not in ok.json()  # the token is never echoed back
    assert db.execute("SELECT count(*) FROM live_push_tokens WHERE token = %s", (TOKEN,)).fetchone()[0] == 1
    for bad in ("ExponentPushToken[abcdefghijklmnop]", "short", "has space in it " * 3):
        r = client.post("/v1/me/push-tokens", headers=tenant["h"], json={"token": bad, "platform": "android"})
        assert r.status_code == 422, bad
    gone = client.post("/v1/me/push-tokens/unregister", headers=tenant["h"], json={"token": TOKEN})
    assert gone.status_code == 200 and gone.json() == {"removed": True}
    assert db.execute("SELECT count(*) FROM live_push_tokens WHERE token = %s", (TOKEN,)).fetchone()[0] == 0


# --- QA allowlist mode: a push goes out only to an allowlisted account (docs/adr/0033) --------------------------

def test_qa_allowlist_sends_a_push_only_to_an_account_whose_phone_or_email_is_on_the_list(client, db, world, caplog):
    from dataclasses import replace

    import psycopg
    from psycopg.rows import dict_row

    from app.notifications.adapters import AllowlistAdapter
    from app.notifications.service import drain, notify

    class Recorder:
        def __init__(self):
            self.sent = []

        def send(self, msg):
            self.sent.append(msg)
            return f"id-{len(self.sent)}"

    tester = make_user(db, "+919000300081", "Tester", [("tenant", None)], email="qa.tester@example.com")
    stranger = make_user(db, "+919000300082", "Stranger", [("tenant", None)])
    for who, token in ((tester, TOKEN), (stranger, TOKEN + "x")):
        r = client.post("/v1/me/push-tokens", headers=who["h"], json={"token": token, "platform": "android"})
        assert r.status_code == 201
        # A security notice: urgent, so quiet hours never hold it back.
        with psycopg.connect(TEST_DSN, row_factory=dict_row, autocommit=True) as c:
            notify(c, event_key="account.password_changed", channels=["push_expo"], language="en", variables={},
                   user_id=who["id"])
    fcm = Recorder()
    s = Settings(app_env="staging", notify_allowlist_mode="on", notify_allowlist_emails=("QA.Tester@example.com",))
    with caplog.at_level("INFO"), psycopg.connect(TEST_DSN, row_factory=dict_row, autocommit=True) as c:
        drain(c, {"push_expo": AllowlistAdapter(fcm, s.notify_allowlist_phones + s.notify_allowlist_emails,
                                                 push=True)})
    assert [m.to for m in fcm.sent] == [TOKEN]  # the stranger's push was only logged
    assert "qa.tester@example.com" not in caplog.text and TOKEN not in caplog.text
    # The phone works as well, with or without spaces.
    by_phone = AllowlistAdapter(fcm, ("+91 90003 00082",), push=True)
    msg = fcm.sent[0]
    assert by_phone.send(msg).startswith("allowlist-skipped-")
    by_phone.send(replace(msg, owner_keys=("+919000300082",)))
    assert len(fcm.sent) == 2
