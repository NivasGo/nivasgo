"""Section 11: one HTML layout for every email; the plain text stays the same."""
from app.config import Settings
from app.notifications.email_layout import build_email, render_html

S = Settings(app_env="test", web_base_url="https://nivasgo.example")
TEXT = ("Hi Priya, your booking at <Sri Sai> is confirmed.\n\n"
        "https://nivasgo.example/bookings?id=1\n\n"
        "Questions? Reply at https://nivasgo.example/help")


def test_layout_has_the_lockup_body_button_and_legal_footer():
    page = render_html("Booking confirmed", TEXT, "en", S)
    assert '<img src="https://nivasgo.example/brand/lockup-email.png"' in page and 'alt="NivasGo"' in page
    assert "font-size:16px" in page
    # A link on its own line is an ink pill button; links inside a sentence stay links.
    assert 'href="https://nivasgo.example/bookings?id=1" style="display:inline-block;background:#0E2236' in page
    assert ">Open in NivasGo</a>" in page
    assert '<a href="https://nivasgo.example/help"' in page
    for path in ("/legal/terms", "/legal/privacy", "/legal/grievance"):
        assert f'href="https://nivasgo.example{path}"' in page


def test_text_is_escaped_never_markup():
    page = render_html("x", "Name: <script>alert(1)</script> & co", "en", S)
    assert "<script>" not in page and "&lt;script&gt;" in page and "&amp; co" in page
    # Only http(s) links become links or buttons.
    assert 'href="javascript:' not in render_html("x", "javascript:alert(1)", "en", S)


def test_email_is_multipart_with_the_plain_text_unchanged():
    msg = build_email(S, "priya@example.com", "Booking confirmed", TEXT, "en")
    assert msg.get_content_type() == "multipart/alternative"
    plain = msg.get_body(preferencelist=("plain",)).get_content()
    html_part = msg.get_body(preferencelist=("html",)).get_content()
    assert plain.strip() == TEXT
    assert "&lt;Sri Sai&gt;" in html_part


def test_telugu_labels():
    page = render_html("బుకింగ్", TEXT, "te", S)
    assert 'lang="te"' in page and "NivasGoలో తెరవండి" in page and "నిబంధనలు" in page


def test_a_link_inside_a_sentence_also_gets_a_button():
    page = render_html("x", "Your booking is held. Details: https://nivasgo.example/bookings", "en", S)
    assert page.count('href="https://nivasgo.example/bookings"') == 2  # the inline link and the button
    assert "display:inline-block;background:#0E2236" in page
