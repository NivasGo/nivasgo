"""Section 11: one layout for every email: "Hi <name>,", a few short lines, one primary button, a footer that says why
the email came and how to reach us; the same words in the plain-text part. Dates in Telugu emails are Telugu."""
import re
from datetime import date, datetime

from app import datefmt
from app.config import Settings
from app.notifications.catalog import CATALOG
from app.notifications.email_layout import build_email, compose, render_html

S = Settings(app_env="test", web_base_url="https://nivasgo.example")
LINK = "https://nivasgo.example/bookings/BK-ABC234"
SMS_STYLE = (f"NivasGo: Sri Sai PG accepted your request and is holding a bed. Pay the ₹9,000 booking amount by "
             f"Sat, 20 Dec, 6:00 PM to confirm. Details: {LINK}")


def test_compose_turns_an_sms_style_text_into_greeting_lines_and_one_button():
    text = compose(SMS_STYLE, "en", "booking.accepted", "Priya")
    assert text.split("\n\n") == [
        "Hi Priya,",
        "Sri Sai PG accepted your request and is holding a bed.",
        "Pay the ₹9,000 booking amount by Sat, 20 Dec, 6:00 PM to confirm.",
        f"Pay booking amount: {LINK}",
    ]
    assert "NivasGo:" not in text and "Details" not in text
    assert compose("NivasGo: Hello.", "te", "x.y", None).startswith("నమస్తే,\n\n")  # no account: no name


def test_compose_keeps_a_block_of_facts_and_a_link_note():
    body = f"Your visit is confirmed.\n\nWhen: Sat, 20 Dec\nPhone: +91 90000 00102\n\n{LINK}"
    assert compose(body, "en", "visit.confirmed", "Ravi").split("\n\n") == [
        "Hi Ravi,", "Your visit is confirmed.", "When: Sat, 20 Dec\nPhone: +91 90000 00102",
        f"See visit details: {LINK}"]
    old = f"Reset your NivasGo password: {LINK} (valid 30 minutes, once). If you did not ask, ignore this email."
    assert compose(old, "en", "account.password_reset", "Ravi").split("\n\n")[1:] == [
        "Reset your NivasGo password (valid 30 minutes, once).", "If you did not ask, ignore this email.",
        f"Reset password: {LINK}"]
    # An optional link the message did not carry leaves nothing behind.
    assert "{link}" not in compose("Someone wants to visit.\n\n{link}", "en", "visit.requested", "A")


def test_layout_has_the_lockup_greeting_one_labelled_button_and_the_footer():
    page = render_html("Your bed is held", compose(SMS_STYLE, "en", "booking.accepted", "Priya"), "en", S)
    assert '<img src="https://nivasgo.example/brand/lockup-email.png"' in page and 'alt="NivasGo"' in page
    assert "Hi Priya," in page and "font-size:16px" in page
    assert page.count("display:inline-block;background:#0E2236") == 1  # one primary button
    assert f'href="{LINK}" style="display:inline-block;background:#0E2236' in page and ">Pay booking amount</a>" in page
    assert "You got this email because" in page and 'href="https://nivasgo.example/contact"' in page
    for path in ("/legal/terms", "/legal/privacy", "/legal/grievance"):
        assert f'href="https://nivasgo.example{path}"' in page


def test_text_is_escaped_never_markup():
    page = render_html("x", "Name: <script>alert(1)</script> & co", "en", S)
    assert "<script>" not in page and "&lt;script&gt;" in page and "&amp; co" in page
    assert 'href="javascript:' not in render_html("x", "javascript:alert(1)", "en", S)


def test_email_is_multipart_with_the_same_words_and_the_footer_in_plain_text():
    text = compose(SMS_STYLE, "en", "booking.accepted", "Priya")
    msg = build_email(S, "priya@example.com", "Your bed is held", text, "en", actions=[("Accept", LINK)])
    assert msg.get_content_type() == "multipart/alternative"
    plain = msg.get_body(preferencelist=("plain",)).get_content()
    assert plain.startswith(text) and f"Accept: {LINK}" in plain
    assert "You got this email because" in plain and "https://nivasgo.example/contact" in plain


def test_telugu_labels():
    page = render_html("బుకింగ్", compose(SMS_STYLE, "te", "booking.accepted", "ప్రియ"), "te", S)
    assert 'lang="te"' in page and "నమస్తే ప్రియ," in page and "బుకింగ్ మొత్తం చెల్లించండి" in page
    assert "నిబంధనలు" in page and "సహాయం కావాలా?" in page


def test_no_email_subject_or_text_starts_like_an_sms():
    for t in CATALOG:
        if t.channel == "email_ses":
            assert not (t.subject or "").startswith("NivasGo:"), t.event_key
            assert not compose(t.body, t.language, t.event_key, "A").split("\n\n")[1].startswith("NivasGo:"), t


def test_the_verify_email_is_a_link_only():
    for t in CATALOG:
        if t.event_key == "account.verify_email":
            assert t.variables == ("link",) and "{code}" not in t.body


ENGLISH_NAMES = re.compile(r"\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)")


def test_telugu_dates_never_use_english_day_or_month_names():
    # The web's formatDate("te"): "1 జన, శుక్ర"; English stays "Fri, 1 Jan".
    assert datefmt.day(date(2027, 1, 1), "te") == "1 జన, శుక్ర"
    assert datefmt.day(date(2027, 1, 1), "en") == "Fri, 1 Jan"
    assert datefmt.when(datetime(2026, 12, 20, 12, 30, tzinfo=datefmt.IST), "te") == "20 డిసెం, ఆది, 12:30 PM"
    assert datefmt.month(date(2027, 7, 1), "te") == "జులై 2027"
    for n in range(366):
        d = date.fromordinal(date(2027, 1, 1).toordinal() + n)
        for text in (datefmt.day(d, "te"), datefmt.month(d, "te"), datefmt.full_day(d, "te"),
                     datefmt.localize(datetime(d.year, d.month, d.day, 18, tzinfo=datefmt.IST), "te")):
            assert not ENGLISH_NAMES.search(text), text
