"""Notifications: template registry, fallback, scrubbing, quiet hours, preferences, SES suppression,
dev mirror only in development, DLT and WhatsApp payloads."""
import base64
import json
from datetime import UTC, datetime, time, timedelta

import psycopg
import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.x509.oid import NameOID
from psycopg.rows import dict_row

from app.config import Settings, settings
from app.notifications import notify, sns
from app.notifications.adapters import LogAdapter, OutgoingMessage, SmsDltAdapter, WhatsAppCloudAdapter, build_adapters
from app.notifications.service import (
    IST,
    TemplateMissing,
    TemplateVariablesMismatch,
    drain,
    email_hash,
    quiet_hours_end,
)
from app.routers import webhooks_ses
from tests.conftest import TEST_DSN, make_user

PHONE = "+919000412345"


@pytest.fixture()
def conn(db):
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        yield c


class Recorder:
    def __init__(self, fail=False):
        self.sent, self.fail = [], fail

    def send(self, msg):
        if self.fail:
            raise RuntimeError("provider down")
        self.sent.append(msg)
        return f"id-{len(self.sent)}"


def test_missing_template_fails_loudly(conn):
    with pytest.raises(TemplateMissing):
        notify(conn, event_key="booking.nonexistent", channels=["sms_dlt"], language="en", variables={},
               to_phone=PHONE)
    with pytest.raises(TemplateVariablesMismatch):
        notify(conn, event_key="auth.otp", channels=["sms_dlt"], language="en", variables={"otp": "1"},
               to_phone=PHONE)
    assert conn.execute("SELECT count(*) AS n FROM notifications_outbox").fetchone()["n"] == 0


def test_sms_can_never_be_free_text(conn):
    for kind, provider in (("template", None), ("session", "X")):
        with pytest.raises(psycopg.errors.CheckViolation):
            with conn.transaction():
                conn.execute("""INSERT INTO notification_templates (event_key, channel, language, kind,
                                    provider_template_id, body, category) VALUES
                                ('x.y', 'sms_dlt', 'en', %s, %s, 'hi', 'system')""", (kind, provider))
    placeholder = OutgoingMessage("sms_dlt", PHONE, "en", "auth.otp", "PLACEHOLDER-DLT", "template", None,
                                  "123456 is your code", ["123456"], {"code": "123456"}, True)
    with pytest.raises(RuntimeError, match="placeholder"):
        SmsDltAdapter(Recorder()).send(placeholder)


def test_dlt_request_carries_entity_header_template_and_variables():
    captured = []

    class Provider:
        def send_dlt(self, req):
            captured.append(req)
            return "gw-1"

    s = Settings(dlt_entity_id="1201160000000012345", sms_sender_header="NIVSGO")
    msg = OutgoingMessage("sms_dlt", PHONE, "te", "auth.otp", "1207170000000099999", "template", None, "x",
                          ["482913"], {"code": "482913"}, True)
    assert SmsDltAdapter(Provider(), s).send(msg) == "gw-1"
    req = captured[0]
    assert (req.dlt_entity_id, req.sender_header, req.dlt_template_id, req.values, req.unicode) == \
        ("1201160000000012345", "NIVSGO", "1207170000000099999", ["482913"], True)


def test_whatsapp_template_payload_has_positional_parameters():
    msg = OutgoingMessage("whatsapp", PHONE, "te", "availability.weekly_check", "availability_check_v1",
                          "template", None, "x", ["Sri Sai PG", "3"], {}, False)
    payload = WhatsAppCloudAdapter(Settings(wa_phone_number_id="1")).payload(msg)
    assert payload["template"]["name"] == "availability_check_v1"
    assert payload["template"]["language"] == {"code": "te"}
    assert [p["text"] for p in payload["template"]["components"][0]["parameters"]] == ["Sri Sai PG", "3"]


def test_sms_failure_falls_back_to_whatsapp_and_otp_is_scrubbed(conn):
    notify(conn, event_key="auth.otp", channels=["sms_dlt", "whatsapp"], language="en",
           variables={"code": "246810"}, to_phone=PHONE)
    sms_down, whatsapp = Recorder(fail=True), Recorder()
    adapters = {"sms_dlt": sms_down, "whatsapp": whatsapp}
    for _ in range(3):  # urgent: 2 attempts with a 2-second backoff, then fallback
        drain(conn, adapters)
        conn.execute("UPDATE notifications_outbox SET not_before = now() WHERE status = 'pending'")
    drain(conn, adapters)
    rows = conn.execute("SELECT channel::text, status, variables, fallback_of FROM notifications_outbox "
                        "ORDER BY id").fetchall()
    assert [(r["channel"], r["status"]) for r in rows] == [("sms_dlt", "failed"), ("whatsapp", "sent")]
    assert whatsapp.sent[0].values == ["246810"]
    assert all(r["variables"] == {"code": "[scrubbed]"} for r in rows)  # no OTP left at rest


def test_quiet_hours_defer_normal_messages_but_not_urgent(conn, db):
    user = make_user(db, PHONE, "Owner")
    late = datetime(2026, 12, 1, 22, 30, tzinfo=IST)
    notify(conn, event_key="availability.weekly_check", channels=["whatsapp"], language="en",
           variables={"property": "P", "beds": 2}, to_phone=PHONE, user_id=user["id"], now=late)
    notify(conn, event_key="auth.otp", channels=["sms_dlt"], language="en", variables={"code": "1"},
           to_phone=PHONE, user_id=user["id"], now=late)
    rows = {r["event_key"]: r["not_before"]
            for r in conn.execute("SELECT event_key, not_before FROM notifications_outbox")}
    assert rows["availability.weekly_check"] == datetime(2026, 12, 2, 8, 0, tzinfo=IST)
    assert rows["auth.otp"] == late
    assert quiet_hours_end(datetime(2026, 12, 2, 7, 59, tzinfo=IST), time(21), time(8)) is not None
    assert quiet_hours_end(datetime(2026, 12, 2, 8, 0, tzinfo=IST), time(21), time(8)) is None


def test_deadline_messages_skip_quiet_hours(conn, db):
    """A request at 2:30 AM reaches the owner at once (their reply window is running), and an acceptance at
    10 PM reaches the tenant at once (the hold is running): quiet hours must not eat into either."""
    user = make_user(db, PHONE, "Owner")
    night = datetime(2026, 12, 6, 2, 30, tzinfo=IST)
    notify(conn, event_key="booking.requested", channels=["sms_dlt", "whatsapp"], language="en",
           variables={"property": "P", "name": "Priya", "room": "2 sharing", "move_in": "Mon, 7 Dec",
                      "_accept": "a", "_decline": "d", "link": "l"}, to_phone=PHONE, user_id=user["id"], now=night)
    notify(conn, event_key="visit.requested", channels=["sms_dlt"], language="en",
           variables={"property": "P", "name": "Priya", "when": "Mon, 7 Dec, 6:00 PM"},
           to_phone=PHONE, user_id=user["id"], now=night)
    notify(conn, event_key="booking.accepted", channels=["sms_dlt"], language="te",
           variables={"property": "P", "amount": "₹2,000", "pay_by": "Sun, 6 Dec, 2:30 AM", "link": "l"},
           to_phone=PHONE, user_id=user["id"], now=night)
    notify(conn, event_key="booking.declined", channels=["sms_dlt"], language="en",
           variables={"property": "P", "reason": "Full", "link": "l"}, to_phone=PHONE, user_id=user["id"], now=night)
    rows = {r["event_key"]: r for r in conn.execute(
        "SELECT event_key, not_before, priority, max_attempts FROM notifications_outbox")}
    for key in ("booking.requested", "visit.requested", "booking.accepted"):
        assert rows[key]["not_before"] == night, key
        assert (rows[key]["priority"], rows[key]["max_attempts"]) == ("normal", 5), key  # retries unchanged
    assert rows["booking.declined"]["not_before"] == datetime(2026, 12, 6, 8, 0, tzinfo=IST)  # no clock: waits


def test_preferences_mute_categories_but_never_security(conn, db, client):
    user = make_user(db, PHONE, "Owner")
    r = client.put("/v1/me/notification-settings", headers=user["h"], json={
        "quiet_hours_enabled": False, "quiet_hours_start": "21:00:00", "quiet_hours_end": "08:00:00",
        "preferences": [{"category": "owner_ops", "channel": "whatsapp", "enabled": False}]})
    assert r.status_code == 200 and r.json()["preferences"][0]["enabled"] is False
    assert notify(conn, event_key="availability.weekly_check", channels=["whatsapp"], language="en",
                  variables={"property": "P", "beds": 2}, to_phone=PHONE, user_id=user["id"]) == []
    assert notify(conn, event_key="auth.otp", channels=["whatsapp"], language="en",
                  variables={"code": "1"}, to_phone=PHONE, user_id=user["id"])
    bad = client.put("/v1/me/notification-settings", headers=user["h"], json={
        "quiet_hours_enabled": True, "quiet_hours_start": "21:00:00", "quiet_hours_end": "08:00:00",
        "preferences": [{"category": "security", "channel": "sms_dlt", "enabled": False}]})
    assert bad.status_code == 422


def test_dev_mirror_to_mailpit_only_in_development():
    msg = OutgoingMessage("sms_dlt", PHONE, "en", "auth.otp", "X", "template", None, "135790 is your code",
                          ["135790"], {"code": "135790"}, True)
    for env, expected in (("development", 1), ("test", 0), ("staging", 0), ("production", 0)):
        mirrored: list = []
        LogAdapter(Settings(app_env=env), mailpit_sink=lambda *a, sink=mirrored, **k: sink.append(a)).send(msg)
        assert len(mirrored) == expected, env
    assert Settings(app_env="production").dev_mirror_to_mailpit is False


def test_production_refuses_dev_adapters_and_secrets():
    from app.config import check_production_settings

    problems = check_production_settings(Settings(app_env="production"))
    assert any("APP_SECRET" in p for p in problems) and any("adapters" in p for p in problems)
    adapters = build_adapters(Settings(app_env="test"))
    assert set(adapters) == {"sms_dlt", "whatsapp", "email_ses", "push_expo"}


# --- SES bounce/complaint webhook ------------------------------------------------------------------
@pytest.fixture()
def sns_signer(monkeypatch):
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "sns.amazonaws.com")])
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
            .serial_number(1).not_valid_before(datetime.now(UTC) - timedelta(days=1))
            .not_valid_after(datetime.now(UTC) + timedelta(days=1)).sign(key, hashes.SHA256()))
    pem = cert.public_bytes(serialization.Encoding.PEM)
    monkeypatch.setattr(webhooks_ses, "fetch_cert", lambda url: pem)
    monkeypatch.setattr(settings, "ses_sns_topic_arns", "arn:aws:sns:ap-south-1:123456789012:ses-events")

    def sign(msg: dict) -> dict:
        msg = msg | {"SignatureVersion": "2",
                     "SigningCertURL": "https://sns.ap-south-1.amazonaws.com/SimpleNotificationService-x.pem"}
        sig = key.sign(sns.string_to_sign(msg), padding.PKCS1v15(), hashes.SHA256())
        return msg | {"Signature": base64.b64encode(sig).decode()}
    return sign


def _bounce(address):
    return {"Type": "Notification", "MessageId": "m1", "Timestamp": "2026-12-01T00:00:00Z",
            "TopicArn": "arn:aws:sns:ap-south-1:123456789012:ses-events",
            "Message": json.dumps({"notificationType": "Bounce", "bounce": {
                "bounceType": "Permanent", "bouncedRecipients": [{"emailAddress": address}]}})}


def test_ses_bounce_suppresses_address(client, conn, sns_signer):
    r = client.post("/webhooks/ses", content=json.dumps(sns_signer(_bounce("Bad@Example.com"))))
    assert r.status_code == 200 and r.json() == {"status": "processed", "suppressed": 1}
    stored = conn.execute("SELECT address_hash, reason FROM email_suppressions").fetchone()
    assert stored == {"address_hash": email_hash("bad@example.com"), "reason": "bounce"}  # hashed, not clear
    notify(conn, event_key="system.test_email", channels=["email_ses"], language="en", variables={"env": "t"},
           to_email="bad@example.com")
    assert conn.execute("SELECT status FROM notifications_outbox").fetchone()["status"] == "suppressed"


def test_ses_webhook_rejects_bad_signatures_and_untrusted_certs(client, sns_signer):
    signed = sns_signer(_bounce("a@example.com"))
    tampered = signed | {"Message": signed["Message"].replace("Permanent", "Transient")}
    assert client.post("/webhooks/ses", content=json.dumps(tampered)).status_code == 401
    evil = signed | {"SigningCertURL": "https://evil.example.com/cert.pem"}
    assert client.post("/webhooks/ses", content=json.dumps(evil)).status_code == 401
    other_topic = sns_signer(_bounce("a@example.com") | {"TopicArn": "arn:aws:sns:ap-south-1:1:other"})
    assert client.post("/webhooks/ses", content=json.dumps(other_topic)).status_code == 403


def _ses_event(kind, message_id):
    return {"Type": "Notification", "MessageId": f"sns-{kind}", "Timestamp": "2026-12-19T00:00:00Z",
            "TopicArn": "arn:aws:sns:ap-south-1:123456789012:ses-events",
            "Message": json.dumps({"eventType": kind, "mail": {"messageId": message_id}})}


def _sent_email(conn, message_id):
    notify(conn, event_key="system.test_email", channels=["email_ses"], language="en", variables={"env": "t"},
           to_email="someone@example.com")
    conn.execute("UPDATE notifications_outbox SET status = 'sent', provider_message_id = %s", (message_id,))
    conn.commit()


def test_ses_delivery_events_are_stored_on_the_email_and_a_late_send_does_not_undo_delivery(
        client, conn, sns_signer):
    _sent_email(conn, "ses-1")
    for kind in ("Delivery", "Send"):  # SNS may deliver them out of order
        r = client.post("/webhooks/ses", content=json.dumps(sns_signer(_ses_event(kind, "ses-1"))))
        assert r.status_code == 200 and r.json()["status"] == "processed"
    row = conn.execute("SELECT status, delivery_event, delivery_event_at FROM notifications_outbox").fetchone()
    assert row["status"] == "sent" and row["delivery_event"] == "Delivery" and row["delivery_event_at"]


def test_an_ses_bounce_or_reject_marks_the_email_failed_and_counts_on_the_integrations_page(
        client, conn, sns_signer):
    _sent_email(conn, "ses-2")
    before = conn.execute("SELECT count(*) AS n FROM integration_events WHERE service = 'email' AND NOT ok"
                          ).fetchone()["n"]
    r = client.post("/webhooks/ses", content=json.dumps(sns_signer(_ses_event("Reject", "ses-2"))))
    assert r.status_code == 200
    row = conn.execute("SELECT status, delivery_event, last_error FROM notifications_outbox").fetchone()
    assert row == {"status": "failed", "delivery_event": "Reject", "last_error": "SesEvent: Reject"}
    after = conn.execute("SELECT count(*) AS n FROM integration_events WHERE service = 'email' AND NOT ok"
                         ).fetchone()["n"]
    assert after == before + 1
    # An event for a message we never sent changes nothing.
    r = client.post("/webhooks/ses", content=json.dumps(sns_signer(_ses_event("Delivery", "unknown"))))
    assert r.status_code == 200


def test_every_email_template_renders_subject_and_body_without_placeholders():
    """Each email (and any template with a subject) fills every {variable} in its subject and body."""
    from app.notifications.catalog import CATALOG
    from app.notifications.service import render

    with_subject = [t for t in CATALOG if t.channel == "email_ses" or t.subject]
    assert len(with_subject) > 20  # the walk found the catalog (rule 25)
    for t in with_subject:
        sample = {v: f"x{i}" for i, v in enumerate(t.variables)}
        name = f"{t.event_key}/{t.channel}/{t.language}"
        assert "{" not in render(t.subject or "", sample), f"{name} subject keeps a placeholder"
        assert "{" not in render(t.body, sample), f"{name} body keeps a placeholder"


def test_drain_greets_by_name_except_in_a_verify_link(conn, db):
    """The account's first name greets the reader, but never in a verify link: that address is not proven yet."""
    u = make_user(db, "+919000300088", "Priya Reddy", [("tenant", None)])
    for event, variables in (("account.verify_email", {"link": "https://x/v"}),
                             ("account.password_reset", {"link": "https://x/r"})):
        notify(conn, event_key=event, channels=["email_ses"], language="en", variables=variables,
               to_email="someone@example.com", user_id=u["id"])
    conn.execute("UPDATE notifications_outbox SET not_before = now()")
    mail = Recorder()
    drain(conn, {"email_ses": mail})
    texts = {m.event_key: m.text for m in mail.sent}
    assert texts["account.verify_email"].startswith("Hi,\n") and "Priya" not in texts["account.verify_email"]
    assert texts["account.password_reset"].startswith("Hi Priya,\n")


def test_drain_fills_email_subject_variables(conn):
    notify(conn, event_key="billing.invoice_due", channels=["email_ses"], language="en",
           variables={"number": "NG-INV-0042", "amount": "₹599", "date": "Wed, 9 Dec", "link": "https://x/b"},
           to_email="owner@example.com")
    notify(conn, event_key="billing.free_ending", channels=["email_ses"], language="te",
           variables={"plan": "Pro", "date": "Wed, 9 Dec", "amount": "₹599", "link": "https://x/b"},
           to_email="owner@example.com")
    conn.execute("UPDATE notifications_outbox SET not_before = now()")  # now() is the transaction's start
    mail = Recorder()
    assert drain(conn, {"email_ses": mail}) == 2
    subjects = [m.subject for m in mail.sent]
    assert subjects[0] == "Bill NG-INV-0042 is due"  # an email needs no SMS-style "NivasGo:"
    assert "Wed, 9 Dec" in subjects[1]
    assert all("{" not in s for s in subjects)


# --- QA "log + allowlist" mode (docs/adr/0033) ---------------------------------------------------------------
def _msg(channel, to):
    return OutgoingMessage(channel, to, "en", "auth.otp", None, "session", "Hi", "hello", [], {}, False)


def test_allowlist_mode_sends_only_to_allowlisted_recipients_and_logs_the_rest(caplog):
    from app.notifications.adapters import AllowlistAdapter

    sms, mail = Recorder(), Recorder()
    s = Settings(app_env="staging", notify_allowlist_mode="on", sms_adapter="log", email_adapter="log",
                 notify_allowlist_phones=("+919000412345",), notify_allowlist_emails=("tester@example.com",))
    assert s.allowlist_active
    adapters = {"sms_dlt": AllowlistAdapter(sms, s.notify_allowlist_phones),
                "email_ses": AllowlistAdapter(mail, s.notify_allowlist_emails, emails=True)}
    with caplog.at_level("INFO"):
        adapters["sms_dlt"].send(_msg("sms_dlt", "+91 90004 12345"))
        skipped = adapters["sms_dlt"].send(_msg("sms_dlt", "+919000543210"))
        adapters["email_ses"].send(_msg("email_ses", "Tester@Example.com"))
        adapters["email_ses"].send(_msg("email_ses", "stranger@example.com"))
    assert len(sms.sent) == 1 and len(mail.sent) == 1
    assert skipped.startswith("allowlist-skipped-")
    text = caplog.text
    assert "not on the allowlist" in text and "+919000543210" not in text and "stranger@example.com" not in text


def test_allowlist_mode_is_ignored_outside_staging_and_wraps_every_channel_in_qa():
    for env in ("production", "development", "test"):
        assert not Settings(app_env=env, notify_allowlist_mode="on").allowlist_active
    qa = Settings(app_env="staging", notify_allowlist_mode="on", sms_adapter="log", email_adapter="log",
                  whatsapp_adapter="log", push_adapter="log")
    assert {type(a).__name__ for a in build_adapters(qa).values()} == {"AllowlistAdapter"}
    off = Settings(app_env="staging", sms_adapter="log", email_adapter="log", whatsapp_adapter="log")
    assert "AllowlistAdapter" not in {type(a).__name__ for a in build_adapters(off).values()}


def test_ses_region_defaults_to_hyderabad(monkeypatch):
    monkeypatch.delenv("SES_REGION", raising=False)
    assert Settings().ses_region == "ap-south-2"


def test_hindi_message_uses_the_hindi_row_and_falls_back_to_english_when_a_channel_has_none(conn):
    # Email has a Hindi row: the message is queued in Hindi.
    notify(conn, event_key="account.password_reset", channels=["email_ses"], language="hi",
           variables={"link": "https://x.test/r"}, to_email="a@example.com")
    # The SMS OTP has no Hindi row (DLT registration): the whole message goes out in English.
    notify(conn, event_key="auth.otp", channels=["sms_dlt", "whatsapp"], language="hi",
           variables={"code": "246810"}, to_phone=PHONE)
    rows = conn.execute("SELECT event_key, language FROM notifications_outbox ORDER BY id").fetchall()
    assert [(r["event_key"], r["language"]) for r in rows] == [("account.password_reset", "hi"), ("auth.otp", "en")]
    with pytest.raises(TemplateMissing):  # English is never a fallback for a missing English row
        notify(conn, event_key="booking.nonexistent", channels=["sms_dlt"], language="hi", variables={},
               to_phone=PHONE)


class SesRejects:
    """What boto3's ClientError looks like when SES sandbox refuses an unverified recipient."""

    def send(self, msg):
        exc = RuntimeError(f"Email address is not verified. The following identities failed the check in region "
                           f"AP-SOUTH-2: {msg.to}, +919000412345")
        exc.response = {"Error": {"Code": "MessageRejected", "Message": "Email address is not verified."}}
        raise exc


def test_a_failed_email_counts_on_the_integrations_page_with_the_ses_code_and_no_address(conn, db, client):
    """QA run 18 Dec: Integrations said '7 failed' next to 'Failures 0'. A message that finally fails now records
    one integration event with the provider's code; the stored error masks the address."""
    admin = make_user(db, "+919000412399", "Admin", [("platform_admin", None)], mfa=True)
    notify(conn, event_key="account.password_reset", channels=["email_ses"], language="en",
           variables={"link": "https://x/r"}, to_email="tester+owner@example.com")
    for _ in range(6):  # normal priority: 5 attempts, then failed
        conn.execute("UPDATE notifications_outbox SET not_before = now() WHERE status = 'pending'")
        conn.commit()
        drain(conn, {"email_ses": SesRejects()})
        conn.commit()
    row = conn.execute("SELECT status, last_error FROM notifications_outbox").fetchone()
    assert row["status"] == "failed"
    assert "MessageRejected" in row["last_error"]
    assert "tester" not in row["last_error"] and "9000412345" not in row["last_error"]
    email = next(s for s in client.get("/v1/admin/integrations", headers=admin["h"]).json() if s["service"] == "email")
    assert email["failed_24h"] == 1 and email["failures_24h"] == 1
    assert email["last_failure_code"] == "messagerejected"


def test_a_message_skipped_by_the_qa_allowlist_is_not_counted_as_delivered(conn, db, client):
    """QA allowlist mode marks a message to an address not on the list 'sent' without sending it."""
    from app.notifications.adapters import AllowlistAdapter
    admin = make_user(db, "+919000412398", "Admin", [("platform_admin", None)], mfa=True)
    for to in ("listed@example.com", "stranger@example.com"):
        notify(conn, event_key="account.password_reset", channels=["email_ses"], language="en",
               variables={"link": "https://x/r"}, to_email=to)
    conn.execute("UPDATE notifications_outbox SET not_before = now()")
    drain(conn, {"email_ses": AllowlistAdapter(Recorder(), ("listed@example.com",), emails=True)})
    conn.commit()
    email = next(s for s in client.get("/v1/admin/integrations", headers=admin["h"]).json() if s["service"] == "email")
    assert email["sent_24h"] == 1
