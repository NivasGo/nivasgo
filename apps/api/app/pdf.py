"""PDF rendering with WeasyPrint (Pango + HarfBuzz shape Telugu and Devanagari correctly; Noto fonts in the image).

Documents are plain HTML tables with escaped values; nothing user-supplied is ever treated as markup.
"""
import html
from collections.abc import Sequence
from datetime import datetime
from zoneinfo import ZoneInfo

from app import datefmt
from app.pdf_text import label

IST = ZoneInfo("Asia/Kolkata")

CSS = """
@page { size: A4 landscape; margin: 14mm 12mm 16mm;
        @bottom-left { content: element(footer); } @bottom-right { content: counter(page) " / " counter(pages);
        font: 8pt 'Noto Sans', 'Noto Sans Telugu', 'Noto Sans Devanagari', sans-serif; color: #4C5666; } }
body { font: 9pt/1.4 'Noto Sans', 'Noto Sans Telugu', 'Noto Sans Devanagari', sans-serif; color: #0E2236; }
h1 { font-size: 15pt; margin: 0 0 2mm; }
.sub { color: #4C5666; margin-bottom: 5mm; }
table { width: 100%; border-collapse: collapse; }
th { background: #F5F6F8; text-align: left; font-weight: 600; }
th, td { border: 0.5pt solid #E6E7EA; padding: 1.6mm 2mm; vertical-align: top; }
td.num, th.num { text-align: right; white-space: nowrap; }
tr.total td { font-weight: 700; background: #F5F6F8; }
footer { position: running(footer); font-size: 8pt; color: #4C5666; }
.wm { position: fixed; top: 38%; left: -10mm; right: -10mm; text-align: center; transform: rotate(-24deg);
      font-size: 22pt; font-weight: 700; color: rgba(198, 40, 40, 0.16); line-height: 1.3; }
.wm-line { color: #C62828; font-weight: 600; margin-bottom: 3mm; }
"""


def _esc(value: object) -> str:
    return html.escape("" if value is None else str(value))


def table_pdf(*, title: str, subtitle: str, columns: Sequence[tuple[str, bool]], rows: Sequence[Sequence[object]],
              footer: str, language: str, total: Sequence[object] | None = None,
              watermark: str | None = None) -> bytes:
    """columns: (header, numeric). Values are escaped here. A `watermark` is printed diagonally across
    every page and in a line under the title (authority exports, docs/adr/0023)."""
    from weasyprint import HTML  # imported lazily: heavy, and only PDF endpoints need it

    return HTML(string=table_html(title=title, subtitle=subtitle, columns=columns, rows=rows, footer=footer,
                                  language=language, total=total, watermark=watermark)).write_pdf()


def table_html(*, title: str, subtitle: str, columns: Sequence[tuple[str, bool]], rows: Sequence[Sequence[object]],
               footer: str, language: str, total: Sequence[object] | None = None,
               watermark: str | None = None) -> str:
    head = "".join(f'<th class="{"num" if num else ""}">{_esc(h)}</th>' for h, num in columns)
    body = "".join(
        "<tr>" + "".join(f'<td class="{"num" if columns[i][1] else ""}">{_esc(v)}</td>' for i, v in enumerate(r))
        + "</tr>" for r in rows)
    if total is not None:
        body += '<tr class="total">' + "".join(
            f'<td class="{"num" if columns[i][1] else ""}">{_esc(v)}</td>' for i, v in enumerate(total)) + "</tr>"
    mark = (f'<div class="wm" aria-hidden="true">{_esc(watermark)}</div><div class="wm-line">{_esc(watermark)}</div>'
            if watermark else "")
    foot = f"{footer} · {watermark}" if watermark else footer
    return (f'<!doctype html><html lang="{language}"><head><meta charset="utf-8"><style>{CSS}</style></head><body>'
            f"<footer>{_esc(foot)}</footer>{mark}<h1>{_esc(title)}</h1><div class=\"sub\">{_esc(subtitle)}</div>"
            f"<table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table></body></html>")


def generated_line(language: str, who: str) -> str:
    now = datetime.now(IST)
    when = f"{now.day} {now:%b %Y}, {now.hour % 12 or 12}:{now:%M} {'PM' if now.hour >= 12 else 'AM'}"
    return label("GENERATED", language).format(when=when, who=who)


DOC_CSS = """
@page { size: A5; margin: 14mm 12mm; }
body { font: 10pt/1.45 'Noto Sans', 'Noto Sans Telugu', 'Noto Sans Devanagari', sans-serif; color: #0E2236; }
h1 { font-size: 16pt; margin: 0 0 4mm; }
h2 { font-size: 11pt; margin: 2mm 0 1mm; }
table { width: 100%; border-collapse: collapse; margin-bottom: 5mm; }
th { text-align: left; font-weight: 600; color: #4C5666; width: 38%; }
th, td { padding: 1.4mm 0; vertical-align: top; border-bottom: 0.5pt solid #E6E7EA; }
td.num { text-align: right; white-space: nowrap; }
tr.total td, tr.total th { font-weight: 700; color: #0E2236; border-bottom: none; }
.note { color: #4C5666; font-size: 8pt; }
"""


def document_pdf(row: dict, language: str) -> bytes:
    """Invoice (rent charge) or receipt (payment / deposit), from a ledger_entries + ledger_documents row."""
    from weasyprint import HTML

    from app.money import rupees

    lbl = lambda name: label(name, language)  # noqa: E731
    issued = row["issued_at"].astimezone(IST)
    where = {"room": row["room"], "bed": row["bed"]}
    if row["kind"] == "invoice":
        period = row["period"]
        title = lbl("INVOICE_TITLE")
        what = lbl("DOC_RENT_FOR").format(month=datefmt.month(period, language) if period else "", **where)
    else:
        title = lbl("RECEIPT_TITLE")
        what = lbl("DOC_DEPOSIT_FOR" if row["entry_type"] == "deposit_received" else "DOC_PAYMENT_FOR").format(**where)
    lines = [(lbl("DOC_NUMBER"), row["number"]), (lbl("DOC_DATE"), datefmt.full_day(issued, language)),
             (lbl("DOC_FROM"), f"{row['seller_legal_name'] or row['property']}, {row['property']}")]
    if row["seller_gstin"]:
        lines.append((lbl("DOC_GSTIN"), row["seller_gstin"]))
    lines += [(lbl("DOC_TO"), row["resident"]), (lbl("DOC_FOR"), what)]
    if row["kind"] == "receipt":
        if row["method"]:
            lines.append((lbl("DOC_METHOD"), lbl(f"METHOD_{row['method'].upper()}")))
        if row["external_ref"]:
            lines.append((lbl("DOC_REFERENCE"), row["external_ref"]))
    else:
        lines.append((lbl("DOC_SAC"), row["sac_code"]))
    head = "".join(f"<tr><th>{_esc(k)}</th><td>{_esc(v)}</td></tr>" for k, v in lines)
    money = [(lbl("DOC_TAXABLE"), rupees(row["taxable_paise"]))]
    if row["tax_paise"]:
        money.append((lbl("DOC_TAX"), rupees(row["tax_paise"])))
    money_rows = "".join(f'<tr><th>{_esc(k)}</th><td class="num">{_esc(v)}</td></tr>' for k, v in money)
    grand = rupees(row["taxable_paise"] + row["tax_paise"])
    total = f'<tr class="total"><th>{_esc(lbl("DOC_TOTAL"))}</th><td class="num">{_esc(grand)}</td></tr>'
    doc = (f'<!doctype html><html lang="{language}"><head><meta charset="utf-8"><style>{DOC_CSS}</style></head>'
           f"<body><h1>{_esc(title)}</h1><table>{head}</table><table>{money_rows}{total}</table>"
           f'<p class="note">{_esc(lbl("DOC_NOTE"))}</p></body></html>')
    return HTML(string=doc).write_pdf()


def settlement_pdf(row: dict, language: str) -> bytes:
    """Move-out settlement statement (A5), from stays.move_out_settlement(): every amount comes from there."""
    from weasyprint import HTML

    from app.money import rupees

    lbl = lambda name: label(name, language)  # noqa: E731
    day = lambda d: datefmt.full_day(d, language)  # noqa: E731
    now = datetime.now(IST)
    head = [(lbl("DOC_DATE"), day(now)), (lbl("DOC_FROM"), row["property"]), (lbl("DOC_TO"), row["resident"]),
            (lbl("SET_STAY"), lbl("SET_STAY_LINE").format(room=row["room"], bed=row["bed"],
                                                          move_in=day(row["move_in_date"]),
                                                          move_out=day(row["move_out_date"]))),
            (lbl("DOC_REFERENCE"), row["ref"])]
    rent = [(lbl("SET_RENT_CHARGED"), rupees(row["rent_charged_paise"])),
            (lbl("SET_RENT_PAID"), rupees(row["rent_paid_paise"]))]
    rent += [(lbl("SET_CREDIT").format(start=day(c["period_start"]), end=day(c["period_end"]),
                                       stayed=c["days_stayed"], days=c["days_charged"]), rupees(c["amount_paise"]))
             for c in row["rent_credits"]]
    deposit = [(lbl("SET_HELD"), rupees(row["deposit_held_paise"]))]
    deposit += [(lbl("SET_DEDUCTION").format(reason=d["reason"]), "− " + rupees(d["amount_paise"]))
                for d in row["deductions"]] or [(lbl("SET_NO_DEDUCTIONS"), rupees(0))]
    refund = lbl("SET_REFUND")
    if row["refund_method"]:
        refund += f" ({lbl('METHOD_' + row['refund_method'].upper())})"

    def rows(lines: list[tuple[str, str]]) -> str:
        return "".join(f'<tr><th>{_esc(k)}</th><td class="num">{_esc(v)}</td></tr>' for k, v in lines)

    def total(k: str, v: str) -> str:
        return f'<tr class="total"><th>{_esc(k)}</th><td class="num">{_esc(v)}</td></tr>'

    ahead = (rows([(lbl("SET_PAID_AHEAD"), rupees(row["rent_paid_ahead_paise"]))])
             if row["rent_paid_ahead_paise"] else "")
    info = "".join(f"<tr><th>{_esc(k)}</th><td>{_esc(v)}</td></tr>" for k, v in head)
    balanced = f'<p class="note">✓ {_esc(lbl("SET_BALANCED"))}</p>' if row["balanced"] else ""
    doc = (f'<!doctype html><html lang="{language}"><head><meta charset="utf-8"><style>{DOC_CSS}</style></head>'
           f"<body><h1>{_esc(lbl('SETTLEMENT_TITLE'))}</h1><table>{info}</table>"
           f"<h2>{_esc(lbl('SET_RENT'))}</h2><table>{rows(rent)}"
           f"{total(lbl('SET_PENDING'), rupees(row['pending_rent_paise']))}{ahead}</table>"
           f"<h2>{_esc(lbl('SET_DEPOSIT'))}</h2><table>{rows(deposit)}"
           f"{total(refund, rupees(row['refund_paise']))}</table>{balanced}"
           f'<p class="note">{_esc(lbl("SET_NOTE"))}</p></body></html>')
    return HTML(string=doc).write_pdf()
