"""Hindi PDFs (draft, needs native review): the receipt, the invoice and the resident register render with
Devanagari text and Noto Sans Devanagari embedded, never boxes or English."""
import io
import re
from datetime import datetime
from zoneinfo import ZoneInfo

import pytest
from pypdf import PdfReader

from app.pdf import document_pdf
from tests.conftest import resident
from tests.test_authority import zone  # noqa: F401  (a fixture)


@pytest.fixture()
def pg(client, world, girls_pg):
    pid = girls_pg["property"]["id"]
    client.post(f"/v1/properties/{pid}/vacancy/confirm", headers=world["owner"]["h"])
    return {"id": pid, **girls_pg}


def skeleton(text: str) -> str:
    """pypdf lists glyphs in drawing order, so the short i-matra and the reph come out in the wrong place: compare
    the text without them (and without whitespace). Letters that are missing or boxes still fail."""
    return "".join(c for c in text if c not in "िर्" and not c.isspace())


def read(content: bytes) -> tuple[str, str]:
    """(the text, the names of the embedded fonts)"""
    reader = PdfReader(io.BytesIO(content))
    text = "".join(page.extract_text() or "" for page in reader.pages)
    fonts = set()
    for page in reader.pages:
        for f in (page["/Resources"].get("/Font") or {}).values():
            fonts.add(str(f.get_object().get("/BaseFont")))
    return text, " ".join(sorted(fonts))


def ledger_row(kind: str) -> dict:
    return {"kind": kind, "entry_type": "payment_received", "number": "RCT/2026-27/000001",
            "issued_at": datetime(2026, 12, 18, 10, 0, tzinfo=ZoneInfo("Asia/Kolkata")),
            "seller_legal_name": None, "property": "Sri Sai Ladies Hostel", "seller_gstin": None,
            "resident": "Sravya Rao", "room": "101", "bed": "A", "method": "upi", "external_ref": "UPI123",
            "period": datetime(2026, 12, 1).date(), "sac_code": "996311", "taxable_paise": 750000, "tax_paise": 0}


def test_a_hindi_receipt_and_invoice_render_in_devanagari():
    text, fonts = read(document_pdf(ledger_row("receipt"), "hi"))
    assert skeleton("भुगतान रसीद") in skeleton(text) and skeleton("निवासी") in skeleton(text)
    assert skeleton("क्रमांक") in skeleton(text) and "UPI" in text and "₹7,500" in text
    assert "Payment receipt" not in text
    assert not re.search(r"\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b", text)  # dates in Hindi too
    assert "Noto-Sans-Devanagari" in fonts
    text, _ = read(document_pdf(ledger_row("invoice"), "hi"))
    assert skeleton("किराया इनवॉइस") in skeleton(text) and "Rent invoice" not in text


def test_the_hindi_resident_register_and_rent_roll_render_in_devanagari(client, db, world, pg):
    h = world["owner"]["h"]
    client.post("/v1/stays/move-in", headers=h, json={
        "bed_id": pg["r102"]["beds"][0]["id"], "resident": resident(full_name="Sravya Rao"),
        "move_in_date": "2026-10-01"})
    client.post("/v1/billing/run", headers=h, json={"period": "2026-11"})
    r = client.get(f"/v1/properties/{pg['id']}/exports/resident-register.pdf", headers=h, params={"language": "hi"})
    assert r.status_code == 200 and r.headers["cache-control"] == "no-store"
    text, fonts = read(r.content)
    for hindi in ("निवासी रजिस्टर", "स्थायी पता", "पुलिस सत्यापन", "आपातकालीन संपर्क"):
        assert skeleton(hindi) in skeleton(text), hindi
    assert "Resident register" not in text and "Sravya" in text and "Noto-Sans-Devanagari" in fonts
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'export.resident_register'").fetchone()[0] == 1
    roll, _ = read(client.get(f"/v1/properties/{pg['id']}/exports/rent-roll.pdf", headers=h,
                              params={"language": "hi"}).content)
    assert skeleton("किराया सूची") in skeleton(roll) and skeleton("बकाया किराया") in skeleton(roll)
    # Another operator's property is still a 404 in Hindi.
    other = client.get(f"/v1/properties/{pg['id']}/exports/resident-register.pdf", headers=world["other_owner"]["h"],
                       params={"language": "hi"})
    assert other.status_code == 404


# --- move-out settlement, income & expenses, authority exports and the plan invoice (Hindi, draft) -------------

ENGLISH_MONTHS = re.compile(r"\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\b")


def test_the_hindi_move_out_settlement_renders_in_devanagari(client, world, pg):
    from app.routers.stays import today_ist
    from tests.test_stays_and_vacancy import move_in

    h = world["owner"]["h"]
    stay = move_in(client, h, pg["r101"]["beds"][0]["id"]).json()
    client.post("/v1/billing/run", headers=h, json={"period": today_ist().strftime("%Y-%m")})
    out = client.post(f"/v1/stays/{stay['id']}/move-out", headers=h, json={
        "deductions": [{"amount_paise": 50000, "reason": "Broken cupboard lock"}],
        "refund_paise": 950000, "refund_method": "upi", "refund_ref": "UPI-REFUND-1"})
    assert out.status_code == 200, out.text
    r = client.get(f"/v1/stays/{stay['id']}/settlement.pdf", headers=h, params={"language": "hi"})
    assert r.status_code == 200 and r.headers["cache-control"] == "no-store"
    text, fonts = read(r.content)
    for hindi in ("मूव-आउट सेटलमेंट", "बकाया किराया", "जमा डिपॉज़िट", "कटौती", "वापसी"):
        assert skeleton(hindi) in skeleton(text), hindi
    assert "Move-out settlement" not in text and "Deposit held" not in text and "₹9,500" in text
    assert not ENGLISH_MONTHS.search(text) and "Noto-Sans-Devanagari" in fonts


def test_the_hindi_income_and_expenses_pdf_renders_in_devanagari(client, world, pg):
    from tests.test_money_book import add

    h = world["owner"]["h"]
    add(client, h, pg["id"], "out", 245000, "groceries")
    add(client, h, pg["id"], "in", 30000, "laundry")
    r = client.get("/v1/book/export.pdf", headers=h, params={"property_id": pg["id"], "language": "hi"})
    assert r.status_code == 200
    text, fonts = read(r.content)
    for hindi in ("आय और खर्च", "किराना / मेस", "प्राप्त से ज़्यादा खर्च", "तारीख़"):
        assert skeleton(hindi) in skeleton(text), hindi
    assert "Income & expenses" not in text and "Groceries" not in text and "-₹" not in text
    assert not ENGLISH_MONTHS.search(text) and "Noto-Sans-Devanagari" in fonts


def test_the_hindi_plan_invoice_renders_in_devanagari(client, world):
    from tests.test_pricing import place

    owner = world["owner"]
    place(client, owner["h"])
    inv = client.post("/v1/owner/plan", headers=owner["h"], json={"plan_key": "basic"}).json()["invoice"]
    r = client.get(f"/v1/owner/plan/invoices/{inv['id']}/invoice.pdf", headers=owner["h"], params={"language": "hi"})
    assert r.status_code == 200
    text, fonts = read(r.content)
    for hindi in ("टैक्स इनवॉइस", "विवरण", "कर योग्य मूल्य", "देय"):
        assert skeleton(hindi) in skeleton(text), hindi
    assert "Tax invoice" not in text and "Taxable value" not in text and "Place of supply" not in text
    assert not ENGLISH_MONTHS.search(text) and "Noto-Sans-Devanagari" in fonts
    # The Telugu invoice is Telugu too (it used to be English whatever the language).
    te, _ = read(client.get(f"/v1/owner/plan/invoices/{inv['id']}/invoice.pdf", headers=owner["h"],
                            params={"language": "te"}).content)
    assert "Tax invoice" not in te and "Taxable value" not in te


def test_the_hindi_authority_exports_render_in_devanagari(client, db, zone):  # noqa: F811
    from tests.test_authority import approved

    a = zone["officer_a"]
    rid = approved(client, zone)
    for url, expect in ((f"/v1/authority/requests/{rid}/residents.pdf?language=hi", "निवासी"),
                        ("/v1/authority/properties/export.pdf?language=hi", "अनुपालन")):
        r = client.get(url, headers=a["h"])
        assert r.status_code == 200 and r.headers["x-export-id"], url
        text, fonts = read(r.content)
        assert skeleton(expect) in skeleton(text) and skeleton("गोपनीय") in skeleton(text), url
        assert "Confidential" not in text and "Export EX" not in text
        assert not ENGLISH_MONTHS.search(text) and "Noto-Sans-Devanagari" in fonts
