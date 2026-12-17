"""One layout for every email (section 11): the NivasGo lockup on white, "Hi <name>,", a few short lines, one primary
button, and a footer that says why the email came and how to reach us. Both parts carry the same words: the plain
text (multipart/alternative) and the HTML.

compose() turns a template's text into the email's text: it drops an SMS-style "NivasGo:" prefix, puts each sentence
on its own line, takes the link out of the sentence and makes it the one button ("Label: link" on the last line;
the label is the event's, catalog.EMAIL_BUTTONS). The worker composes every email before sending it
(app/notifications/service.py: drain), so SES and SMTP send the same thing.

Colours and sizes are the design tokens (packages/ui-tokens/src/tokens.json); emails need inline styles, so the few
values used are repeated here. Nothing user-supplied is ever treated as markup: the text is escaped, and only
http(s) links become links or buttons.
"""
import html
import re
from email.message import EmailMessage

from app.config import Settings, settings
from app.notifications import catalog as c

INK = "#0E2236"
INK_MUTED = "#4C5666"
LINE = "#E6E7EA"
SURFACE_SUBTLE = "#F5F6F8"
# Email clients do not load our web fonts: Hind / Hind Guntur where installed, else Arial.
FONT = "Hind, 'Hind Guntur', Arial, sans-serif"

_URL_RE = r"https?://[^\s<>\"]+[^\s<>\".,;:)]"
_PREFIX = re.compile(r"^NivasGo(?: admin| అడ్మిన్)?:\s*")
_SENTENCE_END = re.compile(r"(?<=[.!?])\s+(?=\S)")
# "Label: https://…" alone on a line: the button (compose writes it last).
_BUTTON_LINE = re.compile(r"^([^:\n]{1,60}): (https?://\S+)$")


def _labels(language: str) -> dict:
    return c.EMAIL_LABELS.get(language, c.EMAIL_LABELS["en"])


def compose(body: str, language: str, event_key: str, name: str | None) -> str:
    """The email's plain text from a template's rendered text: greeting, one sentence per line, the link last as
    "Label: link" (the button)."""
    labels = _labels(language)
    text = _PREFIX.sub("", body.replace("{link}", "").strip())  # an optional link the message didn't carry
    lines: list[str] = []
    links: list[str] = []
    paras = re.split(r"\n\s*\n", text)
    for para in paras:
        rows = [ln.strip() for ln in para.splitlines() if ln.strip()]
        if len(paras) > 1:  # written for email: its paragraphs (and a block of "When: …" facts) stay as they are
            kept = [r for r in (_take_links(row, links, keep_stop=True) for row in rows) if r]
            if kept:
                lines.append("\n".join(kept))
            continue
        for sentence in _SENTENCE_END.split(rows[0]) if rows else []:  # one SMS-style line: a sentence per line
            sentence = _take_links(sentence, links)
            if sentence:
                lines.append(sentence)
    if lines and re.match(r"^(Hi|Hello|Dear|నమస్తే|నమస్కారం)\b", lines[0]):
        lines[0] = re.sub(r"^(?:Hi|Hello|Dear|నమస్తే|నమస్కారం)\s+[^,]*,\s*", "", lines[0])
        lines[0] = lines[0][:1].upper() + lines[0][1:]
        if not lines[0]:
            lines.pop(0)
    greeting = labels["hi_name"].format(name=name) if name else labels["hi"]
    out = [greeting, *lines]
    if links:
        button = c.EMAIL_BUTTONS.get(event_key, {}).get(language) or labels["open"]
        out.append(f"{button}: {links[0]}")
        out += links[1:]
    return "\n\n".join(out)


def _take_links(sentence: str, links: list[str], keep_stop: bool = False) -> str:
    """Moves the links out of a sentence into `links`, with a "Details:"-style lead-in, keeping a note such as "(valid
    24 hours)"; returns what is left ("" if the sentence was only a link)."""
    found = list(re.finditer(_URL_RE, sentence))
    for m in found:
        if m.group(0) not in links:
            links.append(m.group(0))
    out = sentence
    for m in reversed(found):
        head = re.sub(r"\s*(?:Details|వివరాలు|Link|లింక్)?\s*:?\s*$", "", out[:m.start()])
        tail = out[m.end():]
        note = re.match(r"\s*(\([^()]*\))", tail)
        if note:
            tail = " " + note.group(1) + tail[note.end():]
        out = head + tail
    out = re.sub(r"\s+([.,;:])", r"\1", out).strip(" :")
    if out and not keep_stop and out[-1] not in ".!?)":
        out += "."
    return "" if out in (".", "") else out


def plain_text(text: str, language: str, s: Settings = settings,
               actions: list[tuple[str, str]] | None = None) -> str:
    """The plain-text part: the text, one "Label: link" line per action, then the footer."""
    labels = _labels(language)
    out = text.rstrip()
    if actions:
        out += "\n\n" + "\n".join(f"{label}: {url}" for label, url in actions)
    base = s.web_base_url.rstrip("/")
    return f"{out}\n\n--\n{labels['why']}\n{labels['help']}: {base}/contact\n"


def render_html(subject: str, text: str, language: str, s: Settings = settings,
                actions: list[tuple[str, str]] | None = None) -> str:
    """The HTML part for an email whose plain text is `text`. `actions`: (label, link) buttons in a row under the
    text, the first one primary (a request to book: Accept, Decline; each only opens the console)."""
    labels = _labels(language)
    base = s.web_base_url.rstrip("/")
    blocks: list[str] = []
    for para in re.split(r"\n\s*\n", text.strip()):
        lines = [ln.strip() for ln in para.splitlines() if ln.strip()]
        if not lines:
            continue
        button = _BUTTON_LINE.match(lines[0]) if len(lines) == 1 else None
        if button or (len(lines) == 1 and re.fullmatch(r"https?://\S+", lines[0])):
            label, url = (button.group(1), button.group(2)) if button else (labels["open"], lines[0])
            blocks.append(_button(url, label))
            blocks.append(f'<p style="margin:0 0 16px;font-size:13px;line-height:20px;color:{INK_MUTED};'
                          f'word-break:break-all">{html.escape(labels["fallback"])} {_linkify(url)}</p>')
            continue
        body = "<br>".join(_linkify(ln) for ln in lines)
        blocks.append(f'<p style="margin:0 0 16px;font-size:16px;line-height:24px;color:{INK}">{body}</p>')
    if actions:
        blocks.append('<p style="margin:8px 0 24px">' + "&nbsp;&nbsp;".join(
            _action(url, label, primary=i == 0) for i, (label, url) in enumerate(actions)) + "</p>")
    footer_links = " · ".join(
        f'<a href="{base}{path}" style="color:{INK_MUTED}">{html.escape(labels[key])}</a>'
        for key, path in (("terms", "/legal/terms"), ("privacy", "/legal/privacy"),
                          ("grievance", "/legal/grievance")))
    help_link = f'<a href="{base}/contact" style="color:{INK_MUTED}">{html.escape(labels["help"])}</a>'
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
        f'color:{INK_MUTED}">{html.escape(labels["why"])}<br>{help_link}<br>{footer_links}<br>© NivasGo</td></tr>'
        f'</table></td></tr></table></body></html>')


def _button(url: str, label: str) -> str:
    return (f'<p style="margin:8px 0 12px"><a href="{html.escape(url, quote=True)}" style="display:inline-block;'
            f'background:{INK};color:#FFFFFF;text-decoration:none;font-weight:600;font-size:16px;'
            f'padding:14px 24px;border-radius:999px">{html.escape(label)}</a></p>')


def _action(url: str, label: str, primary: bool) -> str:
    colours = (f"background:{INK};color:#FFFFFF;border:2px solid {INK}" if primary
               else f"background:#FFFFFF;color:{INK};border:2px solid {INK}")
    return (f'<a href="{html.escape(url, quote=True)}" style="display:inline-block;{colours};text-decoration:none;'
            f'font-weight:600;font-size:16px;padding:12px 24px;border-radius:999px;margin:0 0 8px">'
            f'{html.escape(label)}</a>')


def _linkify(line: str) -> str:
    """Escapes a line and makes bare http(s) links inside it clickable."""
    out, last = [], 0
    for m in re.finditer(_URL_RE, line):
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
    message.set_content(plain_text(text, language, s, actions), charset="utf-8")
    message.add_alternative(render_html(subject, text, language, s, actions), subtype="html", charset="utf-8")
    return message
