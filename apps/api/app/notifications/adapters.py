"""Channel adapters. One per channel; chosen by settings (SMS_ADAPTER, WHATSAPP_ADAPTER,
EMAIL_ADAPTER, PUSH_ADAPTER). Locally everything uses the dev adapters: "log" for SMS, WhatsApp and
push, and "smtp" (Mailpit) for email. No adapter here is called against a real provider in dev/CI.

Adapters must never log message text or variables (they can contain OTP codes or personal data).
"""
import json
import logging
import smtplib
import urllib.parse
import urllib.request
import uuid
from dataclasses import dataclass, field
from email.message import EmailMessage
from email.utils import make_msgid
from typing import Protocol

from app.config import Settings, settings
from app.notifications.email_layout import build_email, plain_text, render_html

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class OutgoingMessage:
    channel: str
    to: str
    language: str
    event_key: str
    provider_template_id: str | None
    kind: str                 # 'template' | 'session'
    subject: str | None
    text: str                 # rendered reference text (for email/push/session and dev mirror)
    values: list[str]         # variables in template order (DLT / WhatsApp positional params)
    variables: dict           # the same, by name (SES templates)
    sensitive: bool
    buttons: list[str] = field(default_factory=list)  # WhatsApp quick-reply payloads ("_" variables)
    # Email only: (label, link) buttons for those quick replies; each opens the console, never acts.
    actions: list[tuple[str, str]] = field(default_factory=list)


class Adapter(Protocol):
    def send(self, msg: OutgoingMessage) -> str: ...


def mask_address(address: str) -> str:
    if "@" in address:
        name, _, domain = address.partition("@")
        return f"{name[:1]}***@{domain}"
    return f"{address[:3]}******{address[-4:]}" if len(address) > 8 else "***"


# ---------------------------------------------------------------------------------------- dev ---
def _smtp_send(s: Settings, to: str, subject: str, body: str, sender: str | None = None,
               language: str = "en", branded: bool = False, actions: list[tuple[str, str]] | None = None) -> str:
    """Plain text; `branded` emails also get the HTML layout (app/notifications/email_layout.py)."""
    msg_id = make_msgid(domain="nivasgo.local")
    if branded:
        message = build_email(s, to, subject, body, language, sender, msg_id, actions=actions)
    else:
        message = EmailMessage()
        message["From"] = sender or s.email_from
        message["To"] = to
        message["Subject"] = subject
        message["Message-ID"] = msg_id
        message.set_content(body, charset="utf-8")
    with smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=10) as smtp:
        if s.smtp_starttls:
            smtp.starttls()
        if s.smtp_username:
            smtp.login(s.smtp_username, s.smtp_password)
        smtp.send_message(message)
    return message["Message-ID"]


class LogAdapter:
    """Dev adapter: logs metadata only. In APP_ENV=development it also mirrors the message into
    Mailpit so developers can read OTPs; never in test, staging or production."""

    def __init__(self, s: Settings = settings, mailpit_sink=None):
        self.s = s
        self.mailpit_sink = mailpit_sink or _smtp_send

    def send(self, msg: OutgoingMessage) -> str:
        log.info("notify[log] %s %s to %s template=%s", msg.channel, msg.event_key, mask_address(msg.to),
                 msg.provider_template_id or msg.kind)
        if self.s.dev_mirror_to_mailpit:
            self.mailpit_sink(self.s, "dev-inbox@nivasgo.local",
                              f"[DEV {msg.channel}] {msg.event_key} to {msg.to}",
                              f"{msg.text}\n\n--\nchannel={msg.channel} template={msg.provider_template_id} "
                              f"language={msg.language}\nDev mirror (APP_ENV=development only).",
                              sender="NivasGo dev mirror <dev-mirror@nivasgo.local>")
        return f"log-{uuid.uuid4()}"


def mask_phone(phone: str) -> str:
    """+919000441234 -> +91XXXXXX1234: enough to tell demo accounts apart, never the full number."""
    digits = phone.lstrip("+")
    if len(digits) < 6:
        return "XXXX"
    return f"+{digits[:2]}{'X' * (len(digits) - 6)}{digits[-4:]}"


MAILPIT_INBOX_ALLOWED_ENVS = ("development", "staging")


class MailpitInboxAdapter:
    """SMS_ADAPTER / WHATSAPP_ADAPTER = "mailpit": every SMS or WhatsApp message becomes an e-mail in Mailpit
    ("SMS to +91XXXXXX1234: <text>"), so testers on staging can read their codes. Development and staging
    only: every other APP_ENV refuses to start with it (check_startup_settings), and the adapter refuses too.
    Locally Mailpit receives these messages (deploy/compose.local.yml).
    Logs carry metadata only, as everywhere."""

    LABELS = {"sms": "SMS", "whatsapp": "WhatsApp"}

    def __init__(self, s: Settings = settings, channel: str = "sms", sink=None):
        self.s = s
        self.label = self.LABELS[channel]
        self.sink = sink or _smtp_send

    def send(self, msg: OutgoingMessage) -> str:
        if self.s.app_env not in MAILPIT_INBOX_ALLOWED_ENVS:
            raise RuntimeError("the mailpit adapter is allowed only in development or staging")
        log.info("notify[mailpit] %s %s to %s template=%s", msg.channel, msg.event_key, mask_address(msg.to),
                 msg.provider_template_id or msg.kind)
        first_line = msg.text.strip().splitlines()[0] if msg.text.strip() else msg.event_key
        return self.sink(self.s, "inbox@nivasgo.local", f"{self.label} to {mask_phone(msg.to)}: {first_line}",
                         f"{msg.text}\n\n--\n{self.label} to {mask_phone(msg.to)} · {msg.event_key} · "
                         f"template={msg.provider_template_id or msg.kind} · language={msg.language}\n"
                         f"Staging inbox (SMS_ADAPTER/WHATSAPP_ADAPTER=mailpit); never production.",
                         sender="NivasGo staging inbox <inbox@nivasgo.local>")


class SmtpEmailAdapter:
    """Email over SMTP: Mailpit locally; SES's SMTP interface also works in production."""

    def __init__(self, s: Settings = settings):
        self.s = s

    def send(self, msg: OutgoingMessage) -> str:
        return _smtp_send(self.s, msg.to, msg.subject or msg.event_key, msg.text, language=msg.language,
                          branded=True, actions=msg.actions)


class AllowlistAdapter:
    """QA "log + allowlist" mode (NOTIFY_ALLOWLIST_MODE=on, APP_ENV=staging): the real provider only for recipients
    on the allowlist; everyone else's message is logged (metadata only) and counts as sent, so a tester can never
    message a real person from QA. Push has no recipient address to check, so it is only ever logged."""

    def __init__(self, inner: Adapter | None, allowed: tuple[str, ...], *, emails: bool = False):
        self.inner = inner
        self.allowed = frozenset(a.lower() for a in allowed)
        self.emails = emails

    def send(self, msg: OutgoingMessage) -> str:
        to = msg.to.lower() if self.emails else msg.to.replace(" ", "")
        if self.inner is not None and to in self.allowed:
            return self.inner.send(msg)
        log.info("notify[allowlist] not sent: not on the allowlist: %s %s to %s", msg.channel, msg.event_key,
                 mask_address(msg.to))
        return f"allowlist-skipped-{uuid.uuid4()}"


# ------------------------------------------------------------------------------ production ----
class SesEmailAdapter:
    """AWS SES v2 API (region SES_REGION, default ap-south-2). Uses a stored SES template when
    provider_template_id is set, otherwise sends the rendered text.
    Bounces/complaints arrive via SNS at /webhooks/ses."""

    def __init__(self, s: Settings = settings):
        import boto3

        self.client = boto3.client("sesv2", region_name=s.ses_region)
        self.s = s

    def send(self, msg: OutgoingMessage) -> str:
        if msg.provider_template_id:
            content = {"Template": {"TemplateName": msg.provider_template_id,
                                    "TemplateData": json.dumps(msg.variables)}}
        else:
            content = {"Simple": {"Subject": {"Data": msg.subject or "", "Charset": "UTF-8"},
                                  "Body": {"Text": {"Data": plain_text(msg.text, msg.language, self.s, msg.actions),
                                                    "Charset": "UTF-8"},
                                           "Html": {"Data": render_html(msg.subject or "", msg.text,
                                                                        msg.language, self.s, msg.actions),
                                                    "Charset": "UTF-8"}}}}
        kwargs = {"FromEmailAddress": self.s.email_from, "Destination": {"ToAddresses": [msg.to]},
                  "Content": content}
        if self.s.ses_configuration_set:
            kwargs["ConfigurationSetName"] = self.s.ses_configuration_set
        return self.client.send_email(**kwargs)["MessageId"]


@dataclass(frozen=True)
class DltSmsRequest:
    """Everything an Indian SMS gateway needs to deliver a DLT-compliant message."""

    to: str
    dlt_entity_id: str        # Principal Entity ID from the DLT portal
    sender_header: str        # 6-character header, e.g. NIVSGO
    dlt_template_id: str      # DLT Content Template ID
    values: list[str]         # in template order, filling {#var#} slots
    unicode: bool             # Telugu templates are Unicode


class SmsProvider(Protocol):
    def send_dlt(self, req: DltSmsRequest) -> str: ...


class UnconfiguredSmsProvider:
    def send_dlt(self, req: DltSmsRequest) -> str:
        raise RuntimeError("No SMS provider configured. Implement SmsProvider for the chosen gateway "
                           "(e.g. MSG91, Gupshup, Kaleyra) and set SMS_ADAPTER.")


class Msg91Provider:
    """MSG91 template ("Flow") API v5. MSG91 attaches the DLT template id and sender header to its
    own template in its panel, so we send MSG91's template id, looked up from the DLT id in
    MSG91_TEMPLATE_MAP (JSON {"<dlt id>": "<msg91 template id>"}). Template variables in the MSG91
    panel must be named var1, var2, ... in DLT order."""

    URL = "https://api.msg91.com/api/v5/flow/"

    def __init__(self, auth_key: str, template_map: dict[str, str]):
        self.auth_key, self.template_map = auth_key, template_map

    def body(self, req: DltSmsRequest) -> dict:
        template_id = self.template_map.get(req.dlt_template_id)
        if not template_id:
            raise RuntimeError("MSG91 template id not mapped for this DLT template")
        recipient = {"mobiles": req.to.lstrip("+")} | {f"var{i + 1}": v for i, v in enumerate(req.values)}
        return {"template_id": template_id, "short_url": 0, "recipients": [recipient]}

    def send_dlt(self, req: DltSmsRequest) -> str:
        data = json.dumps(self.body(req)).encode()
        r = urllib.request.Request(self.URL, data=data, method="POST",
                                   headers={"authkey": self.auth_key, "Content-Type": "application/json"})
        with urllib.request.urlopen(r, timeout=10) as resp:
            out = json.loads(resp.read())
        if out.get("type") != "success":
            raise RuntimeError("msg91 rejected the message")  # its message text may echo input: not logged
        return f"msg91:{out.get('message', '')}"


class GupshupProvider:
    """Gupshup Enterprise SMS GatewayAPI (sendMessage v1.1) with DLT parameters on every message.
    Telugu goes as Unicode_Text. The template text is rendered here: Gupshup matches it against the
    registered DLT template."""

    URL = "https://enterprise.smsgupshup.com/GatewayAPI/rest"

    def __init__(self, user_id: str, password: str, texts: dict[str, str] | None = None):
        self.user_id, self.password = user_id, password
        self.texts = texts or {}

    def params(self, req: DltSmsRequest, text: str) -> dict:
        return {"method": "sendMessage", "v": "1.1", "userid": self.user_id, "password": self.password,
                "auth_scheme": "plain", "send_to": req.to.lstrip("+"), "msg": text,
                "msg_type": "Unicode_Text" if req.unicode else "TEXT", "format": "text",
                "principalEntityId": req.dlt_entity_id, "dltTemplateId": req.dlt_template_id,
                "mask": req.sender_header}

    def send_dlt(self, req: DltSmsRequest, text: str = "") -> str:
        query = urllib.parse.urlencode(self.params(req, text))
        with urllib.request.urlopen(f"{self.URL}?{query}", timeout=10) as resp:
            out = resp.read().decode("utf-8", "replace").strip()
        parts = [x.strip() for x in out.split("|")]
        if not parts or parts[0].lower() != "success":
            code = parts[1] if len(parts) > 1 else "unknown"
            raise RuntimeError(f"gupshup error {code}")
        return f"gupshup:{parts[-1]}"


class SmsDltAdapter:
    def __init__(self, provider: SmsProvider, s: Settings = settings):
        self.provider, self.s = provider, s

    def send(self, msg: OutgoingMessage) -> str:
        if msg.kind != "template" or not msg.provider_template_id:
            raise RuntimeError("SMS requires a DLT template")  # also enforced by the DB
        if msg.provider_template_id.startswith("PLACEHOLDER"):
            raise RuntimeError("SMS template has a placeholder DLT id; register it first")
        req = DltSmsRequest(
            to=msg.to, dlt_entity_id=self.s.dlt_entity_id, sender_header=self.s.sms_sender_header,
            dlt_template_id=msg.provider_template_id, values=msg.values, unicode=msg.language == "te")
        if isinstance(self.provider, GupshupProvider):  # Gupshup takes the full rendered text
            return self.provider.send_dlt(req, msg.text)
        return self.provider.send_dlt(req)


class WhatsAppCloudAdapter:
    """Meta WhatsApp Cloud API. Templates for business-initiated messages; 'session' messages are
    free-form replies allowed only inside the 24h customer-service window."""

    def __init__(self, s: Settings = settings, api_version: str = "v27.0"):
        self.url = f"https://graph.facebook.com/{api_version}/{s.wa_phone_number_id}/messages"
        self.token = s.wa_access_token

    def payload(self, msg: OutgoingMessage) -> dict:
        body: dict = {"messaging_product": "whatsapp", "to": msg.to.lstrip("+")}
        if msg.kind == "session":
            return body | {"type": "text", "text": {"body": msg.text}}
        if not msg.provider_template_id or msg.provider_template_id.startswith("PLACEHOLDER"):
            raise RuntimeError("WhatsApp template not approved/registered yet")
        params = [{"type": "text", "text": v} for v in msg.values]
        components = [{"type": "body", "parameters": params}] if params else []
        if msg.event_key == "auth.otp":  # authentication templates also need the copy-code button
            components.append({"type": "button", "sub_type": "url", "index": "0", "parameters": params[:1]})
        for i, payload in enumerate(msg.buttons):  # quick replies: our signed payload per button
            components.append({"type": "button", "sub_type": "quick_reply", "index": i,
                               "parameters": [{"type": "payload", "payload": payload}]})
        return body | {"type": "template", "template": {"name": msg.provider_template_id,
                                                         "language": {"code": msg.language},
                                                         "components": components}}

    def send(self, msg: OutgoingMessage) -> str:
        req = urllib.request.Request(self.url, data=json.dumps(self.payload(msg)).encode(), method="POST",
                                     headers={"Authorization": f"Bearer {self.token}",
                                              "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            return json.loads(resp.read())["messages"][0]["id"]


class PushTokenGone(Exception):
    """Expo says the app was uninstalled or the token is no longer valid: stop using it."""


class ExpoPushAdapter:
    URL = "https://exp.host/--/api/v2/push/send"

    def __init__(self, s: Settings = settings):
        self.token = s.expo_access_token

    @staticmethod
    def payload(msg: OutgoingMessage) -> dict:
        """Title, text and, when the message has one, the web link it points to; the app opens the matching
        screen (docs/adr/0024). Links hold no personal data."""
        data = {"event": msg.event_key}  # e.g. "booking.requested": the app opens the owner inbox
        link = msg.variables.get("link")
        if isinstance(link, str) and link.startswith(("https://", "http://", "/")):
            data["url"] = link
        return {"to": msg.to, "title": msg.subject or "NivasGo", "body": msg.text, "sound": "default", "data": data}

    def send(self, msg: OutgoingMessage) -> str:
        data = json.dumps(self.payload(msg)).encode()
        headers = {"Content-Type": "application/json"}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        req = urllib.request.Request(self.URL, data=data, method="POST", headers=headers)
        with urllib.request.urlopen(req, timeout=10) as resp:
            ticket = json.loads(resp.read())["data"]
        if ticket.get("status") == "error":
            if (ticket.get("details") or {}).get("error") == "DeviceNotRegistered":
                raise PushTokenGone()
            raise RuntimeError(f"expo push error: {ticket.get('details', {}).get('error', 'unknown')}")
        return ticket["id"]


def build_adapters(s: Settings = settings) -> dict[str, Adapter]:
    log_adapter = LogAdapter(s)
    providers: dict[str, SmsProvider] = {
        "msg91": Msg91Provider(s.msg91_auth_key, json.loads(s.msg91_template_map or "{}")),
        "gupshup": GupshupProvider(s.gupshup_user_id, s.gupshup_password),
    }
    sms = (log_adapter if s.sms_adapter == "log"
           else MailpitInboxAdapter(s, "sms") if s.sms_adapter == "mailpit"
           else SmsDltAdapter(providers.get(s.sms_adapter, UnconfiguredSmsProvider()), s))
    whatsapp = (log_adapter if s.whatsapp_adapter == "log"
                else MailpitInboxAdapter(s, "whatsapp") if s.whatsapp_adapter == "mailpit"
                else WhatsAppCloudAdapter(s))
    email = {"log": log_adapter, "smtp": SmtpEmailAdapter(s)}.get(s.email_adapter) or SesEmailAdapter(s)
    push = log_adapter if s.push_adapter == "log" else ExpoPushAdapter(s)
    if s.allowlist_active:
        sms = AllowlistAdapter(sms, s.notify_allowlist_phones)
        whatsapp = AllowlistAdapter(whatsapp, s.notify_allowlist_phones)
        email = AllowlistAdapter(email, s.notify_allowlist_emails, emails=True)
        push = AllowlistAdapter(None, ())
    return {"sms_dlt": sms, "whatsapp": whatsapp, "email_ses": email, "push_expo": push}
