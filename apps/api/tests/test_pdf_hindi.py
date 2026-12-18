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
