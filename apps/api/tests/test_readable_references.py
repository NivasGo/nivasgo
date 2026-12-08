"""Readable references (SaaradhiGo lessons, item 3; migration 034).

People see BK- (bookings), VS- (visits), PY- (payments), RF- (refunds) and MI- (move-ins): six characters with
no 0/O/1/I, unique, and never changed. A PY- reference names a payment and never opens or pays anything (the
unguessable ng_ reference does that). Invoice and receipt numbers stay sequential per operator and financial
year and fit GST's 16 characters. No UUID or hex id reaches a message or a PDF.
"""
import re
from datetime import date
from uuid import UUID, uuid4

import psycopg
import pytest
from psycopg.rows import dict_row

from app import payments as pay
from app import refs
from app.integrations import payments as gw
from app.notifications.catalog import CATALOG
from tests.conftest import TEST_DSN, resident
from tests.test_authority import pdf_text
from tests.test_bookings import slots
from tests.test_payments import _link, accepted_booking, complete, moved_in, pg  # noqa: F401  (pg: fixture)

REF = {p: re.compile(rf"^{p}-[2-9A-HJ-NP-Z]{{6}}$") for p in ("BK", "VS", "PY", "RF", "MI")}
GST_NUMBER = re.compile(r"^[A-Za-z0-9/-]{1,16}$")

# What must never reach a person: a UUID, our ng_/rf_ references, or any hex run of 8+ with letters and digits.
RAW_ID = re.compile(
    r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
    r"|(?:ng|rf)_[0-9a-f]{8,}"
    r"|(?<![0-9a-z])(?=[0-9a-f]*[a-f])(?=[0-9a-f]*[0-9])[0-9a-f]{8,}(?![0-9a-z])",
    re.IGNORECASE)
PAY_LINK = re.compile(r"/pay/[A-Za-z0-9_-]+")  # opaque random token (not an id): masked before scanning


def raw_ids(text: str) -> list[str]:
    return RAW_ID.findall(PAY_LINK.sub("/pay/TOKEN", text))


def test_the_scan_catches_what_it_should():
    """Canary: the pattern finds each kind of id and leaves readable text alone."""
    assert raw_ids(f"Open https://x.in/bookings?id={uuid4()}")
    assert raw_ids("Ref ng_0123456789abcdef01234567") and raw_ids("Export 3F2A9C1B") and raw_ids("rf_9a8b7c6d5e4f")
    assert not raw_ids("Ref BK-7KQ4XM · RCT/26-27/000042 · ₹7,500 · +919000400001 · 2026-12-04 · REQ-12")
    assert not raw_ids("Pay at https://x.in/pay/Ab3_x-9fA0c1b2d3e4f5")


def _slug(db, pg):  # noqa: F811
    return db.execute("SELECT slug FROM properties WHERE id = %s", (pg["id"],)).fetchone()[0]


def test_every_record_gets_a_readable_reference_people_see_and_support_can_find(client, db, world, pg):  # noqa: F811
    t, h, admin = pg["tenant"], world["owner"]["h"], world["admin"]["h"]
    visit = client.post("/v1/visits", headers=t["h"], json={
        "property_id": pg["id"], "slot_at": slots(client, pg | {"slug": _slug(db, pg)})[0]}).json()
    assert REF["VS"].match(visit["ref"]), visit["ref"]

    b = accepted_booking(client, world, pg)
    assert REF["BK"].match(b["ref"])
    co = client.post(f"/v1/bookings/{b['id']}/pay", headers=t["h"]).json()
    complete(client, co["reference"])
    status = client.get(f"/v1/payments/{co['reference']}").json()
    assert REF["PY"].match(status["ref"]) and status["refund_ref"] is None
    mine = {i["id"]: i for i in client.get("/v1/me/bookings", headers=t["h"]).json()["items"]}[b["id"]]
    assert (mine["ref"], mine["payment_ref"]) == (b["ref"], status["ref"])

    owner_view = {i["id"]: i["ref"] for i in client.get("/v1/owner/requests", headers=h).json()["items"]}
    assert owner_view[b["id"]] == b["ref"] and owner_view[visit["id"]] == visit["ref"]

    # Support finds the booking and the payment by the references people quote.
    found = client.get("/v1/admin/bookings", headers=admin, params={"ref": b["ref"]}).json()["items"]
    assert [i["id"] for i in found] == [b["id"]] and found[0]["ref"] == b["ref"]
    paid = client.get("/v1/admin/payments", headers=admin, params={"ref": status["ref"]}).json()["items"]
    assert [p["ref"] for p in paid] == [status["ref"]]

    # Move-in (MI-), and a refund (RF-) of a rent payment.
    stay = moved_in(client, world, pg, phone="+919000400002", bed_index=1)
    residents = client.get(f"/v1/properties/{pg['id']}/residents", headers=h).json()["items"]
    stay_ref = next(r["stay_ref"] for r in residents if r["stay_id"] == stay)
    assert REF["MI"].match(stay_ref)
    assert client.get(f"/v1/stays/{stay}/statement", headers=h).json()["stay"]["ref"] == stay_ref
    _, url = _link(db, stay, world)
    rent = client.post(f"/v1/pay/{url.rsplit('/', 1)[1]}/start").json()
    complete(client, rent["reference"])
    refund = client.post(f"/v1/admin/payments/{rent['reference']}/refund", headers=admin,
                         json={"reason": "Paid twice by mistake"}).json()
    assert REF["RF"].match(refund["ref"])
    assert client.get(f"/v1/payments/{rent['reference']}").json()["refund_ref"] == refund["ref"]

    # Audit screen: entities read as references, never as ids.
    entries = client.get("/v1/admin/audit", headers=admin, params={"limit": 100}).json()["items"]
    shown = " ".join(f"{e['entity_ref'] or ''} {' '.join(str(v) for v in e['detail'].values())}" for e in entries)
    assert b["ref"] in shown and not raw_ids(shown), raw_ids(shown)

    # Unique, and all from the alphabet.
    for table in ("bookings", "visits", "payment_orders", "refunds", "stays"):
        n, distinct = db.execute(f"SELECT count(*), count(DISTINCT ref) FROM {table}").fetchone()  # noqa: S608
        assert n == distinct > 0, table


def test_references_use_the_alphabet_and_never_change(db, client, world, pg):  # noqa: F811
    drawn = "".join(r[0] for r in db.execute("SELECT ref_chars(6) FROM generate_series(1, 2000)"))
    assert set(drawn) <= set(refs.ALPHABET) and not set(drawn) & set("0O1I")
    assert len(set(drawn)) == 32  # every symbol is used
    derived = refs.from_uuid("EX", uuid4())
    assert re.fullmatch(r"EX-[2-9A-HJ-NP-Z]{6}", derived)
    assert refs.from_uuid("EX", UUID(int=7)) == refs.from_uuid("EX", UUID(int=7))  # stable

    b = accepted_booking(client, world, pg)
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("UPDATE bookings SET ref = 'BK-2222AA' WHERE id = %s", (b["id"],))
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("UPDATE bookings SET ref = 'BK-0O1I00' WHERE id = %s", (b["id"],))
    unique = {r[0] for r in db.execute(
        """SELECT conrelid::regclass::text FROM pg_constraint
           WHERE contype = 'u' AND conname LIKE '%%_ref_key'""")}
    assert unique >= {"bookings", "visits", "payment_orders", "refunds", "stays"}  # the database refuses a duplicate


def test_a_payment_reference_opens_and_pays_nothing(client, db, world, pg):  # noqa: F811
    b = accepted_booking(client, world, pg)
    co = client.post(f"/v1/bookings/{b['id']}/pay", headers=pg["tenant"]["h"]).json()
    py = db.execute("SELECT ref FROM payment_orders WHERE reference = %s", (co["reference"],)).fetchone()[0]
    assert REF["PY"].match(py)

    assert client.get(f"/v1/payments/{py}").status_code == 404
    assert client.get(f"/v1/payments/simulated/{py}").status_code == 404
    assert client.post(f"/v1/payments/simulated/{py}/complete", json={"outcome": "success"}).status_code == 404
    assert client.get(f"/v1/pay/{py}").status_code == 404
    assert client.post(f"/v1/pay/{py}/start").status_code == 404
    assert client.post(f"/v1/admin/payments/{py}/refund", headers=world["admin"]["h"],
                       json={"reason": "Trying the readable one"}).status_code == 404
    # A gateway update naming the PY- reference matches no order.
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as conn:
        outcome = pay.apply_update(conn, "simulated", gw.PaymentUpdate(
            event_id="evt_py_test", event_type="payment.captured", status="paid", reference=py,
            amount_paise=co["amount_paise"]))
    assert outcome == "unmatched"
    assert db.execute("SELECT status::text FROM payment_orders WHERE ref = %s", (py,)).fetchone()[0] == "created"
    assert client.get(f"/v1/payments/{co['reference']}").json()["status"] != "paid"


def test_invoice_and_receipt_numbers_fit_gst_and_keep_their_sequence(client, db, world, pg):  # noqa: F811
    h = world["owner"]["h"]
    stay = moved_in(client, world, pg)
    fy = db.execute("SELECT financial_year((now() AT TIME ZONE 'Asia/Kolkata')::date)").fetchone()[0]
    db.execute("""INSERT INTO document_counters (operator_id, kind, fy, last_number) VALUES (%s, 'receipt', %s, 41)
                  ON CONFLICT (operator_id, kind, fy) DO UPDATE SET last_number = 41""", (world["operator_id"], fy))
    client.post("/v1/ledger/payments", headers=h, json={"stay_id": stay, "amount_paise": 500000, "method": "cash"})
    client.post("/v1/billing/run", headers=h, json={"period": date.today().strftime("%Y-%m")})
    numbers = {k: n for k, n in db.execute("SELECT kind, number FROM ledger_documents")}
    assert numbers["receipt"] == f"RCT/{fy[2:]}/000042"  # carries on from the last number issued
    assert re.fullmatch(rf"INV/{fy[2:]}/\d{{6}}", numbers["invoice"])
    for (number,) in db.execute("SELECT number FROM ledger_documents"):
        assert GST_NUMBER.match(number) and len(number) <= 16, number
    valid = db.execute("SELECT convalidated FROM pg_constraint WHERE conname = 'ledger_documents_number_gst'")
    assert valid.fetchone() is not None  # new numbers are checked by the database


def test_no_raw_id_in_any_message_or_pdf(client, db, world, pg):  # noqa: F811
    """Runs the flows that send messages and print documents, then scans what a person would read."""
    t, h, admin = pg["tenant"], world["owner"]["h"], world["admin"]["h"]
    visit = client.post("/v1/visits", headers=t["h"], json={
        "property_id": pg["id"], "slot_at": slots(client, pg | {"slug": _slug(db, pg)})[0]}).json()
    client.post(f"/v1/owner/visits/{visit['id']}/confirm", headers=h)
    b = accepted_booking(client, world, pg)
    client.post(f"/v1/owner/bookings/{b['id']}/mark-paid", headers=h, json={"reference": "UPI 77"})
    stay = client.post("/v1/stays/move-in", headers=h, json={
        "bed_id": b["bed_id"], "booking_id": b["id"],
        "resident": resident(phone=t["phone"])}).json()["id"]
    _, url = _link(db, stay, world)
    rent = client.post(f"/v1/pay/{url.rsplit('/', 1)[1]}/start").json()
    complete(client, rent["reference"])
    client.post(f"/v1/admin/payments/{rent['reference']}/refund", headers=admin, json={"reason": "Paid twice"})
    client.post("/v1/billing/run", headers=h, json={"period": date.today().strftime("%Y-%m")})

    # Templates: no id-shaped text in any body; messages sent: no id in any visible variable.
    for tpl in CATALOG:
        assert not raw_ids(tpl.body), (tpl.event_key, tpl.channel)
    sent = db.execute("SELECT event_key, variables FROM notifications_outbox").fetchall()
    assert {"visit.confirmed", "booking.accepted", "payment.receipt"} <= {e for e, _ in sent}
    for event, variables in sent:
        # The owner's request link (SMS, push) is a console URL that needs the owner's login, like the email's
        # Accept / Decline links (quick_reply.py): the id in it is a locator, never shown as a reference.
        skip = event == "booking.requested"
        visible = " ".join(str(v) for k, v in (variables or {}).items()
                           if not k.startswith("_") and not (skip and k == "link"))
        assert not raw_ids(visible), (event, raw_ids(visible))

    # Every receipt and invoice, as a PDF.
    entries = [r[0] for r in db.execute("SELECT ledger_entry_id FROM ledger_documents")]
    assert len(entries) >= 3
    for entry in entries:
        text = pdf_text(client.get(f"/v1/ledger/{entry}/document.pdf", headers=h).content)
        assert not raw_ids(text), (entry, raw_ids(text))
    booking_receipt = db.execute(
        """SELECT d.ledger_entry_id FROM ledger_documents d JOIN ledger_entries e ON e.id = d.ledger_entry_id
           WHERE e.reason = 'Booking amount'""").fetchone()[0]
    assert b["ref"] in pdf_text(client.get(f"/v1/ledger/{booking_receipt}/document.pdf", headers=h).content)
