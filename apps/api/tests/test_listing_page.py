"""Listing page part C: every safety check with its state (an expired one is "Renewal pending"), and when
NivasGo last checked."""
from tests.conftest import completed_upload, make_user
from tests.test_search import make_listing


def test_every_check_with_its_state_and_the_last_check(client, db):
    op = db.execute("INSERT INTO operators (name, phone) VALUES ('Checks PG', '+919800000701') "
                    "RETURNING id").fetchone()[0]
    owner = make_user(db, "+919800000702", "Checks Owner", [("owner", op)])
    admin = make_user(db, "+919800000703", "Checker", [("platform_admin", None)], mfa=True)
    listing = make_listing(db, op, "Checked PG", food=True)

    def doc(kind, expires, verified=True):
        db.execute(
            """INSERT INTO compliance_documents (property_id, doc_type, doc_number, issued_on, expires_on, file_url,
                                                 verified_by, verified_at, upload_id)
               VALUES (%s, %s, 'N-1', current_date - 400, %s, 'private/x', %s, CASE WHEN %s THEN now() END, %s)""",
            (listing["id"], kind, expires, admin["id"] if verified else None, verified,
             completed_upload(db, owner["id"], listing["id"])))

    doc("police_registration", None)
    doc("fire_noc", "2026-01-01")             # expired
    doc("trade_licence", "2099-01-01", verified=False)
    checks = {c["kind"]: c for c in client.get(f"/v1/public/listings/{listing['slug']}").json()["verification"]
              ["all_checks"]}
    assert checks["police_registration"]["status"] == "valid"
    assert checks["fire_noc"]["status"] == "expired" and checks["fire_noc"]["valid_until"] == "2026-01-01"
    assert checks["trade_licence"]["status"] == "unverified"
    assert checks["fssai"]["status"] == "missing"          # meals are served, so the food licence counts
    assert "labour_licence" not in checks
    v = client.get(f"/v1/public/listings/{listing['slug']}").json()["verification"]
    assert v["checked_at"] is not None


def test_no_food_licence_without_meals(client, db):
    op = db.execute("INSERT INTO operators (name, phone) VALUES ('No Food', '+919800000711') "
                    "RETURNING id").fetchone()[0]
    make_user(db, "+919800000712", "No Food Owner", [("owner", op)])
    listing = make_listing(db, op, "No Food PG", food=False)
    v = client.get(f"/v1/public/listings/{listing['slug']}").json()["verification"]
    assert "fssai" not in {c["kind"] for c in v["all_checks"]}
    assert v["checked_at"] is None
