"""Section 11: one layout for every email: "Hi <name>,", a few short lines, one primary button, a footer that says why
the email came and how to reach us; the same words in the plain-text part. Dates in Telugu emails are Telugu."""
import re
from datetime import date, datetime

from app import datefmt
from app.config import Settings
from app.notifications.catalog import CATALOG
from app.notifications.email_layout import build_email, compose, email_text, render_html

S = Settings(app_env="test", web_base_url="https://nivasgo.example")
LINK = "https://nivasgo.example/bookings/BK-ABC234"
SMS_STYLE = ("NivasGo: {property} accepted your request and is holding a bed. Pay the {amount} booking amount by "
             "{pay_by} to confirm. Details: {link}")
VALUES = {"property": "Sri Sai PG", "amount": "₹9,000", "pay_by": "Sat, 20 Dec, 6:00 PM", "link": LINK}
# The primary button's cell: brand colour as bgcolor, inline background and a 1px gradient (Gmail dark mode).
PRIMARY = ('<td bgcolor="#B63A22" style="background-color:#B63A22;'
           'background-image:linear-gradient(#B63A22,#B63A22)')


def test_an_sms_style_template_becomes_greeting_lines_and_one_button():
    text = email_text(SMS_STYLE, VALUES, "en", "booking.accepted", "Priya")
    assert text.split("\n\n") == [
        "Hi Priya,",
        "Sri Sai PG accepted your request and is holding a bed.",
        "Pay the ₹9,000 booking amount by Sat, 20 Dec, 6:00 PM to confirm.",
        f"Pay booking amount: {LINK}",
    ]
    assert "NivasGo:" not in text and "Details" not in text
    assert email_text("NivasGo: Hello.", {}, "te", "x.y", None).startswith("నమస్తే,\n\n")  # no account: no name


def test_facts_block_link_note_and_a_missing_link():
    body = "Your visit is confirmed.\n\nWhen: {when}\nPhone: {phone}\n\n{link}"
    assert email_text(body, {"when": "Sat, 20 Dec", "phone": "+91 90000 00102", "link": LINK}, "en",
                      "visit.confirmed", "Ravi").split("\n\n") == [
        "Hi Ravi,", "Your visit is confirmed.", "When: Sat, 20 Dec\nPhone: +91 90000 00102",
        f"See visit details: {LINK}"]
    old = "Reset your NivasGo password: {link} (valid 30 minutes, once). If you did not ask, ignore this email."
    assert email_text(old, {"link": LINK}, "en", "account.password_reset", "Ravi").split("\n\n")[1:] == [
        "Reset your NivasGo password (valid 30 minutes, once).", "If you did not ask, ignore this email.",
        f"Reset password: {LINK}"]
    # An optional link the message did not carry (or an empty one): no button, nothing left behind.
    for values in ({}, {"link": ""}):
        assert email_text("Someone wants to visit.\n\n{link}", values, "en", "visit.requested", "A") == \
            "Hi A,\n\nSomeone wants to visit."


def test_values_never_change_the_shape_or_take_the_button():
    """The review's cases: a name that is a URL, a name with an abbreviation, a reason over two lines."""
    evil = "https://evil.example/login"
    text = email_text("NivasGo: {name} wants to visit {property} on {when}. Details: {link}",
                      {"name": evil, "property": "St. Mary's Hostel", "when": "Sat, 20 Dec", "link": LINK},
                      "en", "visit.requested", "Ravi")
    assert text.split("\n\n") == ["Hi Ravi,", f"{evil} wants to visit St. Mary's Hostel on Sat, 20 Dec.",
                                   f"See the request: {LINK}"]
    page = render_html("x", text, "en", S)
    assert f'href="{LINK}"' in page and 'href="https://evil' not in page  # someone's URL stays plain text
    assert page.count(PRIMARY) == 1
    two_lines = email_text("NivasGo: {property} declined. Reason: {reason}. Details: {link}",
                           {"property": "A", "reason": "Full\nTry later", "link": LINK}, "en", "visit.declined", "R")
    assert "Try later" in two_lines
    # A paragraph a value made to look like "Label: URL" is not a button unless the URL is ours.
    assert "display:inline-block" not in render_html("x", f"Open: {evil}", "en", S)


def test_layout_has_the_lockup_greeting_one_labelled_button_and_the_footer():
    page = render_html("Your bed is held", email_text(SMS_STYLE, VALUES, "en", "booking.accepted", "Priya"), "en", S)
    assert '<img src="https://nivasgo.example/brand/lockup-email.png"' in page and 'alt="NivasGo"' in page
    assert "Hi Priya," in page and "font-size:16px" in page
    assert page.count(PRIMARY) == 1  # one primary button
    assert f'href="{LINK}" style="display:inline-block' in page and ">Pay booking amount</span></span></a>" in page
    assert "You got this email because" in page and 'href="https://nivasgo.example/contact"' in page
    for path in ("/legal/terms", "/legal/privacy", "/legal/grievance"):
        assert f'href="https://nivasgo.example{path}"' in page


def test_text_is_escaped_never_markup():
    page = render_html("x", "Name: <script>alert(1)</script> & co", "en", S)
    assert "<script>" not in page and "&lt;script&gt;" in page and "&amp; co" in page
    assert 'href="javascript:' not in render_html("x", "javascript:alert(1)", "en", S)


def test_email_is_multipart_with_the_same_words_and_the_footer_in_plain_text():
    text = email_text(SMS_STYLE, VALUES, "en", "booking.accepted", "Priya")
    msg = build_email(S, "priya@example.com", "Your bed is held", text, "en", actions=[("Accept", LINK)])
    assert msg.get_content_type() == "multipart/alternative"
    plain = msg.get_body(preferencelist=("plain",)).get_content()
    assert plain.startswith(text) and f"Accept: {LINK}" in plain
    assert "You got this email because" in plain and "https://nivasgo.example/contact" in plain


def test_telugu_labels():
    page = render_html("బుకింగ్", email_text(SMS_STYLE, VALUES, "te", "booking.accepted", "ప్రియ"), "te", S)
    assert 'lang="te"' in page and "నమస్తే ప్రియ," in page and "బుకింగ్ మొత్తం చెల్లించండి" in page
    assert "నిబంధనలు" in page and "సహాయం కావాలా?" in page


def test_no_email_subject_or_text_starts_like_an_sms():
    for t in CATALOG:
        if t.channel == "email_ses":
            assert not (t.subject or "").startswith("NivasGo:"), t.event_key
            assert not compose(t.body, t.language, t.event_key).startswith("NivasGo:"), t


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


def test_hindi_labels_and_dates():
    page = render_html("बुकिंग", email_text(SMS_STYLE, VALUES, "hi", "booking.accepted", "प्रिया"), "hi", S)
    assert 'lang="hi"' in page and "नमस्ते प्रिया," in page and "बुकिंग राशि" in page
    # The web's formatDate("hi"): "बुध, 2 दिस॰"; English letters never leak into a Hindi date.
    assert datefmt.day(date(2026, 12, 2), "hi") == "बुध, 2 दिस॰"
    assert datefmt.when(datetime(2026, 12, 20, 12, 30, tzinfo=datefmt.IST), "hi") == "रवि, 20 दिस॰, 12:30 PM"
    assert datefmt.month(date(2027, 7, 1), "hi") == "जुलाई 2027"
    for n in range(366):
        d = date.fromordinal(date(2027, 1, 1).toordinal() + n)
        for text in (datefmt.day(d, "hi"), datefmt.month(d, "hi"), datefmt.full_day(d, "hi")):
            assert not ENGLISH_NAMES.search(text), text


def test_every_email_and_push_has_a_hindi_template_with_the_same_variables():
    by_key = {(t.event_key, t.channel, t.language): t for t in CATALOG}
    for (event, channel, language), t in by_key.items():
        if language == "en" and channel in ("email_ses", "push_expo"):
            hi = by_key[(event, channel, "hi")]
            assert hi.variables == t.variables and hi.category == t.category, (event, channel)


def test_dark_mode_keeps_the_logo_tile_and_the_button_colours():
    """Gmail's apps invert colours in dark mode and ignore color-scheme; they leave background images alone. So the
    logo's white tile and the button's brand colour are also 1px gradients, and the button's white label sits in
    Gmail's screen/difference blend pair. Apple Mail and Outlook get color-scheme: light only."""
    page = render_html("x", email_text(SMS_STYLE, VALUES, "en", "booking.accepted", "Priya"), "en", S)
    assert '<meta name="color-scheme" content="light only">' in page and "color-scheme:light only" in page
    assert '<body class="body"' in page  # what Gmail's "u + .body" selector needs
    assert "u + .body .gmail-screen{background:#000000;mix-blend-mode:screen}" in page
    assert "u + .body .gmail-difference{background:#000000;mix-blend-mode:difference}" in page
    tile = page.index('<td bgcolor="#FFFFFF" style="background-color:#FFFFFF;'
                      'background-image:linear-gradient(#FFFFFF,#FFFFFF);border-radius:12px')
    assert tile < page.index("/brand/lockup-email.png") < page.index("</td>", tile)  # the logo is on the tile
    button = page.index(PRIMARY)
    assert page.index('<span class="gmail-screen"><span class="gmail-difference" style="color:#FFFFFF">'
                      'Pay booking amount</span></span>', button) > button
    # A second action (Decline) stays an outline button; the first is the solid one.
    two = render_html("x", "Hi.", "en", S, actions=[("Accept", LINK), ("Decline", LINK)])
    assert two.count(PRIMARY) == 1 and "border:2px solid #0E2236" in two


SENTENCE_CASE_WORDS = {"NivasGo", "UPI", "ID", "IST", "Free", "Contact", "PY"}


def test_every_english_email_subject_is_sentence_case():
    for t in CATALOG:
        if t.channel != "email_ses" or t.language != "en":
            continue
        subject = re.sub(r"\{[a-z_]+\}", "", t.subject)
        assert subject[:1].isupper(), t.subject
        for word in re.findall(r"[A-Za-z]+", subject)[1:]:
            assert word[0].islower() or word in SENTENCE_CASE_WORDS, (t.event_key, t.subject)


def test_new_device_and_rent_due_today_subjects():
    subjects = {(t.event_key, t.language): t.subject for t in CATALOG if t.channel == "email_ses"}
    assert subjects[("account.new_device", "en")] == "New login to your NivasGo account"
    assert subjects[("rent.due_today", "en")] == "Rent due today"
    assert subjects[("rent.due", "en")] == "Rent due on {date}"
    for event in ("account.new_device", "rent.due_today"):
        assert {"te", "hi"} <= {lang for (e, lang) in subjects if e == event}, event
