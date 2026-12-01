"""PDF rendering with WeasyPrint (Pango + HarfBuzz shape Telugu correctly; Noto fonts in the image).

Documents are plain HTML tables with escaped values; nothing user-supplied is ever treated as markup.
"""
import html
from collections.abc import Sequence
from datetime import datetime
from zoneinfo import ZoneInfo

from app.pdf_text import label

IST = ZoneInfo("Asia/Kolkata")

CSS = """
@page { size: A4 landscape; margin: 14mm 12mm 16mm;
        @bottom-left { content: element(footer); } @bottom-right { content: counter(page) " / " counter(pages);
        font: 8pt 'Noto Sans', 'Noto Sans Telugu', sans-serif; color: #6B7078; } }
body { font: 9pt/1.4 'Noto Sans', 'Noto Sans Telugu', sans-serif; color: #1B1F24; }
h1 { font-size: 15pt; margin: 0 0 2mm; }
.sub { color: #4A4F57; margin-bottom: 5mm; }
table { width: 100%; border-collapse: collapse; }
th { background: #F7F6F2; text-align: left; font-weight: 600; }
th, td { border: 0.5pt solid #DEDBD3; padding: 1.6mm 2mm; vertical-align: top; }
td.num, th.num { text-align: right; white-space: nowrap; }
tr.total td { font-weight: 700; background: #F7F6F2; }
footer { position: running(footer); font-size: 8pt; color: #6B7078; }
"""


def _esc(value: object) -> str:
    return html.escape("" if value is None else str(value))


def table_pdf(*, title: str, subtitle: str, columns: Sequence[tuple[str, bool]], rows: Sequence[Sequence[object]],
              footer: str, language: str, total: Sequence[object] | None = None) -> bytes:
    """columns: (header, numeric). Values are escaped here."""
    from weasyprint import HTML  # imported lazily: heavy, and only PDF endpoints need it

    head = "".join(f'<th class="{"num" if num else ""}">{_esc(h)}</th>' for h, num in columns)
    body = "".join(
        "<tr>" + "".join(f'<td class="{"num" if columns[i][1] else ""}">{_esc(v)}</td>' for i, v in enumerate(r))
        + "</tr>" for r in rows)
    if total is not None:
        body += '<tr class="total">' + "".join(
            f'<td class="{"num" if columns[i][1] else ""}">{_esc(v)}</td>' for i, v in enumerate(total)) + "</tr>"
    doc = (f'<!doctype html><html lang="{language}"><head><meta charset="utf-8"><style>{CSS}</style></head><body>'
           f"<footer>{_esc(footer)}</footer><h1>{_esc(title)}</h1><div class=\"sub\">{_esc(subtitle)}</div>"
           f"<table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table></body></html>")
    return HTML(string=doc).write_pdf()


def generated_line(language: str, who: str) -> str:
    now = datetime.now(IST)
    when = f"{now.day} {now:%b %Y}, {now.hour % 12 or 12}:{now:%M} {'PM' if now.hour >= 12 else 'AM'}"
    return label("GENERATED", language).format(when=when, who=who)
