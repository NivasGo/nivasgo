"""Template catalog: every message NivasGo can send, per event, channel and language.

`sync_templates()` upserts this catalog into `notification_templates` (seed, tests and deploys run
it). Provider IDs starting with PLACEHOLDER must be replaced with the real DLT template id /
WhatsApp template name before that channel is enabled in production; override them per
environment with NOTIFICATION_PROVIDER_IDS (JSON: {"auth.otp/sms_dlt/en": "1107170000000012345"}).

Bodies are the reference copy of the approved text, with {variable} placeholders. For SMS the text
must match the DLT-registered template exactly (DLT writes variables as {#var#}; the adapter maps
our ordered variables onto them). Telugu copy needs native review (packages/i18n/REVIEW-te.md).
"""
import json
import os
from dataclasses import dataclass

import psycopg

PLACEHOLDER = "PLACEHOLDER"


@dataclass(frozen=True)
class TemplateDef:
    event_key: str
    channel: str
    language: str
    body: str
    category: str
    variables: tuple[str, ...] = ()
    provider_template_id: str | None = None
    kind: str = "template"
    subject: str | None = None
    priority: str = "normal"
    sensitive: bool = False


OTP_EN = "{code} is your NivasGo login code. It expires in 5 minutes. Do not share it with anyone."
OTP_TE = "{code} మీ NivasGo లాగిన్ కోడ్. ఇది 5 నిమిషాల్లో గడువు ముగుస్తుంది. దీన్ని ఎవరితోనూ పంచుకోవద్దు."
# WhatsApp authentication templates have fixed, Meta-supplied wording.
WA_OTP_EN = "{code} is your verification code. For your security, do not share this code."
WA_OTP_TE = "{code} మీ ధృవీకరణ కోడ్. మీ భద్రత కోసం, ఈ కోడ్‌ను ఎవరితోనూ పంచుకోవద్దు."

CATALOG: list[TemplateDef] = [
    # --- security: OTP login (SMS first, WhatsApp fallback). Urgent; never deferred by quiet hours.
    TemplateDef("auth.otp", "sms_dlt", "en", OTP_EN, "security", ("code",),
                f"{PLACEHOLDER}-DLT-OTP-EN", priority="urgent", sensitive=True),
    TemplateDef("auth.otp", "sms_dlt", "te", OTP_TE, "security", ("code",),
                f"{PLACEHOLDER}-DLT-OTP-TE", priority="urgent", sensitive=True),
    TemplateDef("auth.otp", "whatsapp", "en", WA_OTP_EN, "security", ("code",),
                f"{PLACEHOLDER}_nivasgo_login_otp", priority="urgent", sensitive=True),
    TemplateDef("auth.otp", "whatsapp", "te", WA_OTP_TE, "security", ("code",),
                f"{PLACEHOLDER}_nivasgo_login_otp", priority="urgent", sensitive=True),
    # --- owner operations over WhatsApp
    # Bot replies are sent inside the 24h customer-service window, where Meta allows free-form
    # text: registered as 'session' templates so they still go through the registry. Urgent: a reply
    # to a message the owner just sent must not wait for quiet hours (or the 24h window could close).
    TemplateDef("whatsapp.bot_reply", "whatsapp", "en", "{text}", "owner_ops", ("text",), kind="session",
                priority="urgent"),
    TemplateDef("whatsapp.bot_reply", "whatsapp", "te", "{text}", "owner_ops", ("text",), kind="session",
                priority="urgent"),
    TemplateDef("availability.weekly_check", "whatsapp", "en",
                "{property}: {beds} beds show as available. Reply 'yes' if that is correct.",
                "owner_ops", ("property", "beds"), f"{PLACEHOLDER}_availability_check_v1"),
    TemplateDef("availability.weekly_check", "whatsapp", "te",
                "{property}: {beds} బెడ్లు ఖాళీగా చూపిస్తున్నాయి. సరైతే 'అవును' అని పంపండి.",
                "owner_ops", ("property", "beds"), f"{PLACEHOLDER}_availability_check_v1"),
    # --- system: lets developers check the email path end to end (scripts/notify_test.py).
    TemplateDef("system.test_email", "email_ses", "en", "This is a test email from NivasGo ({env}).",
                "system", ("env",), subject="NivasGo test email"),
    TemplateDef("system.test_email", "email_ses", "te", "ఇది NivasGo నుండి పరీక్ష ఇమెయిల్ ({env}).",
                "system", ("env",), subject="NivasGo పరీక్ష ఇమెయిల్"),
]


def _overrides() -> dict[str, str]:
    raw = os.getenv("NOTIFICATION_PROVIDER_IDS", "")
    return json.loads(raw) if raw else {}


def sync_templates(conn: psycopg.Connection, catalog: list[TemplateDef] = CATALOG) -> int:
    """Idempotent upsert of the catalog (matched on event_key + channel + language)."""
    overrides = _overrides()
    changed = 0
    for t in catalog:
        provider_id = overrides.get(f"{t.event_key}/{t.channel}/{t.language}", t.provider_template_id)
        values = (provider_id, t.kind, t.subject, t.body, list(t.variables), t.priority, t.category, t.sensitive)
        cur = conn.execute(
            """UPDATE notification_templates
               SET provider_template_id = %s, kind = %s, subject = %s, body = %s, variables = %s,
                   priority = %s, category = %s, sensitive = %s, updated_at = now()
               WHERE event_key = %s AND channel = %s AND language = %s AND active""",
            (*values, t.event_key, t.channel, t.language))
        if cur.rowcount == 0:
            conn.execute(
                """INSERT INTO notification_templates (provider_template_id, kind, subject, body, variables,
                       priority, category, sensitive, event_key, channel, language)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                (*values, t.event_key, t.channel, t.language))
        changed += 1
    return changed
