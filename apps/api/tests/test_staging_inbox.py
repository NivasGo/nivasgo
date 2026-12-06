"""SMS_ADAPTER / WHATSAPP_ADAPTER = "mailpit": the staging inbox. Development and staging only."""
import logging
from dataclasses import replace

import pytest

from app.config import check_startup_settings, settings
from app.notifications.adapters import MailpitInboxAdapter, OutgoingMessage, build_adapters, mask_phone

PHONE = "+919000441234"


def message(channel="sms_dlt", text="Your NivasGo code is 482913. It expires in 10 minutes."):
    return OutgoingMessage(channel=channel, to=PHONE, language="en", event_key="auth.otp",
                           provider_template_id="1107000000000000001", kind="template", subject=None,
                           text=text, values=["482913"], variables={"code": "482913"}, sensitive=True)


def test_mask_phone():
    assert mask_phone(PHONE) == "+91XXXXXX1234"
    assert "98765" not in mask_phone(PHONE)


@pytest.mark.parametrize("channel,label", [("sms", "SMS"), ("whatsapp", "WhatsApp")])
def test_delivers_each_message_as_an_email_with_a_masked_number(channel, label, caplog):
    sent = []
    s = replace(settings, app_env="staging")
    adapter = MailpitInboxAdapter(s, channel, sink=lambda _s, to, subject, body, sender=None: sent.append(
        (to, subject, body)) or "id-1")
    with caplog.at_level(logging.INFO):
        assert adapter.send(message()) == "id-1"
    to, subject, body = sent[0]
    assert to == "inbox@nivasgo.local"
    assert subject == f"{label} to +91XXXXXX1234: Your NivasGo code is 482913. It expires in 10 minutes."
    assert "482913" in body and PHONE not in subject + body
    assert "482913" not in caplog.text and PHONE not in caplog.text  # logs: metadata only


@pytest.mark.parametrize("env", ["production", "test"])
def test_adapter_refuses_outside_development_and_staging(env):
    adapter = MailpitInboxAdapter(replace(settings, app_env=env), "sms", sink=lambda *a, **k: "x")
    with pytest.raises(RuntimeError):
        adapter.send(message())


@pytest.mark.parametrize("field", ["sms_adapter", "whatsapp_adapter"])
def test_production_refuses_to_start_with_the_inbox(field):
    s = replace(settings, app_env="production", **{field: "mailpit"})
    assert any("'mailpit'" in p for p in check_startup_settings(s))
    assert any("'mailpit'" in p for p in check_startup_settings(replace(s, app_env="test")))
    for env in ("staging", "development"):
        assert not any("'mailpit'" in p for p in check_startup_settings(replace(s, app_env=env)))


def test_build_adapters_picks_the_inbox():
    adapters = build_adapters(replace(settings, app_env="staging", sms_adapter="mailpit", whatsapp_adapter="mailpit"))
    assert isinstance(adapters["sms_dlt"], MailpitInboxAdapter)
    assert isinstance(adapters["whatsapp"], MailpitInboxAdapter)
