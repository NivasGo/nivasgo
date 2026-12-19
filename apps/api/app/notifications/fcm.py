"""Push through Firebase Cloud Messaging, HTTP v1 (docs/runbooks/android-release.md, "Push notifications").

The phone app sends its native FCM token (POST /v1/me/push-tokens); this adapter posts one message per token to
`https://fcm.googleapis.com/v1/projects/<project>/messages:send`, authorised by an OAuth access token it gets from the
Firebase service account (a signed JWT exchanged at Google's token endpoint, cached for most of its hour).

The service-account JSON comes from FCM_CREDENTIALS_JSON (SSM in the QA/PROD box). It is a private key: it is never
logged, never put in an error message, and a missing or broken value only makes pushes fail with a code
(`fcm_not_configured`, `fcm_bad_credentials`), which drain() records in integration_events and falls back from; the API
and worker still start. `PUSH_ADAPTER=log` is the simulated adapter for dev and CI (nothing leaves the machine).
"""
import json
import logging
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from types import SimpleNamespace

import jwt

from app.config import Settings, settings
from app.notifications.adapters import OutgoingMessage, PushTokenGone

log = logging.getLogger(__name__)
SCOPE = "https://www.googleapis.com/auth/firebase.messaging"
DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token"
SEND_URL = "https://fcm.googleapis.com/v1/projects/{project}/messages:send"
CHANNEL_ID = "default"  # created by the app (apps/mobile/src/push.tsx)


class FcmError(RuntimeError):
    """A failure with a short code and no secret in its text; `response.status_code` feeds the health code."""

    def __init__(self, code: str, status: int | None = None):
        super().__init__(code)
        self.code = code
        self.response = SimpleNamespace(status_code=status) if status else None


class FcmPushAdapter:
    def __init__(self, s: Settings = settings):
        self.raw = (s.fcm_credentials_json or "").strip()
        self.project_override = s.fcm_project_id
        self._creds: dict | None = None
        self._access: tuple[str, float] | None = None  # (token, expires at monotonic seconds)
        self._lock = threading.Lock()

    @staticmethod
    def payload(msg: OutgoingMessage, token: str | None = None) -> dict:
        """Title, text and, when the message has one, the web link it points to; the app opens the matching
        screen (docs/adr/0024). Links hold no personal data. FCM data values must be strings."""
        data = {"event": msg.event_key}  # e.g. "booking.requested": the app opens the owner inbox
        link = msg.variables.get("link")
        if isinstance(link, str) and link.startswith(("https://", "http://", "/")):
            data["url"] = link
        return {"message": {
            "token": token or msg.to,
            "notification": {"title": msg.subject or "NivasGo", "body": msg.text},
            "data": data,
            "android": {"priority": "HIGH", "notification": {"channel_id": CHANNEL_ID, "sound": "default"}},
        }}

    def _credentials(self) -> dict:
        if self._creds is None:
            if not self.raw:
                raise FcmError("fcm_not_configured")
            try:
                c = json.loads(self.raw)
                if not (c["client_email"] and c["private_key"]):
                    raise KeyError("empty")
                c.setdefault("token_uri", DEFAULT_TOKEN_URI)
            except (ValueError, KeyError, TypeError):  # never log the value: it holds a private key
                raise FcmError("fcm_bad_credentials") from None
            self._creds = c
        return self._creds

    def _project(self) -> str:
        project = self.project_override or self._credentials().get("project_id")
        if not project:
            raise FcmError("fcm_not_configured")
        return str(project)

    def _access_token(self) -> str:
        with self._lock:
            if self._access and self._access[1] > time.monotonic() + 300:
                return self._access[0]
            c = self._credentials()
            now = int(time.time())
            try:
                assertion = jwt.encode({"iss": c["client_email"], "scope": SCOPE, "aud": c["token_uri"],
                                        "iat": now, "exp": now + 3600}, c["private_key"], algorithm="RS256")
            except Exception:  # noqa: BLE001 — a malformed key; the message could echo it
                raise FcmError("fcm_bad_credentials") from None
            body = urllib.parse.urlencode({"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
                                           "assertion": assertion}).encode()
            req = urllib.request.Request(c["token_uri"], data=body, method="POST",
                                         headers={"Content-Type": "application/x-www-form-urlencoded"})
            try:
                with urllib.request.urlopen(req, timeout=10) as resp:
                    out = json.loads(resp.read())
            except urllib.error.HTTPError as e:
                raise FcmError("fcm_oauth_failed", e.code) from None
            except (urllib.error.URLError, TimeoutError, ValueError):
                raise FcmError("fcm_oauth_unreachable") from None
            self._access = (out["access_token"], time.monotonic() + int(out.get("expires_in", 3600)))
            return self._access[0]

    def send(self, msg: OutgoingMessage) -> str:
        url = SEND_URL.format(project=self._project())
        req = urllib.request.Request(
            url, data=json.dumps(self.payload(msg)).encode(), method="POST",
            headers={"Authorization": f"Bearer {self._access_token()}", "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                return str(json.loads(resp.read())["name"])  # projects/<id>/messages/<message id>
        except urllib.error.HTTPError as e:
            try:
                err = json.loads(e.read()).get("error", {})
            except ValueError:
                err = {}
            reason = {d.get("errorCode") for d in err.get("details", []) if isinstance(d, dict)}
            if e.code == 404 or "UNREGISTERED" in reason or err.get("status") == "NOT_FOUND":
                raise PushTokenGone() from None  # the app was removed from that phone: forget the token
            if e.code == 400 and err.get("status") == "INVALID_ARGUMENT":
                raise PushTokenGone() from None  # not a token this project issued (bad or other sender)
            if e.code == 401:
                self._access = None  # expired or revoked: fetch a new one on the retry
            raise FcmError(f"fcm_{err.get('status', 'error')}".lower()[:40], e.code) from None
        except (urllib.error.URLError, TimeoutError):
            raise FcmError("fcm_unreachable") from None
