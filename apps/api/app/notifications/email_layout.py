"""One layout for every email (section 11): the NivasGo lockup on white, "Hi <name>,", a few short lines, one primary
button, and a footer that says why the email came and how to reach us. Both parts carry the same words: the plain
text (multipart/alternative) and the HTML.

compose() shapes a template (before values go in): it drops an SMS-style "NivasGo:" prefix, puts each sentence on its
own line, and moves {link} to the last line as the one button ("Label: link"; the label is the event's,
catalog.EMAIL_BUTTONS). email_text() fills the values and adds "Hi <name>,". The worker does this for every email
(app/notifications/service.py: drain), so SES and SMTP send the same thing. Only our own site's links are clickable.

Colours and sizes are the design tokens (packages/ui-tokens/src/tokens.json); emails need inline styles, so the few
values used are repeated here (packages/ui-tokens/test/email-colours.test.ts checks they match). Nothing
user-supplied is ever treated as markup: the text is escaped, and only http(s) links become links or buttons.

Dark mode. Apple Mail and Outlook honour the color-scheme meta ("light only"): the email stays as designed. Gmail's
apps ignore it and invert colours, so the parts that must keep their colours use what Gmail leaves alone:
  - the logo sits on a small white rounded tile whose white is a 1px linear-gradient background-image (Gmail never
    recolours background images), with bgcolor and background-color for clients without gradients;
  - a button is a table cell in the brand colour (bgcolor + background-color + the same gradient), and its white
    label is wrapped in Gmail's "blend" pair (u + .body .gmail-screen / .gmail-difference with mix-blend-mode), which
    turns Gmail's inverted label colour back to white. Other clients ignore the wrapper.
"""
import html
import re
from datetime import datetime
from email.message import EmailMessage
from zoneinfo import ZoneInfo

from app.config import Settings, settings
from app.notifications import catalog as c

INK = "#0E2236"             # ink: text
INK_MUTED = "#4C5666"       # ink-muted
LINE = "#E6E7EA"            # line
SURFACE = "#FFFFFF"         # surface: the card, the logo tile, a button's label
SURFACE_SUBTLE = "#F5F6F8"  # surface-subtle: the page around the card
BRAND = "#B63A22"           # accent-text: the coral button colour (white on it is 5.8:1), seen on light and dark
# Gmail's blend trick needs pure black under the label (not a design colour: it is never seen).
_BLEND_BLACK = "#000000"
# Two <style> blocks: Gmail drops a whole block when it meets a rule it doesn't take, so its own rules stand alone.
_HEAD_STYLE = (
    "<style>:root{color-scheme:light only;supported-color-schemes:light only}</style>"
    f"<style>u + .body .gmail-screen{{background:{_BLEND_BLACK};mix-blend-mode:screen}}"
    f"u + .body .gmail-difference{{background:{_BLEND_BLACK};mix-blend-mode:difference}}</style>")
# Email clients do not load our web fonts: Hind / Hind Guntur where installed, else Arial.
FONT = "Hind, 'Hind Guntur', Arial, sans-serif"

_URL_RE = r"https?://[^\s<>\"]+[^\s<>\".,;:)]"
_PREFIX = re.compile(r"^NivasGo(?: admin| అడ్మిన్)?:\s*")
_SENTENCE_END = re.compile(r"(?<=[.!?])\s+(?=\S)")
# "Label: https://…" alone on a line: the button (compose writes it last).
_BUTTON_LINE = re.compile(r"^([^:\n]{1,60}): (https?://\S+)$")


def _copyright(labels: dict) -> str:
    """"© <year> NivasGo. Operated by <company>." with the year in India."""
    year = datetime.now(ZoneInfo("Asia/Kolkata")).year
    return labels["copyright"].format(year=year, company=c.COMPANY_NAME)


def _labels(language: str) -> dict:
    return c.EMAIL_LABELS.get(language, c.EMAIL_LABELS["en"])


def compose(template: str, language: str, event_key: str) -> str:
    """The email's shape, made from the TEMPLATE (before any value is filled in, so a name like "St. Mary's" or a
    reason with a link in it can't change it): no "NivasGo:" prefix, one sentence per line for a one-line SMS-style
    text, and the {link} placeholder moved to the last line as "Label: {link}", the one button. Only our own {link}
    ever becomes the button; a URL inside someone's typed value stays plain text."""
    labels = _labels(language)
    text = _PREFIX.sub("", template.strip())
    lines: list[str] = []
    has_link = False
    paras = re.split(r"\n\s*\n", text)
    for para in paras:
        rows = [ln.strip() for ln in para.splitlines() if ln.strip()]
        if len(paras) > 1:  # written for email: its paragraphs (and a block of "When: …" facts) stay as they are
            kept = []
            for row in rows:
                row, found = _take_link(row, keep_stop=True)
                has_link |= found
                if row:
                    kept.append(row)
            if kept:
                lines.append("\n".join(kept))
            continue
        for sentence in _SENTENCE_END.split(rows[0]) if rows else []:  # one SMS-style line: a sentence per line
            sentence, found = _take_link(sentence)
            has_link |= found
            if sentence:
                lines.append(sentence)
    if lines and re.match(r"^(Hi|Hello|Dear|నమస్తే|నమస్కారం)\b", lines[0]):  # the layout greets
        lines[0] = re.sub(r"^(?:Hi|Hello|Dear|నమస్తే|నమస్కారం)\s+[^,]*,\s*", "", lines[0])
        lines[0] = lines[0][:1].upper() + lines[0][1:]
        if not lines[0]:
            lines.pop(0)
    if has_link:
        lines.append(f"{c.EMAIL_BUTTONS.get(event_key, {}).get(language) or labels['open']}: {{link}}")
    return "\n\n".join(lines)


def email_text(template: str, variables: dict, language: str, event_key: str, name: str | None) -> str:
    """The email's text: compose()d template, values filled in, "Hi <name>," on top. Without a link value (an
    optional link the message didn't carry), no button."""
    shaped = compose(template, language, event_key)
    if not variables.get("link"):
        shaped = re.sub(r"\n\n[^\n]*\{link\}$", "", shaped)
    for k, v in variables.items():
        shaped = shaped.replace("{" + k + "}", str(v))
    labels = _labels(language)
    greeting = labels["hi_name"].replace("{name}", name) if name else labels["hi"]
    return f"{greeting}\n\n{shaped}"


def _take_link(sentence: str, keep_stop: bool = False) -> tuple[str, bool]:
    """Takes the {link} placeholder out of a sentence, with a "Details:"-style lead-in, keeping a note such as
    "(valid 24 hours)". Returns what is left ("" if the sentence was only the link) and whether it had the link."""
    m = re.search(r"\{link\}", sentence)
    if not m:
        return sentence.strip(), False
    head = re.sub(r"\s*(?:Details|వివరాలు|Link|లింక్)?\s*:?\s*$", "", sentence[:m.start()])
    tail = sentence[m.end():]
    note = re.match(r"\s*(\([^()]*\))", tail)
    if note:
        tail = " " + note.group(1) + tail[note.end():]
    out = re.sub(r"\s+([.,;:])", r"\1", head + tail).strip(" :")
    if out and not keep_stop and out[-1] not in ".!?)":
        out += "."
    return ("" if out in (".", "") else out), True


def plain_text(text: str, language: str, s: Settings = settings,
               actions: list[tuple[str, str]] | None = None) -> str:
    """The plain-text part: the text, one "Label: link" line per action, then the footer."""
    labels = _labels(language)
    out = text.rstrip()
    if actions:
        out += "\n\n" + "\n".join(f"{label}: {url}" for label, url in actions)
    base = s.web_base_url.rstrip("/")
    return f"{out}\n\n--\n{labels['why']}\n{labels['help']}: {base}/contact\n{_copyright(labels)}\n"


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
        if button and not _ours(button.group(2), base):
            button = None
        if button or (len(lines) == 1 and _ours(lines[0], base)):
            label, url = (button.group(1), button.group(2)) if button else (labels["open"], lines[0])
            blocks.append(_button(url, label))
            blocks.append(f'<p style="margin:0 0 16px;font-size:13px;line-height:20px;color:{INK_MUTED};'
                          f'word-break:break-all">{html.escape(labels["fallback"])} {_linkify(url, base)}</p>')
            continue
        body = "<br>".join(_linkify(ln, base) for ln in lines)
        blocks.append(f'<p style="margin:0 0 16px;font-size:16px;line-height:24px;color:{INK}">{body}</p>')
    if actions:
        blocks.append('<div style="margin:8px 0 24px">' + "&nbsp;&nbsp;".join(
            _action(url, label, primary=i == 0) for i, (label, url) in enumerate(actions)) + "</div>")
    footer_links = " · ".join(
        f'<a href="{base}{path}" style="color:{INK_MUTED}">{html.escape(labels[key])}</a>'
        for key, path in (("terms", "/legal/terms"), ("privacy", "/legal/privacy"),
                          ("grievance", "/legal/grievance")))
    help_link = f'<a href="{base}/contact" style="color:{INK_MUTED}">{html.escape(labels["help"])}</a>'
    return (
        f'<!doctype html><html lang="{html.escape(language)}"><head><meta charset="utf-8">'
        f'<meta name="viewport" content="width=device-width,initial-scale=1">'
        f'<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only">'
        f'<title>{html.escape(subject)}</title>{_HEAD_STYLE}'
        f'</head><body class="body" style="margin:0;background:{SURFACE_SUBTLE};font-family:{FONT}">'
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:{SURFACE_SUBTLE}">'
        f'<tr><td align="center" style="padding:24px 12px">'
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;'
        f'background:{SURFACE};border:1px solid {LINE};border-radius:24px">'
        f'<tr><td style="padding:28px 32px 8px">{_logo(base)}</td></tr>'
        f'<tr><td style="padding:16px 32px 8px">{"".join(blocks)}</td></tr>'
        f'<tr><td style="padding:16px 32px 28px;border-top:1px solid {LINE};font-size:13px;line-height:20px;'
        f'color:{INK_MUTED}">{html.escape(labels["why"])}<br>{help_link}<br>{footer_links}<br>{html.escape(_copyright(labels))}</td></tr>'
        f'</table></td></tr></table></body></html>')


def _solid(colour: str) -> str:
    """A background Gmail's dark mode keeps: the colour, and the same colour as a 1px gradient image."""
    return f"background-color:{colour};background-image:linear-gradient({colour},{colour})"


def _logo(base: str) -> str:
    """The lockup on a small white rounded tile, so it reads on a dark (inverted) card too."""
    return (f'<table role="presentation" cellpadding="0" cellspacing="0"><tr>'
            f'<td bgcolor="{SURFACE}" style="{_solid(SURFACE)};border-radius:12px;padding:8px 12px">'
            f'<img src="{html.escape(base)}/brand/lockup-email.png" width="160" height="37" alt="NivasGo" '
            f'style="display:block;border:0"></td></tr></table>')


def _solid_button(url: str, label: str, padding: str) -> str:
    """The primary button: a brand-colour cell (bgcolor + inline background + gradient) holding a white label that
    Gmail's inversion can't darken (the blend pair, see the module notes). The whole cell is the link's area."""
    return (f'<table role="presentation" cellpadding="0" cellspacing="0" style="display:inline-table;'
            f'border-collapse:separate;margin:0 0 8px"><tr>'
            f'<td bgcolor="{BRAND}" style="{_solid(BRAND)};border-radius:999px">'
            f'<a href="{html.escape(url, quote=True)}" style="display:inline-block;padding:{padding};'
            f'color:{SURFACE};text-decoration:none;font-weight:600;font-size:16px;line-height:20px;'
            f'border-radius:999px"><span class="gmail-screen"><span class="gmail-difference" style="color:{SURFACE}">'
            f'{html.escape(label)}</span></span></a></td></tr></table>')


def _button(url: str, label: str) -> str:
    return f'<div style="margin:8px 0 12px">{_solid_button(url, label, "14px 24px")}</div>'


def _action(url: str, label: str, primary: bool) -> str:
    if primary:
        return _solid_button(url, label, "14px 24px")
    return (f'<a href="{html.escape(url, quote=True)}" style="display:inline-block;background:{SURFACE};color:{INK};'
            f'border:2px solid {INK};text-decoration:none;font-weight:600;font-size:16px;line-height:20px;'
            f'padding:12px 24px;border-radius:999px;margin:0 0 8px">{html.escape(label)}</a>')


def _ours(url: str, base: str) -> bool:
    return bool(re.fullmatch(r"https?://\S+", url)) and (url == base or url.startswith(base + "/"))


def _linkify(line: str, base: str) -> str:
    """Escapes a line and makes our own links (the site's) clickable; any other URL, e.g. inside a name or a reason
    someone typed, stays plain text."""
    out, last = [], 0
    for m in re.finditer(_URL_RE, line):
        if not _ours(m.group(0), base):
            continue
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
