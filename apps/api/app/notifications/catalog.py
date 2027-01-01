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
import re
from dataclasses import dataclass, replace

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


OTP_EN = "{code} is your NivasGo login code. It expires in 10 minutes. Do not share it with anyone."
OTP_TE = "{code} మీ NivasGo లాగిన్ కోడ్. ఇది 10 నిమిషాల్లో గడువు ముగుస్తుంది. దీన్ని ఎవరితోనూ పంచుకోవద్దు."
# Email: a link (never a code) to verify an address added to an account; password notices (docs/adr/0022).
ACCOUNT_EXISTS_EN = "Someone tried to sign up to NivasGo with this email. You already have an account. Log in or reset your password: {link}. If it wasn't you, ignore this email."
ACCOUNT_EXISTS_TE = "ఈ ఇమెయిల్‌తో ఎవరో NivasGoలో సైన్ అప్ చేయడానికి ప్రయత్నించారు. మీకు ఇప్పటికే ఖాతా ఉంది. లాగిన్ అవ్వండి లేదా మీ పాస్‌వర్డ్ రీసెట్ చేయండి: {link}. అది మీరు కాకపోతే ఈ ఇమెయిల్‌ను పట్టించుకోవద్దు."
PASSWORD_RESET_EN = "We got a request to reset your NivasGo password.\n\nThe button works once, for 30 minutes. If you didn't ask for this, ignore this email; your password stays the same.\n\n{link}"
PASSWORD_RESET_TE = "మీ NivasGo పాస్‌వర్డ్ రీసెట్ చేయమని మాకు అభ్యర్థన వచ్చింది.\n\nఈ బటన్ 30 నిమిషాల పాటు, ఒక్కసారి మాత్రమే పనిచేస్తుంది. మీరు అడగకపోతే ఈ ఇమెయిల్‌ను పట్టించుకోవద్దు; మీ పాస్‌వర్డ్ మారదు.\n\n{link}"
PASSWORD_CHANGED_EN = "NivasGo: The password on your account was changed and other devices were logged out. If you did not do this, reset it or contact NivasGo support at once."
PASSWORD_CHANGED_TE = "NivasGo: మీ ఖాతా పాస్‌వర్డ్ మార్చబడింది, ఇతర పరికరాల నుండి లాగ్ అవుట్ చేయబడింది. మీరు చేయకపోతే వెంటనే రీసెట్ చేయండి లేదా NivasGo సహాయాన్ని సంప్రదించండి."
LOGIN_COOLDOWN_EN = "There were 5 wrong passwords for your NivasGo account, so email login is paused for 15 minutes. If it wasn't you, reset your password: {link}"
LOGIN_COOLDOWN_TE = "మీ NivasGo ఖాతాకు 5 సార్లు తప్పు పాస్‌వర్డ్ నమోదైంది, కాబట్టి ఇమెయిల్ లాగిన్ 15 నిమిషాలు ఆపబడింది. అది మీరు కాకపోతే పాస్‌వర్డ్ రీసెట్ చేయండి: {link}"
VERIFY_EMAIL_EN = "Please confirm that this is your email address for NivasGo.\n\nThe button works once, for 24 hours. If you didn't sign up to NivasGo, ignore this email.\n\n{link}"
VERIFY_EMAIL_TE = "ఇది NivasGo కోసం మీ ఇమెయిల్ చిరునామా అని నిర్ధారించండి.\n\nఈ బటన్ 24 గంటల పాటు, ఒక్కసారి మాత్రమే పనిచేస్తుంది. మీరు NivasGoలో సైన్ అప్ చేయకపోతే, ఈ ఇమెయిల్‌ను పట్టించుకోవద్దు.\n\n{link}"
EMAIL_CHANGED_EN = "The email on your NivasGo account was changed. If you did not do this, contact NivasGo support at once."
EMAIL_CHANGED_TE = "మీ NivasGo ఖాతాలోని ఇమెయిల్ మార్చబడింది. మీరు చేయకపోతే వెంటనే NivasGo సహాయాన్ని సంప్రదించండి."
PHONE_CHANGED_EN = "NivasGo: The mobile number on your account was changed to one ending {last4}. If you did not do this, contact NivasGo support at once."
PHONE_CHANGED_TE = "NivasGo: మీ ఖాతాలోని మొబైల్ నంబర్ {last4}తో ముగిసే నంబర్‌కు మార్చబడింది. మీరు చేయకపోతే వెంటనే NivasGo సహాయాన్ని సంప్రదించండి."
# Guest requests (docs/adr/0036 §6): nothing reaches the owner until the guest opens this link.
GUEST_VISIT_EN = "Please confirm your visit request for {property}.\n\nThe owner sees it only after you confirm. The button works once, for 24 hours. If you didn't ask for this, ignore this email.\n\n{link}"
GUEST_VISIT_TE = "{property} సందర్శన అభ్యర్థనను నిర్ధారించండి.\n\nమీరు నిర్ధారించిన తర్వాతే యజమానికి కనిపిస్తుంది. ఈ బటన్ 24 గంటల పాటు, ఒక్కసారి మాత్రమే పనిచేస్తుంది. మీరు అడగకపోతే ఈ ఇమెయిల్‌ను పట్టించుకోవద్దు.\n\n{link}"
GUEST_BOOKING_EN = "Please confirm your request to book at {property}.\n\nThe owner sees it only after you confirm. The button works once, for 24 hours. If you didn't ask for this, ignore this email.\n\n{link}"
GUEST_BOOKING_TE = "{property}లో బుకింగ్ అభ్యర్థనను నిర్ధారించండి.\n\nమీరు నిర్ధారించిన తర్వాతే యజమానికి కనిపిస్తుంది. ఈ బటన్ 24 గంటల పాటు, ఒక్కసారి మాత్రమే పనిచేస్తుంది. మీరు అడగకపోతే ఈ ఇమెయిల్‌ను పట్టించుకోవద్దు.\n\n{link}"
# WhatsApp authentication templates have fixed, Meta-supplied wording.
PAYOUT_CONFIRM_EN = "Please confirm the change of the bank account your online payments are paid to (new account ending {bank}).\n\nOpen the button on a device where you are logged in to NivasGo as yourself. It works once, for 30 minutes. Your current account stays until you confirm. Didn't expect this? Don't open it, and call NivasGo support.\n\n{link}"
PAYOUT_CONFIRM_TE = "మీ ఆన్‌లైన్ చెల్లింపులు జమ అయ్యే బ్యాంక్ ఖాతా మార్పును నిర్ధారించండి (కొత్త ఖాతా చివరి అంకెలు {bank}).\n\nమీరు NivasGoలో లాగిన్ అయిన పరికరంలో ఈ బటన్ తెరవండి. ఇది 30 నిమిషాల పాటు, ఒక్కసారి మాత్రమే పనిచేస్తుంది. మీరు నిర్ధారించే వరకు ప్రస్తుత ఖాతానే ఉంటుంది. ఇది మీరు ఊహించలేదా? దీన్ని తెరవకండి, NivasGo సపోర్ట్‌కు కాల్ చేయండి.\n\n{link}"

WA_OTP_EN = "{code} is your verification code. For your security, do not share this code."
WA_OTP_TE = "{code} మీ ధృవీకరణ కోడ్. మీ భద్రత కోసం, ఈ కోడ్‌ను ఎవరితోనూ పంచుకోవద్దు."

# Availability freshness reminders to owners (jobs/vacancy_ping.py). Telugu as one line each, so REVIEW-te.md lists all of it.
AVAILABILITY_OUT_OF_DATE_TE = "{property}: బెడ్లు చివరిగా {days} రోజుల క్రితం నిర్ధారించారు, అందుకే వెతుకుతున్నవారికి 'ఖాళీల సమాచారం పాతదై ఉండవచ్చు' అని కనిపిస్తోంది, త్వరలో మీ లిస్టింగ్ సెర్చ్ నుండి తొలగిపోతుంది. {beds} బెడ్లు ఇంకా ఖాళీగా ఉంటే 'అవును' అని పంపండి, లేదా NivasGoలో మార్చండి."
AVAILABILITY_HIDDEN_TE = "{property}: బెడ్లు చివరిగా {days} రోజుల క్రితం నిర్ధారించారు, అందుకే మీ లిస్టింగ్ సెర్చ్ ఫలితాల్లో కనిపించడం లేదు. {beds} బెడ్లు ఇంకా ఖాళీగా ఉంటే, మళ్లీ కనిపించేలా 'అవును' అని పంపండి, లేదా NivasGoలో మార్చండి."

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
    TemplateDef("account.exists", "email_ses", "en", ACCOUNT_EXISTS_EN, "security", ("link",),
                subject="You already have a NivasGo account", priority="urgent"),
    TemplateDef("account.exists", "email_ses", "te", ACCOUNT_EXISTS_TE, "security", ("link",),
                subject="మీకు ఇప్పటికే NivasGo ఖాతా ఉంది", priority="urgent"),
    TemplateDef("account.password_reset", "email_ses", "en", PASSWORD_RESET_EN, "security", ("link",),
                subject="Reset your NivasGo password", priority="urgent", sensitive=True),
    TemplateDef("account.password_reset", "email_ses", "te", PASSWORD_RESET_TE, "security", ("link",),
                subject="మీ NivasGo పాస్‌వర్డ్ రీసెట్ చేయండి", priority="urgent", sensitive=True),
    TemplateDef("account.login_cooldown", "email_ses", "en", LOGIN_COOLDOWN_EN, "security", ("link",),
                subject="Email login paused for 15 minutes", priority="urgent"),
    TemplateDef("account.login_cooldown", "email_ses", "te", LOGIN_COOLDOWN_TE, "security", ("link",),
                subject="ఇమెయిల్ లాగిన్ 15 నిమిషాలు ఆపబడింది", priority="urgent"),
    TemplateDef("account.verify_email", "email_ses", "en", VERIFY_EMAIL_EN, "security", ("link",),
                subject="Verify your email for NivasGo", priority="urgent", sensitive=True),
    TemplateDef("account.verify_email", "email_ses", "te", VERIFY_EMAIL_TE, "security", ("link",),
                subject="NivasGo కోసం మీ ఇమెయిల్‌ను ధృవీకరించండి", priority="urgent", sensitive=True),
    TemplateDef("guest.visit_confirm", "email_ses", "en", GUEST_VISIT_EN, "security", ("property", "link"),
                subject="Confirm your visit request", priority="urgent", sensitive=True),
    TemplateDef("guest.visit_confirm", "email_ses", "te", GUEST_VISIT_TE, "security", ("property", "link"),
                subject="మీ సందర్శన అభ్యర్థనను నిర్ధారించండి", priority="urgent", sensitive=True),
    TemplateDef("guest.booking_confirm", "email_ses", "en", GUEST_BOOKING_EN, "security", ("property", "link"),
                subject="Confirm your request to book", priority="urgent", sensitive=True),
    TemplateDef("guest.booking_confirm", "email_ses", "te", GUEST_BOOKING_TE, "security", ("property", "link"),
                subject="బుక్ చేయడానికి మీ అభ్యర్థనను నిర్ధారించండి", priority="urgent", sensitive=True),
    TemplateDef("payment_account.confirm_link", "email_ses", "en", PAYOUT_CONFIRM_EN, "security", ("bank", "link"),
                subject="Confirm the change of your payout account", priority="urgent", sensitive=True),
    TemplateDef("payment_account.confirm_link", "email_ses", "te", PAYOUT_CONFIRM_TE, "security", ("bank", "link"),
                subject="మీ పేఅవుట్ ఖాతా మార్పును నిర్ధారించండి", priority="urgent", sensitive=True),
    # Sent to the OLD address or number after a change, so a takeover does not go unnoticed.
    TemplateDef("account.email_changed", "email_ses", "en", EMAIL_CHANGED_EN, "security", (),
                subject="Your NivasGo email was changed", priority="urgent"),
    TemplateDef("account.email_changed", "email_ses", "te", EMAIL_CHANGED_TE, "security", (),
                subject="మీ NivasGo ఇమెయిల్ మార్చబడింది", priority="urgent"),
    TemplateDef("account.password_changed", "sms_dlt", "en", PASSWORD_CHANGED_EN, "security", (),
                f"{PLACEHOLDER}-DLT-PASSWORD-CHANGED-EN", priority="urgent"),
    TemplateDef("account.password_changed", "whatsapp", "en", PASSWORD_CHANGED_EN, "security", (),
                f"{PLACEHOLDER}_account_password_changed_v1", priority="urgent"),
    TemplateDef("account.password_changed", "email_ses", "en", PASSWORD_CHANGED_EN, "security", (),
                subject="Your NivasGo password was changed", priority="urgent"),
    TemplateDef("account.password_changed", "sms_dlt", "te", PASSWORD_CHANGED_TE, "security", (),
                f"{PLACEHOLDER}-DLT-PASSWORD-CHANGED-TE", priority="urgent"),
    TemplateDef("account.password_changed", "whatsapp", "te", PASSWORD_CHANGED_TE, "security", (),
                f"{PLACEHOLDER}_account_password_changed_v1", priority="urgent"),
    TemplateDef("account.password_changed", "email_ses", "te", PASSWORD_CHANGED_TE, "security", (),
                subject="మీ NivasGo పాస్‌వర్డ్ మార్చబడింది", priority="urgent"),
    TemplateDef("account.phone_changed", "email_ses", "en", PHONE_CHANGED_EN, "security", ("last4",),
                subject="The mobile number on your NivasGo account was changed", priority="urgent"),
    TemplateDef("account.phone_changed", "email_ses", "te", PHONE_CHANGED_TE, "security", ("last4",),
                subject="మీ NivasGo ఖాతాలోని మొబైల్ నంబర్ మార్చబడింది", priority="urgent"),
    TemplateDef("account.phone_changed", "sms_dlt", "en", PHONE_CHANGED_EN, "security", ("last4",),
                f"{PLACEHOLDER}-DLT-PHONE-CHANGED-EN", priority="urgent"),
    TemplateDef("account.phone_changed", "sms_dlt", "te", PHONE_CHANGED_TE, "security", ("last4",),
                f"{PLACEHOLDER}-DLT-PHONE-CHANGED-TE", priority="urgent"),
    TemplateDef("account.phone_changed", "whatsapp", "en", PHONE_CHANGED_EN, "security", ("last4",),
                f"{PLACEHOLDER}_account_phone_changed_v1", priority="urgent"),
    TemplateDef("account.phone_changed", "whatsapp", "te", PHONE_CHANGED_TE, "security", ("last4",),
                f"{PLACEHOLDER}_account_phone_changed_v1", priority="urgent"),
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
    # Not confirmed for VACANCY_FRESH_DAYS (7)+: people searching see "Availability may be out of date"; the
    # listing leaves search at VACANCY_HIDE_DAYS (14). v2: the v1 text said it was already hidden at 7 days.
    TemplateDef("availability.out_of_date", "whatsapp", "en",
                "{property}: beds were last confirmed {days} days ago, so people searching see 'Availability may "
                "be out of date' and the listing will soon leave search. Reply 'yes' if {beds} beds are still "
                "available, or update them in NivasGo.",
                "owner_ops", ("property", "days", "beds"), f"{PLACEHOLDER}_availability_out_of_date_v2"),
    TemplateDef("availability.out_of_date", "whatsapp", "te", AVAILABILITY_OUT_OF_DATE_TE,
                "owner_ops", ("property", "days", "beds"), f"{PLACEHOLDER}_availability_out_of_date_v2"),
    # Not confirmed for VACANCY_HIDE_DAYS (14)+ (or never): the listing is out of search until someone confirms.
    TemplateDef("availability.hidden", "whatsapp", "en",
                "{property}: beds were last confirmed {days} days ago, so the listing is no longer in search "
                "results. Reply 'yes' if {beds} beds are still available to bring it back, or update them in "
                "NivasGo.",
                "owner_ops", ("property", "days", "beds"), f"{PLACEHOLDER}_availability_hidden_v1"),
    TemplateDef("availability.hidden", "whatsapp", "te", AVAILABILITY_HIDDEN_TE,
                "owner_ops", ("property", "days", "beds"), f"{PLACEHOLDER}_availability_hidden_v1"),
    # --- support (Contact us, grievance form): the ticket number to quote. Sent to the contact the person gave.
    TemplateDef("support.ack", "email_ses", "en",
                "We got your message. Your ticket number is {ref}. We will reply to this email; quote the number "
                "if you write again.", "support", ("ref",), subject="We got your message (NivasGo)"),
    TemplateDef("support.ack", "email_ses", "te",
                "మీ సందేశం మాకు అందింది. మీ టికెట్ నంబర్ {ref}. ఈ ఇమెయిల్‌కే సమాధానం ఇస్తాం; మళ్లీ రాస్తే ఈ నంబర్ చెప్పండి.",
                "support", ("ref",), subject="మీ సందేశం అందింది (NivasGo)"),
    TemplateDef("support.ack", "sms_dlt", "en",
                "NivasGo: we got your message. Your ticket number is {ref}. We will reply on this number.",
                "support", ("ref",), f"{PLACEHOLDER}-DLT-SUPPORT-ACK-EN"),
    TemplateDef("support.ack", "sms_dlt", "te",
                "NivasGo: మీ సందేశం అందింది. మీ టికెట్ నంబర్ {ref}. ఈ నంబర్‌కే సమాధానం ఇస్తాం.",
                "support", ("ref",), f"{PLACEHOLDER}-DLT-SUPPORT-ACK-TE"),
    # --- system: lets developers check the email path end to end (scripts/notify_test.py).
    TemplateDef("system.test_email", "email_ses", "en", "This is a test email from NivasGo ({env}).",
                "system", ("env",), subject="NivasGo test email"),
    TemplateDef("system.test_email", "email_ses", "te", "ఇది NivasGo నుండి పరీక్ష ఇమెయిల్ ({env}).",
                "system", ("env",), subject="NivasGo పరీక్ష ఇమెయిల్"),
]


# --- resident consent at move-in (phase 5): the code proves the notice reached the resident's phone.
CONSENT_EN = "NivasGo: {code} is your code to agree to the privacy notice for your stay at {property}. The PG and NivasGo keep your name, phone, masked ID, address and emergency contact for the resident register required by police. Give this code only to the PG staff in front of you."
CONSENT_TE = "NivasGo: {property}లో మీ నివాసం కోసం గోప్యతా నోటీసుకు అంగీకరించడానికి మీ కోడ్ {code}. పోలీసులు కోరే నివాసితుల రిజిస్టర్ కోసం PG మరియు NivasGo మీ పేరు, ఫోన్, మాస్క్ చేసిన ID, చిరునామా, అత్యవసర సంప్రదింపు వివరాలు ఉంచుతాయి. ఈ కోడ్‌ను మీ ముందున్న PG సిబ్బందికి మాత్రమే ఇవ్వండి."
CONSENT_HI = "NivasGo: {property} में आपके निवास के लिए गोपनीयता सूचना से सहमत होने का आपका कोड {code} है। पुलिस के माँगे निवासी रजिस्टर के लिए प्रॉपर्टी और NivasGo आपका नाम, फ़ोन, मास्क किया गया ID, पता और आपातकालीन संपर्क रखते हैं। यह कोड केवल अपने सामने मौजूद प्रॉपर्टी के स्टाफ़ को ही दें।"  # draft, needs native + legal review
CATALOG += [
    TemplateDef("resident.consent_code", "sms_dlt", "en", CONSENT_EN, "security", ("code", "property"),
                f"{PLACEHOLDER}-DLT-CONSENT-EN", priority="urgent", sensitive=True),
    TemplateDef("resident.consent_code", "sms_dlt", "te", CONSENT_TE, "security", ("code", "property"),
                f"{PLACEHOLDER}-DLT-CONSENT-TE", priority="urgent", sensitive=True),
    TemplateDef("resident.consent_code", "whatsapp", "en", CONSENT_EN, "security", ("code", "property"),
                f"{PLACEHOLDER}_resident_consent_code", priority="urgent", sensitive=True),
    TemplateDef("resident.consent_code", "whatsapp", "te", CONSENT_TE, "security", ("code", "property"),
                f"{PLACEHOLDER}_resident_consent_code", priority="urgent", sensitive=True),
    TemplateDef("resident.consent_code", "sms_dlt", "hi", CONSENT_HI, "security", ("code", "property"),
                f"{PLACEHOLDER}-DLT-CONSENT-HI", priority="urgent", sensitive=True),
    TemplateDef("resident.consent_code", "whatsapp", "hi", CONSENT_HI, "security", ("code", "property"),
                f"{PLACEHOLDER}_resident_consent_code", priority="urgent", sensitive=True),
]

# --- pending rent reminder (phase 5; phase 6 adds a UPI payment link).
RENT_REMINDER_EN = "NivasGo: Hi {name}, your pending rent at {property} is {amount}. Please pay the owner. If you have already paid, please ignore this."
RENT_REMINDER_TE = "NivasGo: నమస్తే {name}, {property}లో మీ బాకీ అద్దె {amount}. దయచేసి యజమానికి చెల్లించండి. ఇప్పటికే చెల్లించి ఉంటే దీన్ని పట్టించుకోవద్దు."
CATALOG += [
    TemplateDef("rent.reminder", ch, lang, body, "payments", ("name", "property", "amount"), pid)
    for lang, body in (("en", RENT_REMINDER_EN), ("te", RENT_REMINDER_TE))
    for ch, pid in (("sms_dlt", f"{PLACEHOLDER}-DLT-RENT-REMINDER-{lang.upper()}"),
                    ("whatsapp", f"{PLACEHOLDER}_rent_reminder_v1"))
]

# --- rent falls due on the resident's rent day (docs/adr/0035), raised by the daily job or the owner's button.
RENT_DUE_EN = "NivasGo: Hi {name}, your rent of {amount} at {property} is due on {date}. Please pay the owner by UPI or cash, or in the NivasGo app."
RENT_DUE_TE = "NivasGo: నమస్తే {name}, {property}లో మీ అద్దె {amount}. చెల్లించాల్సిన తేదీ: {date}. దయచేసి యజమానికి UPI లేదా నగదుతో, లేదా NivasGo యాప్‌లో చెల్లించండి."
CATALOG += [
    TemplateDef("rent.due", ch, lang, body, "payments", ("name", "property", "amount", "date"), pid)
    for lang, body in (("en", RENT_DUE_EN), ("te", RENT_DUE_TE))
    for ch, pid in (("sms_dlt", f"{PLACEHOLDER}-DLT-RENT-DUE-{lang.upper()}"), ("whatsapp", f"{PLACEHOLDER}_rent_due_v1"))
]

# Email copies for a resident whose NivasGo account is linked (invite, docs/adr/0036 §8) and has a verified email:
# until SMS (DLT) is approved, email is how they hear of rent and receipts.
# "Pay to": the owner (legal name, with the property when it differs), as on the receipt. Reference: the PY- of a
# payment already started for this rent, else the stay's MI- (a PY- exists only once someone starts paying).
RENT_DUE_EMAIL_EN = "Your rent of {amount} at {property} is due on {date}.\n\nRent period: {period}\nRoom: {room}\nBed: {bed}\nPay to: {payee}\nReference: {ref}\n\nIf you have already paid, ignore this email.\n\n{link}"
RENT_DUE_EMAIL_TE = "{property}లో మీ అద్దె {amount}. చెల్లించాల్సిన తేదీ: {date}.\n\nఅద్దె కాలం: {period}\nగది: {room}\nబెడ్: {bed}\nఎవరికి చెల్లించాలి: {payee}\nరిఫరెన్స్: {ref}\n\nఇప్పటికే చెల్లించి ఉంటే ఈ ఇమెయిల్‌ను పట్టించుకోవద్దు.\n\n{link}"
RENT_DUE_SUBJECT_TE = "అద్దె చెల్లించాల్సిన తేదీ {date}"
# The same email when the due date is today (IST).
RENT_DUE_TODAY_EMAIL_EN = "Your rent of {amount} at {property} is due today, {date}.\n\nRent period: {period}\nRoom: {room}\nBed: {bed}\nPay to: {payee}\nReference: {ref}\n\nIf you have already paid, ignore this email.\n\n{link}"
RENT_DUE_TODAY_EMAIL_TE = "{property}లో మీ అద్దె {amount} ఈరోజు, {date}, చెల్లించాలి.\n\nఅద్దె కాలం: {period}\nగది: {room}\nబెడ్: {bed}\nఎవరికి చెల్లించాలి: {payee}\nరిఫరెన్స్: {ref}\n\nఇప్పటికే చెల్లించి ఉంటే ఈ ఇమెయిల్‌ను పట్టించుకోవద్దు.\n\n{link}"
RENT_DUE_TODAY_SUBJECT_TE = "ఈరోజు అద్దె చెల్లించాల్సిన రోజు"
RENT_DUE_EMAIL_VARIABLES = ("property", "amount", "date", "period", "room", "bed", "payee", "ref", "link")
CATALOG += [
    TemplateDef(event, "email_ses", lang, body, "payments", RENT_DUE_EMAIL_VARIABLES, subject=subject)
    for event, lang, body, subject in (
        ("rent.due", "en", RENT_DUE_EMAIL_EN, "Rent due on {date}"),
        ("rent.due", "te", RENT_DUE_EMAIL_TE, RENT_DUE_SUBJECT_TE),
        ("rent.due_today", "en", RENT_DUE_TODAY_EMAIL_EN, "Rent due today"),
        ("rent.due_today", "te", RENT_DUE_TODAY_EMAIL_TE, RENT_DUE_TODAY_SUBJECT_TE))
]

# --- payments (phase 6). To residents' phones (they may have no NivasGo account).
RENT_LINK_EN = "NivasGo: Hi {name}, your pending rent at {property} is {amount}. Pay securely by UPI or card: {link}"
RENT_LINK_TE = "NivasGo: నమస్తే {name}, {property}లో మీ బాకీ అద్దె {amount}. UPI లేదా కార్డుతో సురక్షితంగా చెల్లించండి: {link}"
DEPOSIT_LINK_EN = "NivasGo: Hi {name}, your deposit for {property} is {amount}. Pay securely by UPI or card: {link}"
DEPOSIT_LINK_TE = "NivasGo: నమస్తే {name}, {property}లో మీ డిపాజిట్ {amount}. UPI లేదా కార్డుతో సురక్షితంగా చెల్లించండి: {link}"
RECEIPT_EN = "NivasGo: {amount} received for {property}. Receipt {number}. Thank you."
RECEIPT_TE = "NivasGo: {property} కోసం {amount} అందింది. రసీదు {number}. ధన్యవాదాలు."
CATALOG += [
    TemplateDef(event, ch, lang, body, "payments", variables, pid)
    for event, variables, en, te in (
        ("rent.payment_link", ("name", "property", "amount", "link"), RENT_LINK_EN, RENT_LINK_TE),
        ("deposit.payment_link", ("name", "property", "amount", "link"), DEPOSIT_LINK_EN, DEPOSIT_LINK_TE),
        ("payment.receipt", ("amount", "property", "number"), RECEIPT_EN, RECEIPT_TE),
    )
    for lang, body in (("en", en), ("te", te))
    for ch, pid in (("sms_dlt", f"{PLACEHOLDER}-DLT-{event.replace('.', '-').upper()}-{lang.upper()}"),
                    ("whatsapp", f"{PLACEHOLDER}_{event.replace('.', '_')}_v1"))
]
# The emailed receipt: everything on the paper one (date paid, who paid whom, for what, how, PY- reference, number).
RECEIPT_EMAIL_EN = "We have received your payment of {amount}. Thank you.\n\nDate paid: {date}\nPaid by: {payer}\nPaid to: {payee}\nFor: {purpose}\nMethod: {method}\nReference: {ref}\nReceipt number: {number}"
RECEIPT_EMAIL_TE = "మీ {amount} చెల్లింపు అందింది. ధన్యవాదాలు.\n\nచెల్లించిన తేదీ: {date}\nచెల్లించినవారు: {payer}\nఎవరికి: {payee}\nదేనికి: {purpose}\nపద్ధతి: {method}\nరిఫరెన్స్: {ref}\nరసీదు సంఖ్య: {number}"
RECEIPT_SUBJECT_TE = "చెల్లింపు అందింది: రసీదు {number}"
RECEIPT_VARIABLES = ("amount", "date", "payer", "payee", "purpose", "method", "ref", "number")
CATALOG += [
    TemplateDef("payment.receipt", "email_ses", lang, body, "payments", RECEIPT_VARIABLES, subject=subject)
    for lang, body, subject in (("en", RECEIPT_EMAIL_EN, "Payment received: receipt {number}"),
                                ("te", RECEIPT_EMAIL_TE, RECEIPT_SUBJECT_TE))
]
RECEIPT_RENT_FOR_EN = "Rent for {month}"
RECEIPT_RENT_FOR_TE = "{month} అద్దె"
RECEIPT_DEPOSIT_EN = "Deposit"
RECEIPT_DEPOSIT_TE = "డిపాజిట్"
RECEIPT_CARD_TE = "కార్డ్"
RECEIPT_NETBANKING_TE = "నెట్ బ్యాంకింగ్"
RECEIPT_WALLET_TE = "వాలెట్"
RECEIPT_ONLINE_TE = "ఆన్‌లైన్"
RECEIPT_TEXT = {
    "en": {"rent": RECEIPT_RENT_FOR_EN, "deposit": RECEIPT_DEPOSIT_EN,
           "upi": "UPI", "card": "Card", "netbanking": "Net banking", "wallet": "Wallet", "other": "Online"},
    "te": {"rent": RECEIPT_RENT_FOR_TE, "deposit": RECEIPT_DEPOSIT_TE,
           "upi": "UPI", "card": RECEIPT_CARD_TE, "netbanking": RECEIPT_NETBANKING_TE, "wallet": RECEIPT_WALLET_TE,
           "other": RECEIPT_ONLINE_TE},
}

# --- visits & bookings (phase 4). One text per event and language, sent by SMS (DLT), WhatsApp and
# email in that order of preference. Variables starting with "_" are WhatsApp quick-reply payloads:
# never part of the visible text or the DLT values.
VISIT_REQUESTED_EN = "NivasGo: {name} wants to visit {property} on {when}. Confirm or suggest another time in the NivasGo app."
VISIT_REQUESTED_TE = "NivasGo: {name} {when}న {property}ను చూడాలనుకుంటున్నారు. NivasGo యాప్‌లో నిర్ధారించండి లేదా వేరే సమయం సూచించండి."
VISIT_TIME_ACCEPTED_EN = "NivasGo: {name} accepted the new visit time for {property}: {when}."
VISIT_TIME_ACCEPTED_TE = "NivasGo: {property} సందర్శనకు కొత్త సమయం {when}ను {name} అంగీకరించారు."
VISIT_CANCELLED_EN = "NivasGo: {name} cancelled the visit to {property} on {when}."
VISIT_CANCELLED_TE = "NivasGo: {when}న {property} సందర్శనను {name} రద్దు చేశారు."
VISIT_CONFIRMED_EN = "NivasGo: Your visit to {property} is confirmed for {when}. Address: {address}. Phone: {phone}. Details: {link}"
VISIT_CONFIRMED_TE = "NivasGo: {property} సందర్శన {when}కి నిర్ధారించబడింది. చిరునామా: {address}. ఫోన్: {phone}. వివరాలు: {link}"
VISIT_NEW_TIME_EN = "NivasGo: {property} suggests a new visit time: {when}. Accept it or pick another in the NivasGo app. Details: {link}"
VISIT_NEW_TIME_TE = "NivasGo: {property} కొత్త సందర్శన సమయం సూచించారు: {when}. NivasGo యాప్‌లో అంగీకరించండి లేదా వేరే సమయం ఎంచుకోండి. వివరాలు: {link}"
VISIT_DECLINED_EN = "NivasGo: {property} could not take your visit. Reason: {reason}. Details: {link}"
VISIT_DECLINED_TE = "NivasGo: {property} మీ సందర్శనను స్వీకరించలేకపోయారు. కారణం: {reason}. వివరాలు: {link}"
VISIT_EXPIRED_EN = "NivasGo: {property} did not reply to your visit request in time, so it has expired. Details: {link}"
VISIT_EXPIRED_TE = "NivasGo: {property} సమయానికి స్పందించనందున మీ సందర్శన అభ్యర్థన గడువు ముగిసింది. వివరాలు: {link}"
BOOKING_REQUESTED_EN = "NivasGo: {name} sent a request to book {property}: {room}, move-in {move_in}. Accept or decline in NivasGo."
BOOKING_REQUESTED_TE = "NivasGo: {property}లో బుక్ చేయడానికి {name} అభ్యర్థన పంపారు: {room}, చేరిక {move_in}. NivasGoలో అంగీకరించండి లేదా తిరస్కరించండి."
# The email's two buttons under BOOKING_REQUESTED (app/notifications/quick_reply.py): links that open the console at
# the request, the Accept sheet or the decline reasons open. They never accept or decline by themselves.
# The SMS for a request to book carries the console link (Srini, 2026-12-08): a DRAFT DLT text with one more variable,
# {#var#} for the link, to register before go-live (docs/INDIA_DLT_TEMPLATE_INVENTORY.md 3.1c). SMS is only the fallback.
BOOKING_REQUESTED_SMS_EN = "NivasGo: {name} sent a request to book {property}: {room}, move-in {move_in}. Accept or decline: {link}"
BOOKING_REQUESTED_SMS_TE = "NivasGo: {property}లో బుక్ చేయడానికి {name} అభ్యర్థన పంపారు: {room}, చేరిక {move_in}. అంగీకరించండి లేదా తిరస్కరించండి: {link}"
QUICK_REPLY_ACCEPT_EN = "Accept"
QUICK_REPLY_ACCEPT_TE = "అంగీకరించండి"
QUICK_REPLY_DECLINE_EN = "Decline"
QUICK_REPLY_DECLINE_TE = "తిరస్కరించండి"
QUICK_REPLY_LABELS = {"en": {"accept": QUICK_REPLY_ACCEPT_EN, "decline": QUICK_REPLY_DECLINE_EN},
                      "te": {"accept": QUICK_REPLY_ACCEPT_TE, "decline": QUICK_REPLY_DECLINE_TE}}
BOOKING_ACCEPTED_EN = "NivasGo: {property} accepted your request and is holding a bed. Pay the {amount} booking amount by {pay_by} to confirm. Details: {link}"
BOOKING_ACCEPTED_TE = "NivasGo: {property} మీ అభ్యర్థనను అంగీకరించి బెడ్ ఉంచారు. నిర్ధారించడానికి {pay_by} లోపు {amount} బుకింగ్ మొత్తం చెల్లించండి. వివరాలు: {link}"
BOOKING_DECLINED_EN = "NivasGo: {property} declined your request to book. Reason: {reason}. Details: {link}"
BOOKING_DECLINED_TE = "NivasGo: {property} మీ బుకింగ్ అభ్యర్థనను తిరస్కరించారు. కారణం: {reason}. వివరాలు: {link}"
BOOKING_CONFIRMED_EN = "NivasGo: Your booking at {property} is confirmed. Move-in {move_in}. Address: {address}. Phone: {phone}. Details: {link}"
BOOKING_CONFIRMED_TE = "NivasGo: {property}లో మీ బుకింగ్ నిర్ధారించబడింది. చేరిక {move_in}. చిరునామా: {address}. ఫోన్: {phone}. వివరాలు: {link}"
BOOKING_CANCELLED_EN = "NivasGo: The booking at {property} was cancelled. Reason: {reason}. Details: {link}"
BOOKING_CANCELLED_TE = "NivasGo: {property}లో బుకింగ్ రద్దు చేయబడింది. కారణం: {reason}. వివరాలు: {link}"
BOOKING_EXPIRED_EN = "NivasGo: Your request to book {property} expired before it was completed. Details: {link}"
BOOKING_EXPIRED_TE = "NivasGo: {property} బుకింగ్ అభ్యర్థన పూర్తికాకముందే గడువు ముగిసింది. వివరాలు: {link}"
BOOKING_HOLD_RELEASED_EN = "NivasGo: The booking amount was not paid in time, so the held bed at {property} is available again."
BOOKING_HOLD_RELEASED_TE = "NivasGo: బుకింగ్ మొత్తం సమయానికి చెల్లించనందున {property}లో ఉంచిన బెడ్ మళ్లీ ఖాళీ అయింది."
REVIEW_PUBLISHED_EN = "NivasGo: Your review of {property} is now live. Thank you for helping others choose safely."
REVIEW_PUBLISHED_TE = "NivasGo: {property} గురించి మీ సమీక్ష ఇప్పుడు ప్రచురించబడింది. ఇతరులు సురక్షితంగా ఎంచుకోవడానికి సహాయపడినందుకు ధన్యవాదాలు."
REVIEW_REJECTED_EN = "NivasGo: Your review of {property} was not published. Reason: {reason}. You can write it again."
REVIEW_REJECTED_TE = "NivasGo: {property} గురించి మీ సమీక్ష ప్రచురించబడలేదు. కారణం: {reason}. మీరు మళ్లీ రాయవచ్చు."
REVIEW_NEW_EN = "NivasGo: {property} has a new review. Read it and reply in the owner console."
REVIEW_NEW_TE = "NivasGo: {property}కు కొత్త సమీక్ష వచ్చింది. యజమాని కన్సోల్‌లో చదివి జవాబు ఇవ్వండి."
PAYMENT_REFUND_EN = "NivasGo: The {amount} you paid for {property} is being refunded to the account you paid from. {reason}"
PAYMENT_REFUND_TE = "NivasGo: {property} కోసం మీరు చెల్లించిన {amount} మీరు చెల్లించిన ఖాతాకు తిరిగి వస్తోంది. {reason}"

# Phase 8: admin console decisions the affected person must hear about (always with the reason).
COMPLIANCE_REJECTED_EN = ("NivasGo: A compliance document for {property} was not accepted. Reason: {reason}. "
                          "Upload a new one in the owner console.")
COMPLIANCE_REJECTED_TE = ("NivasGo: {property} కోసం ఒక పత్రం ఆమోదించబడలేదు. కారణం: {reason}. "
                          "యజమాని కన్సోల్‌లో కొత్తది అప్‌లోడ్ చేయండి.")
LISTING_SUSPENDED_EN = ("NivasGo: {property} is hidden from search for now. Reason: {reason}. "
                        "Contact NivasGo support to fix it.")
LISTING_SUSPENDED_TE = ("NivasGo: {property} ప్రస్తుతం శోధనలో కనిపించదు. కారణం: {reason}. "
                        "సరిచేయడానికి NivasGo సహాయాన్ని సంప్రదించండి.")
DISPUTE_RESOLVED_EN = "NivasGo: About the problem you reported with {property}: {resolution}"
DISPUTE_RESOLVED_TE = "NivasGo: {property} గురించి మీరు చెప్పిన సమస్యపై: {resolution}"
DATA_REQUEST_CLOSED_EN = "NivasGo: Your data request is closed. {outcome}"
DATA_REQUEST_CLOSED_TE = "NivasGo: మీ డేటా అభ్యర్థన ముగిసింది. {outcome}"
AUTHORITY_ACCESS_NOTICE_EN = ("NivasGo: {org} viewed resident details for {property} under request {reference}, "
                              "approved by two NivasGo officers. Questions: reply to this message.")
AUTHORITY_ACCESS_NOTICE_TE = ("NivasGo: {reference} అభ్యర్థన కింద {org} {property} నివాసితుల వివరాలు చూసింది. "
                              "ఇద్దరు NivasGo అధికారులు ఆమోదించారు. ప్రశ్నలుంటే ఈ సందేశానికి జవాబు ఇవ్వండి.")

# event -> (category, variables, en, te, email subject en, email subject te)
# Part A2: "Notify me" on a full room type, when a bed opens (at most 3 notices per request).
WAITLIST_OPEN_EN = "NivasGo: a bed is available at {property} ({room}). Request to book before it goes: {link}"
WAITLIST_OPEN_TE = "NivasGo: {property} ({room})లో బెడ్ ఖాళీ అయింది. అది పోకముందే బుక్ చేయమని అభ్యర్థించండి: {link}"
PUSH_WAITLIST_OPEN_EN = "A bed you asked about is available. Open NivasGo to request it."
PUSH_WAITLIST_OPEN_TE = "మీరు అడిగిన బెడ్ ఖాళీ అయింది. అభ్యర్థించడానికి NivasGo తెరవండి."

# UPI ID changes (ADR 0034, UPI direct PR 2). No message ever carries the UPI ID itself: people check it in the app,
# so a forged SMS can't steer a payment. upi.added is a security notice to the operator's owners.
UPI_ADDED_EN = "NivasGo: A new UPI ID was added for payments to {scope}. Residents keep paying the current one until NivasGo checks the name. If you did not do this, contact NivasGo support at once."
UPI_ADDED_TE = "NivasGo: {scope} చెల్లింపుల కోసం కొత్త UPI ID జోడించబడింది. NivasGo పేరు తనిఖీ చేసే వరకు నివాసితులు ప్రస్తుత UPI IDకే చెల్లిస్తారు. మీరు చేయకపోతే వెంటనే NivasGo సహాయాన్ని సంప్రదించండి."
UPI_REMOVED_EN = "NivasGo: {scope} no longer has its own UPI ID; payments by UPI there now go to your general UPI ID. If you did not do this, contact NivasGo support at once."
UPI_REMOVED_TE = "NivasGo: {scope}కి ఇకపై సొంత UPI ID లేదు; అక్కడి UPI చెల్లింపులు ఇప్పుడు మీ సాధారణ UPI IDకి వెళ్తాయి. మీరు చేయకపోతే వెంటనే NivasGo సహాయాన్ని సంప్రదించండి."
UPI_CHECKED_EN = "NivasGo: The new UPI ID for {scope} is checked. Payments by UPI now go to it."
UPI_CHECKED_TE = "NivasGo: {scope} కోసం కొత్త UPI ID తనిఖీ పూర్తయింది. ఇకపై UPI చెల్లింపులు దానికే వెళ్తాయి."
UPI_CHECK_FAILED_EN = "NivasGo: The new UPI ID for {scope} was not accepted: {reason}. Payments by UPI still go to the current one. Add the UPI ID again in Payment settings."
UPI_CHECK_FAILED_TE = "NivasGo: {scope} కోసం కొత్త UPI ID ఆమోదించబడలేదు: {reason}. UPI చెల్లింపులు ఇప్పటికీ ప్రస్తుత UPI IDకే వెళ్తాయి. చెల్లింపు సెట్టింగ్‌లలో UPI IDని మళ్లీ జోడించండి."
UPI_CHANGED_EN = "NivasGo: {property} changed the UPI ID you pay to. Before you pay, open NivasGo and pay only to the UPI ID shown there: {link}"
UPI_CHANGED_TE = "NivasGo: {property} మీరు చెల్లించే UPI IDని మార్చారు. చెల్లించే ముందు NivasGo తెరిచి అక్కడ చూపిన UPI IDకి మాత్రమే చెల్లించండి: {link}"

# Pay by UPI (ADR 0034): the tenant says they paid; the owner answers. Never the UPI ID in the text.
UPI_PAYMENT_CLAIMED_EN = "NivasGo: {name} says they paid {amount} for {property} by UPI ({ref}). Check your UPI or bank app, then tap Received or Not received in NivasGo: {link}"
UPI_PAYMENT_CLAIMED_TE = "NivasGo: {property} కోసం {amount} UPI ద్వారా చెల్లించినట్లు {name} చెప్పారు ({ref}). మీ UPI లేదా బ్యాంక్ యాప్‌లో చూసి, NivasGoలో 'అందింది' లేదా 'అందలేదు' నొక్కండి: {link}"
UPI_NOT_RECEIVED_EN = "NivasGo: {property} has not received your UPI payment of {amount} ({ref}): {reason}. If you paid, open NivasGo and report a problem with your UPI reference: {link}"
UPI_NOT_RECEIVED_TE = "NivasGo: మీ {amount} UPI చెల్లింపు ({ref}) {property}కి అందలేదు: {reason}. మీరు చెల్లించి ఉంటే, NivasGo తెరిచి మీ UPI రిఫరెన్స్‌తో సమస్యను తెలియజేయండి: {link}"
# Support's answer to a problem reported with a Pay by UPI payment, in full (the app shows these answers from PR 4).
UPI_PROBLEM_RESOLVED_EN = "NivasGo: About the problem you reported with your UPI payment {ref} to {property}: {resolution}"
UPI_PROBLEM_RESOLVED_TE = "NivasGo: {property}కి మీరు చేసిన UPI చెల్లింపు {ref} గురించి మీరు చెప్పిన సమస్యపై: {resolution}"

# Refund due on a Pay by UPI booking amount (migration 072): the owner is reminded at 2 and 4 days; at 7 days NivasGo
# support takes it up and the tenant and the owners are told. Never the UPI ID in the text.
UPI_REFUND_DUE_EN = "NivasGo: Refund due: {amount} to {name} for {property} ({ref}), {days} days now. Send it back from your UPI app, then tap Record a refund in NivasGo: {link}"
UPI_REFUND_DUE_TE = "NivasGo: వాపసు చేయాలి: {property} కోసం {name}కి {amount} ({ref}), ఇప్పటికి {days} రోజులు. మీ UPI యాప్ నుండి తిరిగి పంపి, NivasGoలో 'వాపసు నమోదు చేయండి' నొక్కండి: {link}"
UPI_REFUND_ESCALATED_EN = "NivasGo: {property} has not yet recorded sending back your {amount} ({ref}). NivasGo support is following it up and will contact you."
UPI_REFUND_ESCALATED_TE = "NivasGo: మీ {amount} ({ref}) తిరిగి పంపినట్లు {property} ఇంకా నమోదు చేయలేదు. NivasGo సపోర్ట్ దీనిని చూస్తోంది, మిమ్మల్ని సంప్రదిస్తుంది."
UPI_REFUND_ESCALATED_OWNER_EN = "NivasGo: The refund of {amount} to {name} ({ref}, {property}) is {days} days overdue, so NivasGo support is following it up. Until support clears it, booking amounts go through Pay online only. Record the refund: {link}"
UPI_REFUND_ESCALATED_OWNER_TE = "NivasGo: {name}కి {amount} వాపసు ({ref}, {property}) {days} రోజులుగా బాకీ ఉంది, కాబట్టి NivasGo సపోర్ట్ దీనిని చూస్తోంది. సపోర్ట్ క్లియర్ చేసే వరకు బుకింగ్ మొత్తాలు ఆన్‌లైన్‌లో మాత్రమే చెల్లించాలి. వాపసు నమోదు చేయండి: {link}"
# Gateway chargebacks (ADR 0034 §6; PR 6): to the operator's owners and wardens.
PAYMENT_CHARGEBACK_EN = "NivasGo: The payer of {amount} ({ref}, {property}) has disputed it with their bank. NivasGo support will contact you for proof that it was paid for a bed or rent. Reply quickly: an unanswered dispute is lost."
PAYMENT_CHARGEBACK_TE = "NivasGo: {amount} ({ref}, {property}) చెల్లించిన వ్యక్తి తమ బ్యాంకులో దానిపై వివాదం లేవనెత్తారు. ఇది బెడ్ లేదా అద్దె కోసం చెల్లించినదని రుజువు కోసం NivasGo సపోర్ట్ మిమ్మల్ని సంప్రదిస్తుంది. త్వరగా స్పందించండి: స్పందించని వివాదం ఓడిపోతుంది."
PAYMENT_CHARGEBACK_LOST_EN = "NivasGo: The bank decided the dispute on {amount} ({ref}, {property}) for the payer. The amount is taken back from your online payments; the payment no longer counts as paid."
PAYMENT_CHARGEBACK_LOST_TE = "NivasGo: {amount} ({ref}, {property})పై వివాదాన్ని బ్యాంకు చెల్లించిన వ్యక్తికి అనుకూలంగా నిర్ణయించింది. ఆ మొత్తం మీ ఆన్‌లైన్ చెల్లింపుల నుండి తిరిగి తీసుకోబడుతుంది; ఆ చెల్లింపు ఇక చెల్లించినట్లు లెక్కలోకి రాదు."
PAYMENT_ACCOUNT_CHANGE_EN = "NivasGo: A NivasGo admin asked to change the bank account your online payments are paid to (new account ending {bank}). It changes only after you confirm it in Payment settings, or a second NivasGo admin approves it. Until then your current account stays. Not you? Call NivasGo support."
PAYMENT_ACCOUNT_CHANGE_TE = "NivasGo: మీ ఆన్‌లైన్ చెల్లింపులు జమ అయ్యే బ్యాంక్ ఖాతాను మార్చమని NivasGo అడ్మిన్ కోరారు (కొత్త ఖాతా చివరి అంకెలు {bank}). చెల్లింపు సెట్టింగ్‌లలో మీరు నిర్ధారించిన తర్వాత లేదా రెండో NivasGo అడ్మిన్ ఆమోదించిన తర్వాతే ఇది మారుతుంది. అప్పటివరకు ప్రస్తుత ఖాతానే ఉంటుంది. మీకు తెలియదా? NivasGo సపోర్ట్‌కు కాల్ చేయండి."

# Messages that start a clock for the person who gets them: the owner has until the request expires to
# reply, and the tenant has until the hold ends to pay the booking amount. Quiet hours (default 9 PM-8 AM)
# must not eat into that time, so these go out at once, day or night. Their priority (and so the retry
# policy) stays "normal"; only the quiet-hours deferral is skipped. Preferences still apply.
DEADLINE_EVENTS = frozenset({
    "visit.requested",          # owner: confirm or propose a time before the visit request expires
    "visit.new_time_proposed",  # tenant: accept the new time before the visit expires
    "booking.requested",        # owner: accept or decline before the request to book expires
    "booking.accepted",         # tenant: pay the booking amount before the bed hold ends
    "upi.added",                # owners: a UPI ID change they didn't make must reach them before NivasGo checks it
    "upi.removed",              # owners: the same for a property's own UPI ID ended
    "payment_account.change_requested",  # owners: a payout account change they didn't ask for reaches them at once
})

REQUEST_EVENTS = {
    "waitlist.bed_open": ("bookings", ("property", "room", "link"), WAITLIST_OPEN_EN, WAITLIST_OPEN_TE,
                          "A bed is available", "బెడ్ ఖాళీ అయింది"),
    "visit.requested": ("owner_ops", ("property", "name", "when"), VISIT_REQUESTED_EN, VISIT_REQUESTED_TE,
                        "New visit request", "కొత్త సందర్శన అభ్యర్థన"),
    "visit.time_accepted": ("owner_ops", ("property", "name", "when"), VISIT_TIME_ACCEPTED_EN, VISIT_TIME_ACCEPTED_TE,
                            "Visit time accepted", "సందర్శన సమయం అంగీకరించారు"),
    "visit.cancelled": ("owner_ops", ("property", "name", "when"), VISIT_CANCELLED_EN, VISIT_CANCELLED_TE,
                        "Visit cancelled", "సందర్శన రద్దు"),
    "visit.confirmed": ("bookings", ("property", "when", "address", "phone", "link"), VISIT_CONFIRMED_EN, VISIT_CONFIRMED_TE,
                        "Your visit is confirmed", "మీ సందర్శన నిర్ధారించబడింది"),
    "visit.new_time_proposed": ("bookings", ("property", "when", "link"), VISIT_NEW_TIME_EN, VISIT_NEW_TIME_TE,
                                "New time proposed for your visit", "మీ సందర్శనకు కొత్త సమయం"),
    "visit.declined": ("bookings", ("property", "reason", "link"), VISIT_DECLINED_EN, VISIT_DECLINED_TE,
                       "Visit declined", "సందర్శన తిరస్కరించబడింది"),
    "visit.expired": ("bookings", ("property", "link"), VISIT_EXPIRED_EN, VISIT_EXPIRED_TE,
                      "Visit request expired", "సందర్శన అభ్యర్థన గడువు ముగిసింది"),
    "booking.requested": ("owner_ops", ("property", "name", "room", "move_in", "_accept", "_decline"),
                          BOOKING_REQUESTED_EN, BOOKING_REQUESTED_TE, "New request to book", "కొత్త బుకింగ్ అభ్యర్థన"),
    "booking.accepted": ("bookings", ("property", "amount", "pay_by", "link"), BOOKING_ACCEPTED_EN, BOOKING_ACCEPTED_TE,
                         "Payment due: your bed is held", "చెల్లింపు బాకీ: మీ బెడ్ ఉంచబడింది"),
    "booking.declined": ("bookings", ("property", "reason", "link"), BOOKING_DECLINED_EN, BOOKING_DECLINED_TE,
                         "Request to book declined", "బుకింగ్ అభ్యర్థన తిరస్కరించబడింది"),
    "booking.confirmed": ("bookings", ("property", "move_in", "address", "phone", "link"), BOOKING_CONFIRMED_EN,
                          BOOKING_CONFIRMED_TE, "Booking confirmed", "బుకింగ్ నిర్ధారించబడింది"),
    "booking.cancelled": ("bookings", ("property", "reason", "link"), BOOKING_CANCELLED_EN, BOOKING_CANCELLED_TE,
                          "Booking cancelled", "బుకింగ్ రద్దు"),
    "booking.expired": ("bookings", ("property", "link"), BOOKING_EXPIRED_EN, BOOKING_EXPIRED_TE,
                        "Request to book expired", "బుకింగ్ అభ్యర్థన గడువు ముగిసింది"),
    "booking.hold_released": ("owner_ops", ("property",), BOOKING_HOLD_RELEASED_EN, BOOKING_HOLD_RELEASED_TE,
                              "Held bed released", "ఉంచిన బెడ్ విడుదల"),
    "review.published": ("reviews", ("property",), REVIEW_PUBLISHED_EN, REVIEW_PUBLISHED_TE,
                         "Your review is live", "మీ సమీక్ష ప్రచురించబడింది"),
    "review.rejected": ("reviews", ("property", "reason"), REVIEW_REJECTED_EN, REVIEW_REJECTED_TE,
                        "Your review was not published", "మీ సమీక్ష ప్రచురించబడలేదు"),
    "review.new": ("owner_ops", ("property",), REVIEW_NEW_EN, REVIEW_NEW_TE, "New review", "కొత్త సమీక్ష"),
    "compliance.rejected": ("owner_ops", ("property", "reason"), COMPLIANCE_REJECTED_EN, COMPLIANCE_REJECTED_TE,
                            "Document not accepted", "పత్రం ఆమోదించబడలేదు"),
    "listing.suspended": ("owner_ops", ("property", "reason"), LISTING_SUSPENDED_EN, LISTING_SUSPENDED_TE,
                          "Listing hidden from search", "లిస్టింగ్ శోధనలో దాచబడింది"),
    "dispute.resolved": ("bookings", ("property", "resolution"), DISPUTE_RESOLVED_EN, DISPUTE_RESOLVED_TE,
                         "Reply to the problem you reported", "మీరు చెప్పిన సమస్యకు జవాబు"),
    "data_request.closed": ("system", ("outcome",), DATA_REQUEST_CLOSED_EN, DATA_REQUEST_CLOSED_TE,
                            "Your data request", "మీ డేటా అభ్యర్థన"),
    "authority.access_notice": ("system", ("org", "property", "reference"), AUTHORITY_ACCESS_NOTICE_EN,
                                AUTHORITY_ACCESS_NOTICE_TE, "Resident details viewed by an authority",
                                "అధికార సంస్థ నివాసితుల వివరాలు చూసింది"),
    "payment.refund": ("payments", ("amount", "property", "reason"), PAYMENT_REFUND_EN, PAYMENT_REFUND_TE,
                       "Refund", "వాపసు"),
    "upi.added": ("security", ("scope",), UPI_ADDED_EN, UPI_ADDED_TE, "New UPI ID added", "కొత్త UPI ID జోడించబడింది"),
    "upi.removed": ("security", ("scope",), UPI_REMOVED_EN, UPI_REMOVED_TE, "Property UPI ID removed",
                    "ప్రాపర్టీ UPI ID తొలగించబడింది"),
    "upi.checked": ("payments", ("scope",), UPI_CHECKED_EN, UPI_CHECKED_TE, "UPI ID checked", "UPI ID తనిఖీ పూర్తయింది"),
    "upi.check_failed": ("payments", ("scope", "reason"), UPI_CHECK_FAILED_EN, UPI_CHECK_FAILED_TE,
                         "UPI ID not accepted", "UPI ID ఆమోదించబడలేదు"),
    "upi.payment_claimed": ("owner_ops", ("property", "name", "amount", "ref", "link"), UPI_PAYMENT_CLAIMED_EN,
                            UPI_PAYMENT_CLAIMED_TE, "Check a UPI payment", "UPI చెల్లింపును చూడండి"),
    "upi.not_received": ("payments", ("property", "amount", "ref", "reason", "link"), UPI_NOT_RECEIVED_EN,
                         UPI_NOT_RECEIVED_TE, "UPI payment not received", "UPI చెల్లింపు అందలేదు"),
    "upi.problem_resolved": ("payments", ("property", "ref", "resolution"), UPI_PROBLEM_RESOLVED_EN,
                             UPI_PROBLEM_RESOLVED_TE, "Reply about your UPI payment",
                             "మీ UPI చెల్లింపు గురించి జవాబు"),
    "upi.changed": ("payments", ("property", "link"), UPI_CHANGED_EN, UPI_CHANGED_TE,
                    "The UPI ID you pay to changed", "మీరు చెల్లించే UPI ID మారింది"),
    "upi.refund_due": ("owner_ops", ("property", "name", "amount", "ref", "days", "link"), UPI_REFUND_DUE_EN,
                       UPI_REFUND_DUE_TE, "Refund due", "వాపసు చేయాలి"),
    "upi.refund_escalated": ("payments", ("property", "amount", "ref"), UPI_REFUND_ESCALATED_EN,
                             UPI_REFUND_ESCALATED_TE, "Your refund: NivasGo support is following it up",
                             "మీ వాపసు: NivasGo సపోర్ట్ చూస్తోంది"),
    "upi.refund_escalated_owner": ("owner_ops", ("property", "name", "amount", "ref", "days", "link"),
                                   UPI_REFUND_ESCALATED_OWNER_EN, UPI_REFUND_ESCALATED_OWNER_TE,
                                   "Refund overdue: NivasGo support is following it up",
                                   "వాపసు ఆలస్యం: NivasGo సపోర్ట్ చూస్తోంది"),
    "payment.chargeback": ("owner_ops", ("property", "amount", "ref"), PAYMENT_CHARGEBACK_EN, PAYMENT_CHARGEBACK_TE,
                           "Payment disputed", "చెల్లింపుపై వివాదం"),
    "payment.chargeback_lost": ("owner_ops", ("property", "amount", "ref"), PAYMENT_CHARGEBACK_LOST_EN,
                                PAYMENT_CHARGEBACK_LOST_TE, "Dispute decided for the payer",
                                "వివాదం చెల్లించిన వ్యక్తికి అనుకూలంగా నిర్ణయం"),
    "payment_account.change_requested": ("security", ("bank",), PAYMENT_ACCOUNT_CHANGE_EN, PAYMENT_ACCOUNT_CHANGE_TE,
                                         "Change of your payout account requested",
                                         "మీ పేఅవుట్ ఖాతా మార్పుకు అభ్యర్థన"),
}


# Push texts (docs/adr/0024, #15 review): a push shows on the lock screen, so its title and text are generic
# per event: no property name, address, amount, time, name or phone number, and no {variable}. The details show in
# the app once it is opened. A push carries only the event and the link (data, not text).
PUSH_TITLE = "NivasGo"
PUSH_VISIT_REQUESTED_EN = "Someone wants to schedule a visit. Open NivasGo to reply."
PUSH_VISIT_REQUESTED_TE = "ఎవరో సందర్శన షెడ్యూల్ చేయాలనుకుంటున్నారు. జవాబు ఇవ్వడానికి NivasGo తెరవండి."
PUSH_VISIT_TIME_ACCEPTED_EN = "A visit time was accepted. Open NivasGo for the details."
PUSH_VISIT_TIME_ACCEPTED_TE = "ఒక సందర్శన సమయం అంగీకరించబడింది. వివరాల కోసం NivasGo తెరవండి."
PUSH_VISIT_CANCELLED_EN = "A visit was cancelled. Open NivasGo for the details."
PUSH_VISIT_CANCELLED_TE = "ఒక సందర్శన రద్దయింది. వివరాల కోసం NivasGo తెరవండి."
PUSH_VISIT_CONFIRMED_EN = "Your visit is confirmed. Open NivasGo for the details."
PUSH_VISIT_CONFIRMED_TE = "మీ సందర్శన నిర్ధారించబడింది. వివరాల కోసం NivasGo తెరవండి."
PUSH_VISIT_NEW_TIME_PROPOSED_EN = "A new time was proposed for your visit. Open NivasGo to answer."
PUSH_VISIT_NEW_TIME_PROPOSED_TE = "మీ సందర్శనకు కొత్త సమయం సూచించబడింది. జవాబు ఇవ్వడానికి NivasGo తెరవండి."
PUSH_VISIT_DECLINED_EN = "Your visit was declined. Open NivasGo to see the reason."
PUSH_VISIT_DECLINED_TE = "మీ సందర్శన తిరస్కరించబడింది. కారణం చూడటానికి NivasGo తెరవండి."
PUSH_VISIT_EXPIRED_EN = "Your visit request expired. Open NivasGo for the details."
PUSH_VISIT_EXPIRED_TE = "మీ సందర్శన అభ్యర్థన గడువు ముగిసింది. వివరాల కోసం NivasGo తెరవండి."
PUSH_BOOKING_REQUESTED_EN = "New request to book. Open NivasGo to reply."
PUSH_BOOKING_REQUESTED_TE = "కొత్త బుకింగ్ అభ్యర్థన. జవాబు ఇవ్వడానికి NivasGo తెరవండి."
PUSH_BOOKING_ACCEPTED_EN = "Your request to book was accepted. Payment due: open NivasGo to pay."
PUSH_BOOKING_ACCEPTED_TE = "మీ బుకింగ్ అభ్యర్థన అంగీకరించబడింది. చెల్లింపు బాకీ: చెల్లించడానికి NivasGo తెరవండి."
PUSH_BOOKING_DECLINED_EN = "Your request to book was declined. Open NivasGo to see the reason."
PUSH_BOOKING_DECLINED_TE = "మీ బుకింగ్ అభ్యర్థన తిరస్కరించబడింది. కారణం చూడటానికి NivasGo తెరవండి."
PUSH_BOOKING_CONFIRMED_EN = "Your booking is confirmed. Open NivasGo for the details."
PUSH_BOOKING_CONFIRMED_TE = "మీ బుకింగ్ నిర్ధారించబడింది. వివరాల కోసం NivasGo తెరవండి."
PUSH_BOOKING_CANCELLED_EN = "A booking was cancelled. Open NivasGo for the details."
PUSH_BOOKING_CANCELLED_TE = "ఒక బుకింగ్ రద్దయింది. వివరాల కోసం NivasGo తెరవండి."
PUSH_BOOKING_EXPIRED_EN = "Your request to book expired. Open NivasGo for the details."
PUSH_BOOKING_EXPIRED_TE = "మీ బుకింగ్ అభ్యర్థన గడువు ముగిసింది. వివరాల కోసం NivasGo తెరవండి."
PUSH_BOOKING_HOLD_RELEASED_EN = "A held bed was released. Open NivasGo for the details."
PUSH_BOOKING_HOLD_RELEASED_TE = "ఉంచిన ఒక బెడ్ విడుదలైంది. వివరాల కోసం NivasGo తెరవండి."
PUSH_REVIEW_PUBLISHED_EN = "Your review is live. Open NivasGo to see it."
PUSH_REVIEW_PUBLISHED_TE = "మీ సమీక్ష ప్రచురించబడింది. చూడటానికి NivasGo తెరవండి."
PUSH_REVIEW_REJECTED_EN = "Your review was not published. Open NivasGo to see the reason."
PUSH_REVIEW_REJECTED_TE = "మీ సమీక్ష ప్రచురించబడలేదు. కారణం చూడటానికి NivasGo తెరవండి."
PUSH_REVIEW_NEW_EN = "You have a new review. Open NivasGo to read it."
PUSH_REVIEW_NEW_TE = "మీకు కొత్త సమీక్ష వచ్చింది. చదవడానికి NivasGo తెరవండి."
PUSH_COMPLIANCE_REJECTED_EN = "A document was not accepted. Open NivasGo to see the reason."
PUSH_COMPLIANCE_REJECTED_TE = "ఒక పత్రం ఆమోదించబడలేదు. కారణం చూడటానికి NivasGo తెరవండి."
PUSH_LISTING_SUSPENDED_EN = "A listing was hidden from search. Open NivasGo to see the reason."
PUSH_LISTING_SUSPENDED_TE = "ఒక లిస్టింగ్ శోధనలో దాచబడింది. కారణం చూడటానికి NivasGo తెరవండి."
PUSH_DISPUTE_RESOLVED_EN = "There is a reply to the problem you reported. Open NivasGo to read it."
PUSH_DISPUTE_RESOLVED_TE = "మీరు చెప్పిన సమస్యకు జవాబు వచ్చింది. చదవడానికి NivasGo తెరవండి."
PUSH_DATA_REQUEST_CLOSED_EN = "Your data request was answered. Open NivasGo for the details."
PUSH_DATA_REQUEST_CLOSED_TE = "మీ డేటా అభ్యర్థనకు జవాబు వచ్చింది. వివరాల కోసం NivasGo తెరవండి."
PUSH_AUTHORITY_ACCESS_NOTICE_EN = "There is an important notice for you. Open NivasGo to read it."
PUSH_AUTHORITY_ACCESS_NOTICE_TE = "మీకు ఒక ముఖ్యమైన నోటీసు ఉంది. చదవడానికి NivasGo తెరవండి."
PUSH_PAYMENT_REFUND_EN = "There is an update on a refund. Open NivasGo for the details."
PUSH_PAYMENT_REFUND_TE = "ఒక వాపసుపై అప్‌డేట్ ఉంది. వివరాల కోసం NivasGo తెరవండి."
PUSH_UPI_ADDED_EN = "A new UPI ID was added to your account. Open NivasGo for the details."
PUSH_UPI_ADDED_TE = "మీ ఖాతాకు కొత్త UPI ID జోడించబడింది. వివరాల కోసం NivasGo తెరవండి."
PUSH_UPI_REMOVED_EN = "A property's own UPI ID was removed. Open NivasGo for the details."
PUSH_UPI_REMOVED_TE = "ఒక ప్రాపర్టీ సొంత UPI ID తొలగించబడింది. వివరాల కోసం NivasGo తెరవండి."
PUSH_UPI_CHECKED_EN = "Your new UPI ID is checked. Open NivasGo for the details."
PUSH_UPI_CHECKED_TE = "మీ కొత్త UPI ID తనిఖీ పూర్తయింది. వివరాల కోసం NivasGo తెరవండి."
PUSH_UPI_CHECK_FAILED_EN = "Your new UPI ID was not accepted. Open NivasGo to see the reason."
PUSH_UPI_CHECK_FAILED_TE = "మీ కొత్త UPI ID ఆమోదించబడలేదు. కారణం చూడటానికి NivasGo తెరవండి."
PUSH_UPI_CHANGED_EN = "The UPI ID you pay to has changed. Open NivasGo before you pay."
PUSH_UPI_CHANGED_TE = "మీరు చెల్లించే UPI ID మారింది. చెల్లించే ముందు NivasGo తెరవండి."
PUSH_UPI_PAYMENT_CLAIMED_EN = "Someone says they paid you by UPI. Open NivasGo to confirm."
PUSH_UPI_PAYMENT_CLAIMED_TE = "మీకు UPI ద్వారా చెల్లించినట్లు ఒకరు చెప్పారు. నిర్ధారించడానికి NivasGo తెరవండి."
PUSH_UPI_REFUND_DUE_EN = "A refund is due. Open NivasGo to record it."
PUSH_UPI_REFUND_DUE_TE = "ఒక వాపసు చేయాలి. నమోదు చేయడానికి NivasGo తెరవండి."
PUSH_UPI_REFUND_ESCALATED_EN = "NivasGo support is following up your refund. Open NivasGo for the details."
PUSH_UPI_REFUND_ESCALATED_TE = "మీ వాపసును NivasGo సపోర్ట్ చూస్తోంది. వివరాల కోసం NivasGo తెరవండి."
PUSH_UPI_REFUND_ESCALATED_OWNER_EN = "A refund is overdue. Open NivasGo to record it."
PUSH_UPI_REFUND_ESCALATED_OWNER_TE = "ఒక వాపసు ఆలస్యమైంది. నమోదు చేయడానికి NivasGo తెరవండి."
PUSH_PAYMENT_CHARGEBACK_EN = "A payment was disputed with a bank. Open NivasGo for the details."
PUSH_PAYMENT_CHARGEBACK_TE = "ఒక చెల్లింపుపై బ్యాంకులో వివాదం వచ్చింది. వివరాల కోసం NivasGo తెరవండి."
PUSH_PAYMENT_CHARGEBACK_LOST_EN = "A payment dispute was decided. Open NivasGo for the details."
PUSH_PAYMENT_CHARGEBACK_LOST_TE = "ఒక చెల్లింపు వివాదంపై నిర్ణయం వచ్చింది. వివరాల కోసం NivasGo తెరవండి."
PUSH_PAYMENT_ACCOUNT_CHANGE_EN = "NivasGo was asked to change your payout account. Open NivasGo to check it."
PUSH_PAYMENT_ACCOUNT_CHANGE_TE = "మీ పేఅవుట్ ఖాతా మార్చమని NivasGoకు అభ్యర్థన వచ్చింది. చూడటానికి NivasGo తెరవండి."
PUSH_UPI_NOT_RECEIVED_EN = "A UPI payment of yours was not received. Open NivasGo to see the reason."
PUSH_UPI_NOT_RECEIVED_TE = "మీ UPI చెల్లింపు ఒకటి అందలేదు. కారణం చూడటానికి NivasGo తెరవండి."
PUSH_UPI_PROBLEM_RESOLVED_EN = "NivasGo support answered the problem you reported with a UPI payment. We sent you the answer by message."
PUSH_UPI_PROBLEM_RESOLVED_TE = "UPI చెల్లింపుపై మీరు చెప్పిన సమస్యకు NivasGo సహాయ బృందం జవాబు ఇచ్చింది. జవాబును మీకు సందేశంగా పంపాము."
PUSH_TEXT = {
    "waitlist.bed_open": (PUSH_WAITLIST_OPEN_EN, PUSH_WAITLIST_OPEN_TE),
    "visit.requested": (PUSH_VISIT_REQUESTED_EN, PUSH_VISIT_REQUESTED_TE),
    "visit.time_accepted": (PUSH_VISIT_TIME_ACCEPTED_EN, PUSH_VISIT_TIME_ACCEPTED_TE),
    "visit.cancelled": (PUSH_VISIT_CANCELLED_EN, PUSH_VISIT_CANCELLED_TE),
    "visit.confirmed": (PUSH_VISIT_CONFIRMED_EN, PUSH_VISIT_CONFIRMED_TE),
    "visit.new_time_proposed": (PUSH_VISIT_NEW_TIME_PROPOSED_EN, PUSH_VISIT_NEW_TIME_PROPOSED_TE),
    "visit.declined": (PUSH_VISIT_DECLINED_EN, PUSH_VISIT_DECLINED_TE),
    "visit.expired": (PUSH_VISIT_EXPIRED_EN, PUSH_VISIT_EXPIRED_TE),
    "booking.requested": (PUSH_BOOKING_REQUESTED_EN, PUSH_BOOKING_REQUESTED_TE),
    "booking.accepted": (PUSH_BOOKING_ACCEPTED_EN, PUSH_BOOKING_ACCEPTED_TE),
    "booking.declined": (PUSH_BOOKING_DECLINED_EN, PUSH_BOOKING_DECLINED_TE),
    "booking.confirmed": (PUSH_BOOKING_CONFIRMED_EN, PUSH_BOOKING_CONFIRMED_TE),
    "booking.cancelled": (PUSH_BOOKING_CANCELLED_EN, PUSH_BOOKING_CANCELLED_TE),
    "booking.expired": (PUSH_BOOKING_EXPIRED_EN, PUSH_BOOKING_EXPIRED_TE),
    "booking.hold_released": (PUSH_BOOKING_HOLD_RELEASED_EN, PUSH_BOOKING_HOLD_RELEASED_TE),
    "review.published": (PUSH_REVIEW_PUBLISHED_EN, PUSH_REVIEW_PUBLISHED_TE),
    "review.rejected": (PUSH_REVIEW_REJECTED_EN, PUSH_REVIEW_REJECTED_TE),
    "review.new": (PUSH_REVIEW_NEW_EN, PUSH_REVIEW_NEW_TE),
    "compliance.rejected": (PUSH_COMPLIANCE_REJECTED_EN, PUSH_COMPLIANCE_REJECTED_TE),
    "listing.suspended": (PUSH_LISTING_SUSPENDED_EN, PUSH_LISTING_SUSPENDED_TE),
    "dispute.resolved": (PUSH_DISPUTE_RESOLVED_EN, PUSH_DISPUTE_RESOLVED_TE),
    "data_request.closed": (PUSH_DATA_REQUEST_CLOSED_EN, PUSH_DATA_REQUEST_CLOSED_TE),
    "authority.access_notice": (PUSH_AUTHORITY_ACCESS_NOTICE_EN, PUSH_AUTHORITY_ACCESS_NOTICE_TE),
    "payment.refund": (PUSH_PAYMENT_REFUND_EN, PUSH_PAYMENT_REFUND_TE),
    "upi.added": (PUSH_UPI_ADDED_EN, PUSH_UPI_ADDED_TE),
    "upi.removed": (PUSH_UPI_REMOVED_EN, PUSH_UPI_REMOVED_TE),
    "upi.checked": (PUSH_UPI_CHECKED_EN, PUSH_UPI_CHECKED_TE),
    "upi.check_failed": (PUSH_UPI_CHECK_FAILED_EN, PUSH_UPI_CHECK_FAILED_TE),
    "upi.changed": (PUSH_UPI_CHANGED_EN, PUSH_UPI_CHANGED_TE),
    "upi.payment_claimed": (PUSH_UPI_PAYMENT_CLAIMED_EN, PUSH_UPI_PAYMENT_CLAIMED_TE),
    "upi.not_received": (PUSH_UPI_NOT_RECEIVED_EN, PUSH_UPI_NOT_RECEIVED_TE),
    "upi.problem_resolved": (PUSH_UPI_PROBLEM_RESOLVED_EN, PUSH_UPI_PROBLEM_RESOLVED_TE),
    "upi.refund_due": (PUSH_UPI_REFUND_DUE_EN, PUSH_UPI_REFUND_DUE_TE),
    "upi.refund_escalated": (PUSH_UPI_REFUND_ESCALATED_EN, PUSH_UPI_REFUND_ESCALATED_TE),
    "upi.refund_escalated_owner": (PUSH_UPI_REFUND_ESCALATED_OWNER_EN, PUSH_UPI_REFUND_ESCALATED_OWNER_TE),
    "payment.chargeback": (PUSH_PAYMENT_CHARGEBACK_EN, PUSH_PAYMENT_CHARGEBACK_TE),
    "payment.chargeback_lost": (PUSH_PAYMENT_CHARGEBACK_LOST_EN, PUSH_PAYMENT_CHARGEBACK_LOST_TE),
    "payment_account.change_requested": (PUSH_PAYMENT_ACCOUNT_CHANGE_EN, PUSH_PAYMENT_ACCOUNT_CHANGE_TE),
}


# Owner request events whose push carries the link of the request (the app opens it), and the SMS text that carries it.
# Email wording for request events, where the SMS-style text would read badly in an email: short lines, the facts one
# per line, the link last (it becomes the button, app/notifications/email_layout.py).
VISIT_REQUESTED_EMAIL_EN = "{name} wants to visit {property}.\n\nWhen: {when}\n\nConfirm the time or suggest another one in NivasGo.\n\n{link}"
VISIT_REQUESTED_EMAIL_TE = "{property}ను {name} చూడాలనుకుంటున్నారు.\n\nసమయం: {when}\n\nNivasGoలో సమయాన్ని నిర్ధారించండి లేదా వేరే సమయం సూచించండి.\n\n{link}"
VISIT_CONFIRMED_EMAIL_EN = "Your visit to {property} is confirmed.\n\nWhen: {when}\nAddress: {address}\nPhone: {phone}\n\n{link}"
VISIT_CONFIRMED_EMAIL_TE = "{property} సందర్శన నిర్ధారించబడింది.\n\nసమయం: {when}\nచిరునామా: {address}\nఫోన్: {phone}\n\n{link}"
BOOKING_REQUESTED_EMAIL_EN = "{name} sent a request to book {property}.\n\nRoom: {room}\nMove-in: {move_in}\n\nAccept or decline it in NivasGo."
BOOKING_REQUESTED_EMAIL_TE = "{property}లో బుక్ చేయడానికి {name} అభ్యర్థన పంపారు.\n\nగది: {room}\nచేరిక: {move_in}\n\nNivasGoలో అంగీకరించండి లేదా తిరస్కరించండి."
BOOKING_ACCEPTED_EMAIL_EN = "{property} accepted your request to book and is holding a bed for you.\n\nBooking amount: {amount}\nPay by: {pay_by}\n\nPay the booking amount by then to confirm your bed.\n\n{link}"
BOOKING_ACCEPTED_EMAIL_TE = "{property} మీ బుకింగ్ అభ్యర్థనను అంగీకరించి మీ కోసం బెడ్ ఉంచారు.\n\nబుకింగ్ మొత్తం: {amount}\nచెల్లించాల్సిన గడువు: {pay_by}\n\nమీ బెడ్ నిర్ధారించడానికి ఆ లోపు బుకింగ్ మొత్తం చెల్లించండి.\n\n{link}"
EMAIL_TEXT = {
    "visit.requested": (VISIT_REQUESTED_EMAIL_EN, VISIT_REQUESTED_EMAIL_TE),
    "visit.confirmed": (VISIT_CONFIRMED_EMAIL_EN, VISIT_CONFIRMED_EMAIL_TE),
    "booking.requested": (BOOKING_REQUESTED_EMAIL_EN, BOOKING_REQUESTED_EMAIL_TE),
    "booking.accepted": (BOOKING_ACCEPTED_EMAIL_EN, BOOKING_ACCEPTED_EMAIL_TE),
}
LINKED_PUSH_EVENTS = frozenset({"visit.requested", "booking.requested"})
SMS_TEXT = {"booking.requested": (BOOKING_REQUESTED_SMS_EN, BOOKING_REQUESTED_SMS_TE)}


def _email_template(event: str, lang: str, body: str, category: str, variables: tuple[str, ...],
                    subject: str) -> TemplateDef:
    """A request event's email: its EMAIL_TEXT wording if it has one (an owner's alert always carries the link)."""
    if event in EMAIL_TEXT:
        body = EMAIL_TEXT[event][0 if lang == "en" else 1]
        if "{link}" in body and "link" not in variables:
            variables = (*variables, "link")
    return TemplateDef(event, "email_ses", lang, body, category, variables, subject=subject)


def _request_templates() -> list[TemplateDef]:
    out = []
    for event, (category, variables, en, te, subj_en, subj_te) in REQUEST_EVENTS.items():
        slug = event.replace(".", "_")
        for lang, body, subject in (("en", en, subj_en), ("te", te, subj_te)):
            sms_body, sms_vars = body, variables
            if event in SMS_TEXT:
                sms_body = SMS_TEXT[event][0 if lang == "en" else 1]
                sms_vars = (*variables, "link")
            out += [
                TemplateDef(event, "sms_dlt", lang, sms_body, category, sms_vars, f"{PLACEHOLDER}-DLT-{slug.upper()}-{lang.upper()}"),
                TemplateDef(event, "whatsapp", lang, body, category, variables, f"{PLACEHOLDER}_{slug}_v1"),
                _email_template(event, lang, body, category, variables, subject),
            ]
        # The phone app (docs/adr/0024): sent besides SMS/WhatsApp/email when the person is signed in. Generic
        # text only; the one variable is the link, which goes in the push's data (the screen to open).
        push_vars = ("link",) if "link" in variables or event in LINKED_PUSH_EVENTS else ()
        for lang, text in zip(("en", "te"), PUSH_TEXT[event], strict=True):
            out.append(TemplateDef(event, "push_expo", lang, text, category, push_vars, subject=PUSH_TITLE))
    return out


CATALOG += _request_templates()

# Authority access set-up (docs/adr/0023): every other platform admin is emailed when an organisation is
# created or an officer is given authority_user, so no one sets up police access alone.
AUTH_ORG_CREATED_EN = ("NivasGo admin: {by} created the authority organisation {org}. If you did not expect this, "
                       "check it in the admin console (Authority organisations) and raise it with the team.")
AUTH_ORG_CREATED_TE = ("NivasGo అడ్మిన్: {by} అధికార సంస్థ {org} ను సృష్టించారు. మీరు దీన్ని ఊహించకపోతే, అడ్మిన్ "
                       "కన్సోల్‌లో (అధికార సంస్థలు) చూసి బృందానికి తెలియజేయండి.")
AUTH_OFFICER_ADDED_EN = ("NivasGo admin: {by} gave {officer} access to the authority portal for {org}. If you did "
                         "not expect this, check it in the admin console (Authority organisations) and raise it "
                         "with the team.")
AUTH_OFFICER_ADDED_TE = ("NivasGo అడ్మిన్: {org} కోసం {officer}కు అధికార పోర్టల్ యాక్సెస్‌ను {by} ఇచ్చారు. మీరు దీన్ని "
                         "ఊహించకపోతే, అడ్మిన్ కన్సోల్‌లో (అధికార సంస్థలు) చూసి బృందానికి తెలియజేయండి.")
for _lang, _org, _off in (("en", AUTH_ORG_CREATED_EN, AUTH_OFFICER_ADDED_EN),
                          ("te", AUTH_ORG_CREATED_TE, AUTH_OFFICER_ADDED_TE)):
    CATALOG += [
        TemplateDef("admin.authority_org_created", "email_ses", _lang, _org, "security", ("by", "org"),
                    subject="NivasGo: authority organisation created" if _lang == "en"
                    else "NivasGo: అధికార సంస్థ సృష్టించబడింది", priority="urgent"),
        TemplateDef("admin.authority_officer_added", "email_ses", _lang, _off, "security", ("by", "officer", "org"),
                    subject="NivasGo: authority officer added" if _lang == "en"
                    else "NivasGo: అధికార సంస్థ అధికారి చేర్చబడ్డారు", priority="urgent"),
    ]

# Security notices (docs/adr/0026). No variables: the same text whatever happened, nothing about the file or
# the device, so the SMS/WhatsApp templates register once.
UPLOAD_QUARANTINED_EN = "NivasGo: A file uploaded from your account or for your property failed our virus check, so it was removed. Please upload a clean copy. If this happens again, scan your phone or computer for viruses."
UPLOAD_QUARANTINED_TE = "NivasGo: మీ ఖాతా నుండి లేదా మీ ప్రాపర్టీ కోసం అప్‌లోడ్ చేసిన ఒక ఫైల్ మా వైరస్ తనిఖీలో విఫలమైంది, కాబట్టి దాన్ని తొలగించాము. దయచేసి సురక్షితమైన కాపీని అప్‌లోడ్ చేయండి. ఇది మళ్లీ జరిగితే, మీ ఫోన్ లేదా కంప్యూటర్‌ను వైరస్‌ల కోసం స్కాన్ చేయండి."
NEW_DEVICE_EN = "NivasGo: Your account was just logged in on a new device. If this was you, ignore this message. If not, contact NivasGo support at once."
NEW_DEVICE_TE = "NivasGo: మీ ఖాతాలోకి ఇప్పుడే కొత్త పరికరం నుండి లాగిన్ అయ్యారు. అది మీరే అయితే ఈ సందేశాన్ని పట్టించుకోవద్దు. కాకపోతే వెంటనే NivasGo సహాయాన్ని సంప్రదించండి."
# The new-device email (devices._tell_new_device): which device and when (IST), and the reset button. No IP address
# and no city (NivasGo has no IP-to-location lookup). SMS and WhatsApp keep the registered no-variable text above.
NEW_DEVICE_EMAIL_EN = "Your NivasGo account was just logged in on a new device.\n\nDevice: {device}\nWhen: {when} IST\n\nIf this was you, you don't need to do anything. If it wasn't, reset your password now: that also logs you out on every other device.\n\n{link}"
NEW_DEVICE_EMAIL_TE = "మీ NivasGo ఖాతాలోకి ఇప్పుడే కొత్త పరికరం నుండి లాగిన్ అయ్యారు.\n\nపరికరం: {device}\nసమయం: {when} IST\n\nఅది మీరే అయితే ఏమీ చేయనక్కర్లేదు. కాకపోతే ఇప్పుడే మీ పాస్‌వర్డ్ రీసెట్ చేయండి: అది మిగతా అన్ని పరికరాల నుండి కూడా లాగ్ అవుట్ చేస్తుంది.\n\n{link}"
NEW_DEVICE_SUBJECT_EN = "New login to your NivasGo account"
NEW_DEVICE_SUBJECT_TE = "మీ NivasGo ఖాతాలోకి కొత్త లాగిన్"
NEW_DEVICE_VARIABLES = ("device", "when", "link")
PUSH_UPLOAD_QUARANTINED_EN = "A file failed our virus check and was removed. Open NivasGo for the details."
PUSH_UPLOAD_QUARANTINED_TE = "ఒక ఫైల్ వైరస్ తనిఖీలో విఫలమై తొలగించబడింది. వివరాల కోసం NivasGo తెరవండి."
PUSH_NEW_DEVICE_EN = "Your account was logged in on a new device. Open NivasGo if this was not you."
PUSH_NEW_DEVICE_TE = "మీ ఖాతాలోకి కొత్త పరికరం నుండి లాగిన్ అయ్యారు. అది మీరు కాకపోతే NivasGo తెరవండి."
MALWARE_ADMIN_EN = "NivasGo admin: the virus scan quarantined upload {upload} ({purpose}, {signature}). The uploader and the owner were told. Details: audit log, action upload.quarantined."
MALWARE_ADMIN_TE = "NivasGo అడ్మిన్: వైరస్ తనిఖీ అప్‌లోడ్ {upload} ({purpose}, {signature})ను క్వారంటైన్ చేసింది. అప్‌లోడ్ చేసినవారికి, యజమానికి తెలియజేశాము. వివరాలు: ఆడిట్ లాగ్, చర్య upload.quarantined."
for _lang, _upload, _device, _p_upload, _p_device, _admin in (
        ("en", UPLOAD_QUARANTINED_EN, NEW_DEVICE_EN, PUSH_UPLOAD_QUARANTINED_EN, PUSH_NEW_DEVICE_EN, MALWARE_ADMIN_EN),
        ("te", UPLOAD_QUARANTINED_TE, NEW_DEVICE_TE, PUSH_UPLOAD_QUARANTINED_TE, PUSH_NEW_DEVICE_TE, MALWARE_ADMIN_TE)):
    for _event, _body, _push, _subject in (
            ("upload.quarantined", _upload, _p_upload,
             "a file failed the virus check" if _lang == "en" else "ఒక ఫైల్ వైరస్ తనిఖీలో విఫలమైంది"),
            ("account.new_device", _device, _p_device,
             "new device logged in" if _lang == "en" else "కొత్త పరికరం నుండి లాగిన్")):
        _slug = _event.replace(".", "_")
        CATALOG += [
            TemplateDef(_event, "sms_dlt", _lang, _body, "security", (),
                        f"{PLACEHOLDER}-DLT-{_slug.upper()}-{_lang.upper()}", priority="urgent"),
            TemplateDef(_event, "whatsapp", _lang, _body, "security", (), f"{PLACEHOLDER}_{_slug}_v1",
                        priority="urgent"),
            TemplateDef(_event, "email_ses", _lang, _body, "security", (), subject=f"NivasGo: {_subject}",
                        priority="urgent") if _event != "account.new_device" else
            TemplateDef(_event, "email_ses", _lang, NEW_DEVICE_EMAIL_EN if _lang == "en" else NEW_DEVICE_EMAIL_TE,
                        "security", NEW_DEVICE_VARIABLES, priority="urgent",
                        subject=NEW_DEVICE_SUBJECT_EN if _lang == "en" else NEW_DEVICE_SUBJECT_TE),
            TemplateDef(_event, "push_expo", _lang, _push, "security", (), subject=PUSH_TITLE, priority="urgent"),
        ]
    CATALOG.append(TemplateDef("admin.malware_found", "email_ses", _lang, _admin, "security",
                               ("upload", "purpose", "signature"), priority="urgent",
                               subject="NivasGo: file quarantined" if _lang == "en"
                               else "NivasGo: ఫైల్ క్వారంటైన్ చేయబడింది"))

# Password notices by push (the app installed), and "a password was set" for an account that had none (sign-up
# excluded). Sent by verified email and push; SMS/WhatsApp only when the account has neither (devices.tell_account).
PASSWORD_SET_EN = "NivasGo: A password was set on your account, so you can now log in with it. If you did not do this, contact NivasGo support at once."
PASSWORD_SET_TE = "NivasGo: మీ ఖాతాకు పాస్‌వర్డ్ సెట్ చేయబడింది, ఇకపై దానితో లాగిన్ అవ్వచ్చు. మీరు చేయకపోతే వెంటనే NivasGo సహాయాన్ని సంప్రదించండి."
PUSH_PASSWORD_CHANGED_EN = "Your password was changed. Open NivasGo if this was not you."
PUSH_PASSWORD_CHANGED_TE = "మీ పాస్‌వర్డ్ మార్చబడింది. అది మీరు కాకపోతే NivasGo తెరవండి."
PUSH_PASSWORD_SET_EN = "A password was set on your account. Open NivasGo if this was not you."
PUSH_PASSWORD_SET_TE = "మీ ఖాతాకు పాస్‌వర్డ్ సెట్ చేయబడింది. అది మీరు కాకపోతే NivasGo తెరవండి."
for _lang, _set, _p_changed, _p_set in (("en", PASSWORD_SET_EN, PUSH_PASSWORD_CHANGED_EN, PUSH_PASSWORD_SET_EN),
                                        ("te", PASSWORD_SET_TE, PUSH_PASSWORD_CHANGED_TE, PUSH_PASSWORD_SET_TE)):
    CATALOG += [
        TemplateDef("account.password_changed", "push_expo", _lang, _p_changed, "security", (), subject=PUSH_TITLE,
                    priority="urgent"),
        TemplateDef("account.password_set", "email_ses", _lang, _set, "security", (), priority="urgent",
                    subject="Your NivasGo password was set" if _lang == "en"
                    else "మీ NivasGo పాస్‌వర్డ్ సెట్ చేయబడింది"),
        TemplateDef("account.password_set", "push_expo", _lang, _p_set, "security", (), subject=PUSH_TITLE,
                    priority="urgent"),
        TemplateDef("account.password_set", "sms_dlt", _lang, _set, "security", (),
                    f"{PLACEHOLDER}-DLT-ACCOUNT_PASSWORD_SET-{_lang.upper()}", priority="urgent"),
        TemplateDef("account.password_set", "whatsapp", _lang, _set, "security", (),
                    f"{PLACEHOLDER}_account_password_set_v1", priority="urgent"),
    ]

# Owner-app waitlist double opt-in (/app): a confirm link by email or a code by SMS. Only confirmed entries get
# the launch notice; unconfirmed ones are deleted after 7 days.
CATALOG += [
    TemplateDef("app_waitlist.confirm", "email_ses", "en",
                "Confirm that you want to hear when the NivasGo owner app is in the app stores: {link} . If you did "
                "not ask, ignore this email; we delete unconfirmed requests after 7 days.",
                "support", ("link",), subject="Confirm: NivasGo owner app", sensitive=True),
    TemplateDef("app_waitlist.confirm", "email_ses", "te",
                "NivasGo యజమాని యాప్ యాప్ స్టోర్లలోకి వచ్చినప్పుడు తెలియాలంటే నిర్ధారించండి: {link} . మీరు అడగకపోతే ఈ "
                "ఇమెయిల్‌ను పట్టించుకోకండి; నిర్ధారించని అభ్యర్థనలను 7 రోజుల తర్వాత తొలగిస్తాం.",
                "support", ("link",), subject="నిర్ధారించండి: NivasGo యజమాని యాప్", sensitive=True),
    TemplateDef("app_waitlist.code", "sms_dlt", "en",
                "{code} is your NivasGo code to confirm the owner app waitlist. Do not share it.",
                "support", ("code",), f"{PLACEHOLDER}-DLT-APP-WAITLIST-CODE-EN", priority="urgent", sensitive=True),
    TemplateDef("app_waitlist.code", "sms_dlt", "te",
                "యజమాని యాప్ వెయిట్‌లిస్ట్ నిర్ధారణకు మీ NivasGo కోడ్ {code}. ఎవరికీ చెప్పకండి.",
                "support", ("code",), f"{PLACEHOLDER}-DLT-APP-WAITLIST-CODE-TE", priority="urgent", sensitive=True),
]
for _lang, _text, _subject in (
        ("en", "More than {count} messages came in through Contact us in the last hour. They are all stored; check "
               "the Support queue for spam.", "NivasGo: many Contact us messages"),
        ("te", "గత గంటలో “మమ్మల్ని సంప్రదించండి” ద్వారా {count} కంటే ఎక్కువ సందేశాలు వచ్చాయి. అన్నీ నిల్వ అయ్యాయి; స్పామ్ కోసం "
               "సహాయ క్యూ చూడండి.", "NivasGo: “మమ్మల్ని సంప్రదించండి” నుండి చాలా సందేశాలు")):
    CATALOG.append(TemplateDef("admin.support_flood", "email_ses", _lang, _text, "security", ("count",),
                               priority="urgent", subject=_subject))

# Admin Integrations page: a test message to the signed-in admin, on any channel (incl. push).
INTEGRATION_TEST_EN = "NivasGo test message ({channel}). If you can read this, the channel works."
INTEGRATION_TEST_TE = "NivasGo పరీక్ష సందేశం ({channel}). ఇది చదవగలిగితే, ఈ మార్గం పనిచేస్తోంది."
PUSH_INTEGRATION_TEST_EN = "NivasGo test alert. If you can read this, alerts on this phone work."
PUSH_INTEGRATION_TEST_TE = "NivasGo పరీక్ష అలర్ట్. ఇది చదవగలిగితే, ఈ ఫోన్‌లో అలర్ట్‌లు పనిచేస్తున్నాయి."
for _lang, _body in (("en", INTEGRATION_TEST_EN), ("te", INTEGRATION_TEST_TE)):
    CATALOG += [
        TemplateDef("integration.test", "sms_dlt", _lang, _body, "security", ("channel",),
                    f"{PLACEHOLDER}-DLT-INTEGRATION_TEST-{_lang.upper()}", priority="urgent"),
        TemplateDef("integration.test", "whatsapp", _lang, _body, "security", ("channel",),
                    f"{PLACEHOLDER}_integration_test_v1", priority="urgent"),
        TemplateDef("integration.test", "email_ses", _lang, _body, "security", ("channel",),
                    subject="NivasGo: test message", priority="urgent"),
        TemplateDef("integration.test", "push_expo", _lang, PUSH_INTEGRATION_TEST_EN if _lang == "en"
                    else PUSH_INTEGRATION_TEST_TE, "security", (), subject=PUSH_TITLE, priority="urgent"),
    ]


# --- owner plans (docs/adr/0031): to the owner by email (verified) and in the app. Telugu as one line each.
BILLING = {
    "billing.free_ending": (
        ("plan", "date", "amount", "link"),
        "Your free {plan} period on NivasGo ends on {date}. After that the plan is {amount} (incl. GST). Change or keep it: {link}",
        "NivasGoలో మీ ఉచిత {plan} కాలం {date}న ముగుస్తుంది. ఆ తర్వాత ప్లాన్ ధర {amount} (GSTతో కలిపి). మార్చుకోండి లేదా కొనసాగించండి: {link}",
        "Your free period ends {date}", "మీ ఉచిత కాలం {date}న ముగుస్తుంది"),
    "billing.price_increase": (
        ("plan", "old", "new", "date", "link"),
        "Notice: your NivasGo {plan} plan will cost {new} instead of {old} (before GST) from your bill on {date}. Until then nothing changes. See or change your plan: {link}",
        "నోటీసు: {date} నాటి మీ బిల్లు నుండి NivasGo {plan} ప్లాన్ ధర {old} బదులు {new} (GST కాకుండా) అవుతుంది. అప్పటివరకు ఏమీ మారదు. మీ ప్లాన్ చూడండి లేదా మార్చండి: {link}",
        "Your plan price changes on {date}", "{date}న మీ ప్లాన్ ధర మారుతుంది"),
    "billing.invoice_due": (
        ("number", "amount", "date", "link"),
        "NivasGo bill {number} for {amount} is due. Please pay by {date}; after that your account moves to the Free plan (your listings and residents stay). Pay: {link}",
        "NivasGo బిల్లు {number} మొత్తం {amount} చెల్లించాలి. దయచేసి {date}లోపు చెల్లించండి; ఆ తర్వాత మీ ఖాతా ఉచిత ప్లాన్‌కు మారుతుంది (మీ లిస్టింగ్‌లు, నివాసితులు అలాగే ఉంటారు). చెల్లించండి: {link}",
        "Bill {number} is due", "బిల్లు {number} చెల్లించాలి"),
    "billing.moved_to_free": (
        ("plan", "link"),
        "Your NivasGo {plan} bill was not paid, so your account is now on the Free plan. Your listings, residents and records are all still there. Choose a plan again any time: {link}",
        "మీ NivasGo {plan} బిల్లు చెల్లించనందున మీ ఖాతా ఇప్పుడు ఉచిత ప్లాన్‌లో ఉంది. మీ లిస్టింగ్‌లు, నివాసితులు, రికార్డులు అన్నీ అలాగే ఉన్నాయి. ఎప్పుడైనా మళ్లీ ప్లాన్ ఎంచుకోండి: {link}",
        "Your account is on the Free plan", "మీ ఖాతా ఉచిత ప్లాన్‌లో ఉంది"),
    "billing.paid": (
        ("number", "amount", "link"),
        "NivasGo: {amount} received for bill {number}. Thank you. Your GST invoice: {link}",
        "NivasGo: బిల్లు {number} కోసం {amount} అందింది. ధన్యవాదాలు. మీ GST ఇన్వాయిస్: {link}",
        "Payment received for {number}", "{number} కోసం చెల్లింపు అందింది"),
}
# In the app: generic text; the link opens Plan & billing.
BILLING_PUSH = {
    "billing.free_ending": ("Your free period is ending soon. Open Plan & billing to keep or change your plan.",
                            "మీ ఉచిత కాలం త్వరలో ముగుస్తుంది. మీ ప్లాన్ కొనసాగించడానికి లేదా మార్చడానికి ప్లాన్ & బిల్లింగ్ తెరవండి."),
    "billing.price_increase": ("Your plan price is changing. Open Plan & billing to see when and by how much.",
                               "మీ ప్లాన్ ధర మారుతోంది. ఎప్పుడు, ఎంత అనేది చూడటానికి ప్లాన్ & బిల్లింగ్ తెరవండి."),
    "billing.invoice_due": ("A NivasGo bill is due. Open Plan & billing to pay it.",
                            "NivasGo బిల్లు చెల్లించాలి. చెల్లించడానికి ప్లాన్ & బిల్లింగ్ తెరవండి."),
    "billing.moved_to_free": ("Your account is now on the Free plan. Your listings and residents are all still there.",
                              "మీ ఖాతా ఇప్పుడు ఉచిత ప్లాన్‌లో ఉంది. మీ లిస్టింగ్‌లు, నివాసితులు అన్నీ అలాగే ఉన్నాయి."),
    "billing.paid": ("Payment received. Your GST invoice is in Plan & billing.",
                     "చెల్లింపు అందింది. మీ GST ఇన్వాయిస్ ప్లాన్ & బిల్లింగ్‌లో ఉంది."),
}
for _event, (_vars, _en, _te, _subj_en, _subj_te) in BILLING.items():
    for _lang, _body, _subj, _push in (("en", _en, _subj_en, BILLING_PUSH[_event][0]),
                                       ("te", _te, _subj_te, BILLING_PUSH[_event][1])):
        CATALOG += [
            TemplateDef(_event, "email_ses", _lang, _body, "payments", _vars, subject=f"NivasGo: {_subj}"),
            TemplateDef(_event, "push_expo", _lang, _push, "payments", ("link",), subject=PUSH_TITLE),
        ]


# Plan limits (docs/adr/0031 §11): when a 30-day notice starts, and 7 days before it ends. {what} is the limit in
# the owner's language (app/plan_limits.py WHAT). Email (verified) and push; never SMS.
PLAN_LIMIT_STARTED_EN = "Your NivasGo {plan} plan allows {allowed} {what}; you have {have}. Nothing you have now is affected. From {date} you can't add more {what} unless you choose a bigger plan. See plans: {link}"
PLAN_LIMIT_STARTED_TE = "మీ NivasGo {plan} ప్లాన్‌లో {allowed} {what} వరకు అనుమతి ఉంది; మీకు {have} ఉన్నాయి. ఇప్పుడు ఉన్నవాటిపై ఎలాంటి ప్రభావం లేదు. {date} నుండి పెద్ద ప్లాన్ ఎంచుకోకపోతే కొత్త {what} జోడించలేరు. ప్లాన్‌లు చూడండి: {link}"
PLAN_LIMIT_STARTED_SUBJECT_EN = "You have more than your plan allows"
PLAN_LIMIT_STARTED_SUBJECT_TE = "మీ ప్లాన్ అనుమతించిన దానికంటే మీకు ఎక్కువ ఉన్నాయి"
PLAN_LIMIT_STARTED_PUSH_EN = "You have more than your plan allows. Nothing you have now is affected. Open Plan & billing to see what changes and when."
PLAN_LIMIT_STARTED_PUSH_TE = "మీ ప్లాన్ అనుమతించిన దానికంటే మీకు ఎక్కువ ఉన్నాయి. ఇప్పుడు ఉన్నవాటిపై ఎలాంటి ప్రభావం లేదు. ఏమి, ఎప్పుడు మారుతుందో చూడటానికి ప్లాన్ & బిల్లింగ్ తెరవండి."
PLAN_LIMIT_ENDING_EN = "Reminder: from {date} you can't add more {what} on your NivasGo {plan} plan. It allows {allowed}; you have {have}. Nothing you have now is affected. To keep adding, choose a bigger plan: {link}"
PLAN_LIMIT_ENDING_TE = "గుర్తుచేస్తున్నాం: {date} నుండి మీ NivasGo {plan} ప్లాన్‌లో కొత్త {what} జోడించలేరు. ప్లాన్‌లో {allowed} వరకు అనుమతి ఉంది; మీకు {have} ఉన్నాయి. ఇప్పుడు ఉన్నవాటిపై ఎలాంటి ప్రభావం లేదు. జోడిస్తూ ఉండాలంటే పెద్ద ప్లాన్ ఎంచుకోండి: {link}"
PLAN_LIMIT_ENDING_SUBJECT_EN = "Soon you can't add more on your plan"
PLAN_LIMIT_ENDING_SUBJECT_TE = "త్వరలో మీ ప్లాన్‌లో కొత్తవి జోడించలేరు"
PLAN_LIMIT_ENDING_PUSH_EN = "In a few days you can't add more under your current plan. Open Plan & billing to choose a bigger plan."
PLAN_LIMIT_ENDING_PUSH_TE = "కొన్ని రోజుల్లో మీ ప్రస్తుత ప్లాన్‌లో కొత్తవి జోడించలేరు. పెద్ద ప్లాన్ ఎంచుకోవడానికి ప్లాన్ & బిల్లింగ్ తెరవండి."
for _lang, _start, _start_subj, _start_push, _end, _end_subj, _end_push in (
        ("en", PLAN_LIMIT_STARTED_EN, PLAN_LIMIT_STARTED_SUBJECT_EN, PLAN_LIMIT_STARTED_PUSH_EN, PLAN_LIMIT_ENDING_EN,
         PLAN_LIMIT_ENDING_SUBJECT_EN, PLAN_LIMIT_ENDING_PUSH_EN),
        ("te", PLAN_LIMIT_STARTED_TE, PLAN_LIMIT_STARTED_SUBJECT_TE, PLAN_LIMIT_STARTED_PUSH_TE, PLAN_LIMIT_ENDING_TE,
         PLAN_LIMIT_ENDING_SUBJECT_TE, PLAN_LIMIT_ENDING_PUSH_TE)):
    _vars = ("plan", "allowed", "have", "what", "date", "link")
    CATALOG += [
        TemplateDef("billing.plan_limit_started", "email_ses", _lang, _start, "payments", _vars,
                    subject=f"NivasGo: {_start_subj}"),
        TemplateDef("billing.plan_limit_started", "push_expo", _lang, _start_push, "payments", ("link",),
                    subject=PUSH_TITLE),
        TemplateDef("billing.plan_limit_ending", "email_ses", _lang, _end, "payments", _vars,
                    subject=f"NivasGo: {_end_subj}"),
        TemplateDef("billing.plan_limit_ending", "push_expo", _lang, _end_push, "payments", ("link",),
                    subject=PUSH_TITLE),
    ]

# The weekly reminder while an owner is still over a limit (Srini, 2026-12-07: the plan-limit warning left Today for
# Plan & billing plus this reminder). At most once every 7 days per owner; email (verified) and push; never SMS.
PLAN_LIMIT_WEEKLY_EN = "Reminder: you have more than your NivasGo {plan} plan allows. Nothing you have now is affected. See what changes and when, or choose a bigger plan: {link}"
PLAN_LIMIT_WEEKLY_TE = "గుర్తుచేస్తున్నాం: మీ NivasGo {plan} ప్లాన్ అనుమతించిన దానికంటే మీకు ఎక్కువ ఉన్నాయి. ఇప్పుడు ఉన్నవాటిపై ఎలాంటి ప్రభావం లేదు. ఏమి, ఎప్పుడు మారుతుందో చూడండి లేదా పెద్ద ప్లాన్ ఎంచుకోండి: {link}"
PLAN_LIMIT_WEEKLY_SUBJECT_EN = "You still have more than your plan allows"
PLAN_LIMIT_WEEKLY_SUBJECT_TE = "మీ ప్లాన్ అనుమతించిన దానికంటే మీకు ఇంకా ఎక్కువ ఉన్నాయి"
PLAN_LIMIT_WEEKLY_PUSH_EN = "You still have more than your plan allows. Nothing you have now is affected. Open Plan & billing to see what changes and when."
PLAN_LIMIT_WEEKLY_PUSH_TE = "మీ ప్లాన్ అనుమతించిన దానికంటే మీకు ఇంకా ఎక్కువ ఉన్నాయి. ఇప్పుడు ఉన్నవాటిపై ఎలాంటి ప్రభావం లేదు. ఏమి, ఎప్పుడు మారుతుందో చూడటానికి ప్లాన్ & బిల్లింగ్ తెరవండి."
for _lang, _body, _subj, _push in (
        ("en", PLAN_LIMIT_WEEKLY_EN, PLAN_LIMIT_WEEKLY_SUBJECT_EN, PLAN_LIMIT_WEEKLY_PUSH_EN),
        ("te", PLAN_LIMIT_WEEKLY_TE, PLAN_LIMIT_WEEKLY_SUBJECT_TE, PLAN_LIMIT_WEEKLY_PUSH_TE)):
    CATALOG += [
        TemplateDef("billing.plan_limit_weekly", "email_ses", _lang, _body, "payments", ("plan", "link"),
                    subject=f"NivasGo: {_subj}"),
        TemplateDef("billing.plan_limit_weekly", "push_expo", _lang, _push, "payments", ("link",),
                    subject=PUSH_TITLE),
    ]


# --- income & expenses (the money book, docs/adr/0032 §7): to the owner. A due expense by push and email; the
# monthly summary by email only. Telugu as one line each (REVIEW-te.md lists the constants).
BOOK_DUE_EN = "Due today at {property}: {item}, {amount}. Mark it paid or skip it with a reason: {link}"
BOOK_DUE_TE = "{property}లో ఈరోజు చెల్లించాల్సింది: {item}, {amount}. చెల్లించినట్లు గుర్తించండి లేదా కారణంతో దాటవేయండి: {link}"
BOOK_DUE_SUBJECT_EN = "An expense is due today"
BOOK_DUE_SUBJECT_TE = "ఈరోజు ఒక ఖర్చు చెల్లించాలి"
BOOK_DUE_PUSH_EN = "An expense is due today. Open Income & expenses to mark it paid."
BOOK_DUE_PUSH_TE = "ఈరోజు ఒక ఖర్చు చెల్లించాలి. చెల్లించినట్లు గుర్తించడానికి ఆదాయం & ఖర్చులు తెరవండి."
# {result} is the profit or the loss in Income & expenses' words, never "-₹" (app/book.py, result_text): "Profit
# (deposits not counted): ₹12,000" or "Spent more than received (deposits not counted): ₹2,450".
BOOK_SUMMARY_EN = "Your NivasGo summary for {month}: received {income}, spent {expenses}. {result}. Deposits held now: {deposits}. Reports and downloads: {link}"
BOOK_SUMMARY_TE = "{month} కోసం మీ NivasGo సారాంశం: వచ్చింది {income}, ఖర్చు {expenses}. {result}. ఇప్పుడు ఉన్న డిపాజిట్లు: {deposits}. నివేదికలు, డౌన్‌లోడ్‌లు: {link}"
BOOK_SUMMARY_SUBJECT_EN = "Your monthly summary"
BOOK_SUMMARY_SUBJECT_TE = "మీ నెలవారీ సారాంశం"
for _lang, _due, _due_subj, _push, _sum, _sum_subj in (
        ("en", BOOK_DUE_EN, BOOK_DUE_SUBJECT_EN, BOOK_DUE_PUSH_EN, BOOK_SUMMARY_EN, BOOK_SUMMARY_SUBJECT_EN),
        ("te", BOOK_DUE_TE, BOOK_DUE_SUBJECT_TE, BOOK_DUE_PUSH_TE, BOOK_SUMMARY_TE, BOOK_SUMMARY_SUBJECT_TE)):
    CATALOG += [
        TemplateDef("book.due_today", "email_ses", _lang, _due, "payments", ("property", "item", "amount", "link"),
                    subject=f"NivasGo: {_due_subj}"),
        TemplateDef("book.due_today", "push_expo", _lang, _push, "payments", ("link",), subject=PUSH_TITLE),
        TemplateDef("book.monthly_summary", "email_ses", _lang, _sum, "payments",
                    ("month", "income", "expenses", "result", "deposits", "link"), subject=f"NivasGo: {_sum_subj}"),
    ]

# Expense claims (docs/adr/0032 §2, §7): to the owner when one arrives, to the submitter when it is answered.
# Push and email (verified address) only; never SMS.
CLAIM_IN_EN = "{ref}: an expense of {amount} at {property} is waiting for your approval. Approve or reject it: {link}"
CLAIM_IN_TE = "{ref}: {property}లో {amount} ఖర్చు మీ ఆమోదం కోసం వేచి ఉంది. ఆమోదించండి లేదా తిరస్కరించండి: {link}"
CLAIM_IN_SUBJECT_EN = "An expense is waiting for your approval"
CLAIM_IN_SUBJECT_TE = "ఒక ఖర్చు మీ ఆమోదం కోసం వేచి ఉంది"
CLAIM_IN_PUSH_EN = "An expense is waiting for your approval. Open Expense claims to answer it."
CLAIM_IN_PUSH_TE = "ఒక ఖర్చు మీ ఆమోదం కోసం వేచి ఉంది. జవాబు ఇవ్వడానికి ఖర్చు క్లెయిమ్‌లు తెరవండి."
CLAIM_OK_EN = "{ref}: your expense of {amount} was approved. {link}"
CLAIM_OK_TE = "{ref}: మీ {amount} ఖర్చును ఆమోదించారు. {link}"
CLAIM_OK_SUBJECT_EN = "Your expense was approved"
CLAIM_OK_SUBJECT_TE = "మీ ఖర్చును ఆమోదించారు"
CLAIM_OK_PUSH_EN = "Your expense was approved."
CLAIM_OK_PUSH_TE = "మీ ఖర్చును ఆమోదించారు."
CLAIM_NO_EN = "{ref}: your expense of {amount} was not approved. Reason: {reason}. {link}"
CLAIM_NO_TE = "{ref}: మీ {amount} ఖర్చును ఆమోదించలేదు. కారణం: {reason}. {link}"
CLAIM_NO_SUBJECT_EN = "Your expense was not approved"
CLAIM_NO_SUBJECT_TE = "మీ ఖర్చును ఆమోదించలేదు"
CLAIM_NO_PUSH_EN = "Your expense was not approved. Open the app to see why."
CLAIM_NO_PUSH_TE = "మీ ఖర్చును ఆమోదించలేదు. కారణం చూడటానికి యాప్ తెరవండి."
for _lang, _in, _in_s, _in_p, _ok, _ok_s, _ok_p, _no, _no_s, _no_p in (
        ("en", CLAIM_IN_EN, CLAIM_IN_SUBJECT_EN, CLAIM_IN_PUSH_EN, CLAIM_OK_EN, CLAIM_OK_SUBJECT_EN, CLAIM_OK_PUSH_EN,
         CLAIM_NO_EN, CLAIM_NO_SUBJECT_EN, CLAIM_NO_PUSH_EN),
        ("te", CLAIM_IN_TE, CLAIM_IN_SUBJECT_TE, CLAIM_IN_PUSH_TE, CLAIM_OK_TE, CLAIM_OK_SUBJECT_TE, CLAIM_OK_PUSH_TE,
         CLAIM_NO_TE, CLAIM_NO_SUBJECT_TE, CLAIM_NO_PUSH_TE)):
    CATALOG += [
        TemplateDef("expense.claim_submitted", "email_ses", _lang, _in, "payments",
                    ("ref", "amount", "property", "link"), subject=f"NivasGo: {_in_s}"),
        TemplateDef("expense.claim_submitted", "push_expo", _lang, _in_p, "payments", ("link",), subject=PUSH_TITLE),
        TemplateDef("expense.claim_approved", "email_ses", _lang, _ok, "payments", ("ref", "amount", "link"),
                    subject=f"NivasGo: {_ok_s}"),
        TemplateDef("expense.claim_approved", "push_expo", _lang, _ok_p, "payments", ("link",), subject=PUSH_TITLE),
        TemplateDef("expense.claim_rejected", "email_ses", _lang, _no, "payments", ("ref", "amount", "reason", "link"),
                    subject=f"NivasGo: {_no_s}"),
        TemplateDef("expense.claim_rejected", "push_expo", _lang, _no_p, "payments", ("link",), subject=PUSH_TITLE),
    ]


# --- complaints (docs/adr/0032 §4, §7): push + email, never SMS. A new or reopened complaint goes to the owners
# and wardens; each change goes to the resident. Telugu as one line each (REVIEW-te.md lists the constants).
COMPLAINT_RAISED_EN = "New complaint {ref} at {property}, room {room}. See it and assign it: {link}"
COMPLAINT_RAISED_TE = "{property}లో గది {room} నుండి కొత్త ఫిర్యాదు {ref}. చూసి ఎవరికైనా అప్పగించండి: {link}"
COMPLAINT_RAISED_SUBJECT_EN = "A new complaint"
COMPLAINT_RAISED_SUBJECT_TE = "ఒక కొత్త ఫిర్యాదు"
COMPLAINT_RAISED_PUSH_EN = "A resident raised a complaint. Open Complaints to assign it."
COMPLAINT_RAISED_PUSH_TE = "ఒక నివాసి ఫిర్యాదు చేశారు. అప్పగించడానికి ఫిర్యాదులు తెరవండి."
COMPLAINT_UPDATED_EN = "Your complaint {ref} is now: {status}. See what happened: {link}"
COMPLAINT_UPDATED_TE = "మీ ఫిర్యాదు {ref} ఇప్పుడు: {status}. ఏమి జరిగిందో చూడండి: {link}"
COMPLAINT_UPDATED_SUBJECT_EN = "An update on your complaint"
COMPLAINT_UPDATED_SUBJECT_TE = "మీ ఫిర్యాదుపై అప్‌డేట్"
COMPLAINT_UPDATED_PUSH_EN = "There is an update on your complaint. Open NivasGo to see what happened."
COMPLAINT_UPDATED_PUSH_TE = "మీ ఫిర్యాదుపై అప్‌డేట్ ఉంది. ఏమి జరిగిందో చూడటానికి NivasGo తెరవండి."
for _lang, _r, _rs, _rp, _u, _us, _up in (
        ("en", COMPLAINT_RAISED_EN, COMPLAINT_RAISED_SUBJECT_EN, COMPLAINT_RAISED_PUSH_EN, COMPLAINT_UPDATED_EN,
         COMPLAINT_UPDATED_SUBJECT_EN, COMPLAINT_UPDATED_PUSH_EN),
        ("te", COMPLAINT_RAISED_TE, COMPLAINT_RAISED_SUBJECT_TE, COMPLAINT_RAISED_PUSH_TE, COMPLAINT_UPDATED_TE,
         COMPLAINT_UPDATED_SUBJECT_TE, COMPLAINT_UPDATED_PUSH_TE)):
    CATALOG += [
        TemplateDef("complaint.raised", "email_ses", _lang, _r, "owner_ops", ("ref", "property", "room", "link"),
                    subject=f"NivasGo: {_rs}"),
        TemplateDef("complaint.raised", "push_expo", _lang, _rp, "owner_ops", ("link",), subject=PUSH_TITLE),
        TemplateDef("complaint.updated", "email_ses", _lang, _u, "system", ("ref", "status", "link"),
                    subject=f"NivasGo: {_us}"),
        TemplateDef("complaint.updated", "push_expo", _lang, _up, "system", ("link",), subject=PUSH_TITLE),
    ]


# --- the email layout's words (app/notifications/email_layout.py) and each email's one button.
EMAIL_HI_TE = "నమస్తే,"
EMAIL_HI_NAME_TE = "నమస్తే {name},"
EMAIL_OPEN_TE = "NivasGoలో తెరవండి"
EMAIL_FALLBACK_TE = "బటన్ పని చేయకపోతే, ఈ లింక్ తెరవండి:"
EMAIL_WHY_TE = "మీ NivasGo ఖాతా లేదా NivasGoలో మీరు చేసిన అభ్యర్థన వల్ల ఈ ఇమెయిల్ వచ్చింది. ఈ చిరునామాకు జవాబులు చేరవు."
EMAIL_HELP_TE = "సహాయం కావాలా? మమ్మల్ని సంప్రదించండి"
# Who runs NivasGo (the same as packages/i18n/src/company.ts), for the email footer.
COMPANY_NAME = "DeepTrics Software Solutions Pvt Ltd"

EMAIL_LABELS = {
    "en": {"hi": "Hi,", "hi_name": "Hi {name},", "open": "Open in NivasGo",
           "fallback": "If the button doesn't work, open this link:",
           "why": "You got this email because of your NivasGo account or a request you made on NivasGo. "
                  "Replies to this address are not read.",
           "help": "Need help? Contact us", "terms": "Terms", "privacy": "Privacy", "grievance": "Grievance officer",
           "copyright": "© {year} NivasGo. Operated by {company}."},
    "te": {"hi": EMAIL_HI_TE, "hi_name": EMAIL_HI_NAME_TE, "open": EMAIL_OPEN_TE, "fallback": EMAIL_FALLBACK_TE,
           "why": EMAIL_WHY_TE, "help": EMAIL_HELP_TE, "terms": "నిబంధనలు", "privacy": "గోప్యత",
           "grievance": "ఫిర్యాదుల అధికారి", "copyright": "© {year} NivasGo. నిర్వహణ: {company}."},
}
BUTTON_VERIFY_EMAIL_TE = "ఇమెయిల్ ధృవీకరించండి"
BUTTON_RESET_PASSWORD_TE = "పాస్‌వర్డ్ రీసెట్ చేయండి"
BUTTON_LOG_IN_TE = "లాగిన్ అవ్వండి"
BUTTON_CONFIRM_VISIT_TE = "సందర్శన అభ్యర్థనను నిర్ధారించండి"
BUTTON_CONFIRM_BOOKING_TE = "బుకింగ్ అభ్యర్థనను నిర్ధారించండి"
BUTTON_SEE_REQUEST_TE = "అభ్యర్థన చూడండి"
BUTTON_VISIT_DETAILS_TE = "సందర్శన వివరాలు చూడండి"
BUTTON_PAY_BOOKING_TE = "బుకింగ్ మొత్తం చెల్లించండి"
BUTTON_SEE_BOOKING_TE = "బుకింగ్ చూడండి"
BUTTON_PAY_RENT_TE = "అద్దె చెల్లించండి"
BUTTON_PAY_DEPOSIT_TE = "డిపాజిట్ చెల్లించండి"
BUTTON_CONFIRM_PAYOUT_TE = "ఖాతా మార్పును నిర్ధారించండి"
BUTTON_NOT_YOU_TE = "మీరు కాదా? పాస్‌వర్డ్ రీసెట్ చేయండి"
# The device in a new-login email (devices.describe_device): "Chrome on Windows"; browser and system names stay as is.
DEVICE_ON_TE = "{system}లో {what}"
DEVICE_BROWSER_TE = "వెబ్ బ్రౌజర్"
DEVICE_APP_TE = "NivasGo యాప్"
DEVICE_WORDS = {
    "en": {"on": "{what} on {system}", "browser": "Web browser", "app": "NivasGo app"},
    "te": {"on": DEVICE_ON_TE, "browser": DEVICE_BROWSER_TE, "app": DEVICE_APP_TE},
}
EMAIL_BUTTONS = {
    "account.verify_email": {"en": "Verify email", "te": BUTTON_VERIFY_EMAIL_TE},
    "account.password_reset": {"en": "Reset password", "te": BUTTON_RESET_PASSWORD_TE},
    "account.login_cooldown": {"en": "Reset password", "te": BUTTON_RESET_PASSWORD_TE},
    "account.exists": {"en": "Log in", "te": BUTTON_LOG_IN_TE},
    "guest.visit_confirm": {"en": "Confirm visit request", "te": BUTTON_CONFIRM_VISIT_TE},
    "guest.booking_confirm": {"en": "Confirm request to book", "te": BUTTON_CONFIRM_BOOKING_TE},
    "visit.requested": {"en": "See the request", "te": BUTTON_SEE_REQUEST_TE},
    "visit.confirmed": {"en": "See visit details", "te": BUTTON_VISIT_DETAILS_TE},
    "booking.accepted": {"en": "Pay booking amount", "te": BUTTON_PAY_BOOKING_TE},
    "booking.confirmed": {"en": "See booking", "te": BUTTON_SEE_BOOKING_TE},
    "rent.due": {"en": "Pay rent", "te": BUTTON_PAY_RENT_TE},
    "rent.due_today": {"en": "Pay rent", "te": BUTTON_PAY_RENT_TE},
    "account.new_device": {"en": "Not you? Reset your password", "te": BUTTON_NOT_YOU_TE},
    "rent.payment_link": {"en": "Pay rent", "te": BUTTON_PAY_RENT_TE},
    "deposit.payment_link": {"en": "Pay deposit", "te": BUTTON_PAY_DEPOSIT_TE},
    "payment_account.confirm_link": {"en": "Confirm account change", "te": BUTTON_CONFIRM_PAYOUT_TE},
}


def _email_subject(t: TemplateDef) -> TemplateDef:
    """Emails come from NivasGo already: no SMS-style "NivasGo:" in front of the subject. Sentence case: the first
    letter is a capital (the rest is written that way)."""
    if t.channel != "email_ses" or not t.subject:
        return t
    subject = re.sub(r"^NivasGo(?: admin)?:\s*", "", t.subject)
    return replace(t, subject=subject[:1].upper() + subject[1:])


CATALOG = [_email_subject(t) for t in CATALOG]


def _hindi_templates() -> list[TemplateDef]:
    """Hindi (draft, needs native review: REVIEW-hi.md) for email and push. SMS (DLT) and WhatsApp templates need
    provider registration, so they stay English / Telugu; notify() sends a Hindi reader the English text there."""
    from app.notifications.catalog_hi import HI_TEMPLATES

    out = []
    for t in CATALOG:
        if t.language != "en" or (t.event_key, t.channel) not in HI_TEMPLATES:
            continue
        subject, body = HI_TEMPLATES[(t.event_key, t.channel)]
        out.append(_email_subject(replace(t, language="hi", subject=subject, body=body, provider_template_id=None)))
    return out


CATALOG = CATALOG + _hindi_templates()


def _hindi_email_words() -> None:
    from app.notifications.catalog_hi import HI_DEVICE_WORDS, HI_EMAIL_BUTTONS, HI_EMAIL_LABELS

    EMAIL_LABELS["hi"] = HI_EMAIL_LABELS
    DEVICE_WORDS["hi"] = HI_DEVICE_WORDS
    for event, label in HI_EMAIL_BUTTONS.items():
        EMAIL_BUTTONS[event]["hi"] = label


_hindi_email_words()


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
