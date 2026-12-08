"""One HTML layout for every email (section 11): the NivasGo lockup on white, 16px body text, links as ink
buttons, a footer with the legal links. The plain-text part is the rendered template text, unchanged, so
every email is multipart/alternative and still reads well as text.

Colours and sizes are the design tokens (packages/ui-tokens/src/tokens.json); emails need inline styles,
so the few values used are repeated here. Nothing user-supplied is ever treated as markup: the text is
escaped, and only http(s) links on their own line become buttons.
"""
import html
import re
from email.message import EmailMessage

from app.config import Settings, settings

INK = "#0E2236"
INK_MUTED = "#4C5666"
LINE = "#E6E7EA"
SURFACE_SUBTLE = "#F5F6F8"
# Email clients do not load our web fonts: Hind / Hind Guntur where installed, else Arial.
FONT = "Hind, 'Hind Guntur', Arial, sans-serif"

_URL = re.compile(r"^https?://\S+$")
_LABELS = {
    "en": {"open": "Open in NivasGo", "terms": "Terms", "privacy": "Privacy", "grievance": "Grievance officer",
           "why": "You get this email because you use NivasGo."},
    "te": {"open": "NivasGoలో తెరవండి", "terms": "నిబంధనలు", "privacy": "గోప్యత", "grievance": "ఫిర్యాదుల అధికారి",
           "why": "మీరు NivasGo ఉపయోగిస్తున్నందున ఈ ఇమెయిల్ వచ్చింది."},
}


def render_html(subject: str, text: str, language: str, s: Settings = settings,
                actions: list[tuple[str, str]] | None = None) -> str:
    """The HTML part for an email whose plain text is `text`. `actions`: (label, link) buttons in a row under the
    text, the first one primary (a request to book: Accept, Decline; each only opens the console)."""
    labels = _LABELS.get(language, _LABELS["en"])
    base = s.web_base_url.rstrip("/")
    blocks: list[str] = []
    for para in re.split(r"\n\s*\n", text.strip()):
        lines = [ln.strip() for ln in para.splitlines() if ln.strip()]
        if not lines:
            continue
        if len(lines) == 1 and _URL.match(lines[0]):
            blocks.append(_button(lines[0], labels["open"]))
            blocks.append(f'<p style="margin:0 0 16px;font-size:13px;color:{INK_MUTED};word-break:break-all">'
                          f'{html.escape(lines[0], quote=True)}</p>')
            continue
        body = "<br>".join(_linkify(ln) for ln in lines)
        blocks.append(f'<p style="margin:0 0 16px;font-size:16px;line-height:24px;color:{INK}">{body}</p>')
        # A link inside the text also gets an ink button under the paragraph (the action to take).
        for url in dict.fromkeys(re.findall(r"https?://[^\s<>\"]+", para)):
            blocks.append(_button(url.rstrip(".,)"), labels["open"]))
    if actions:
        blocks.append('<p style="margin:8px 0 24px">' + "&nbsp;&nbsp;".join(
            _action(url, label, primary=i == 0) for i, (label, url) in enumerate(actions)) + "</p>")
    footer_links = " · ".join(
        f'<a href="{base}{path}" style="color:{INK_MUTED}">{html.escape(labels[key])}</a>'
        for key, path in (("terms", "/legal/terms"), ("privacy", "/legal/privacy"),
                          ("grievance", "/legal/grievance")))
    return (
        f'<!doctype html><html lang="{html.escape(language)}"><head><meta charset="utf-8">'
        f'<meta name="viewport" content="width=device-width,initial-scale=1"><title>{html.escape(subject)}</title>'
        f'</head><body style="margin:0;background:{SURFACE_SUBTLE};font-family:{FONT}">'
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:{SURFACE_SUBTLE}">'
        f'<tr><td align="center" style="padding:24px 12px">'
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;'
        f'background:#FFFFFF;border:1px solid {LINE};border-radius:24px">'
        f'<tr><td style="padding:28px 32px 8px">'
        f'<img src="{html.escape(base)}/brand/lockup-email.png" width="160" height="37" alt="NivasGo" '
        f'style="display:block;border:0"></td></tr>'
        f'<tr><td style="padding:16px 32px 8px">{"".join(blocks)}</td></tr>'
        f'<tr><td style="padding:16px 32px 28px;border-top:1px solid {LINE};font-size:13px;line-height:20px;'
        f'color:{INK_MUTED}">{html.escape(labels["why"])}<br>{footer_links}<br>© NivasGo</td></tr>'
        f'</table></td></tr></table></body></html>')


def _button(url: str, label: str) -> str:
    return (f'<p style="margin:8px 0 24px"><a href="{html.escape(url, quote=True)}" style="display:inline-block;'
            f'background:{INK};color:#FFFFFF;text-decoration:none;font-weight:600;font-size:16px;'
            f'padding:14px 24px;border-radius:999px">{html.escape(label)}</a></p>')


def _action(url: str, label: str, primary: bool) -> str:
    colours = (f"background:{INK};color:#FFFFFF;border:2px solid {INK}" if primary
               else f"background:#FFFFFF;color:{INK};border:2px solid {INK}")
    return (f'<a href="{html.escape(url, quote=True)}" style="display:inline-block;{colours};text-decoration:none;'
            f'font-weight:600;font-size:16px;padding:12px 24px;border-radius:999px;margin:0 0 8px">'
            f'{html.escape(label)}</a>')


def with_actions(text: str, actions: list[tuple[str, str]] | None) -> str:
    """The plain-text part: the text, then one "Label: link" line per action."""
    if not actions:
        return text
    return text.rstrip() + "\n\n" + "\n".join(f"{label}: {url}" for label, url in actions)


def _linkify(line: str) -> str:
    """Escapes a line and makes bare http(s) links inside it clickable."""
    out, last = [], 0
    for m in re.finditer(r"https?://[^\s<>\"]+", line):
        out.append(html.escape(line[last:m.start()]))
        url = html.escape(m.group(0), quote=True)
        out.append(f'<a href="{url}" style="color:{INK}">{url}</a>')
        last = m.end()
    out.append(html.escape(line[last:]))
    return "".join(out)


def build_email(s: Settings, to: str, subject: str, text: str, language: str = "en",
                sender: str | None = None, message_id: str | None = None,
                actions: list[tuple[str, str]] | None = None) -> EmailMessage:
    """A multipart/alternative email: the plain text first, then the branded HTML."""
    message = EmailMessage()
    message["From"] = sender or s.email_from
    message["To"] = to
    message["Subject"] = subject
    if message_id:
        message["Message-ID"] = message_id
    message.set_content(with_actions(text, actions), charset="utf-8")
    message.add_alternative(render_html(subject, text, language, s, actions), subtype="html", charset="utf-8")
    return message
