"""Phase 8: admin console (verification, listings, bookings and disputes, finance, templates,
integrations, flags, audit log, users and DPDP data requests)."""
import json
from datetime import date, timedelta

import psycopg
import pytest

from tests.conftest import completed_upload, make_user
from tests.test_bookings import booking_body
from tests.test_payments import accepted_booking, complete
from tests.test_reviews import body as review_body
from tests.test_reviews import stay as review_stay

PHONE = "+919000400001"


@pytest.fixture()
def pg(client, db, world, girls_pg):
    pid = girls_pg["property"]["id"]
    client.post(f"/v1/properties/{pid}/vacancy/confirm", headers=world["owner"]["h"])
    db.execute("UPDATE properties SET listed = true WHERE id = %s", (pid,))
    slug = db.execute("SELECT slug FROM properties WHERE id = %s", (pid,)).fetchone()[0]
    return {"id": pid, "slug": slug, **girls_pg}


@pytest.fixture()
def staff(db):
    """One user per platform role, TOTP done in the session."""
    return {role: make_user(db, f"+9190002001{i}{i}", f"{role.title()} Person", [(role, None)], mfa=True)
            for i, role in enumerate(("support", "finance", "moderator"))}


def outbox(db, event_key):
    return db.execute("SELECT to_address, variables FROM notifications_outbox WHERE event_key = %s ORDER BY id",
                      (event_key,)).fetchall()


def audits(db, action):
    return db.execute("SELECT count(*) FROM audit_log WHERE action = %s", (action,)).fetchone()[0]


def test_admin_endpoints_need_the_right_platform_role(client, db, world, staff):
    tenant = make_user(db, PHONE, "Priya Reddy", [("tenant", None)])
    no_totp = make_user(db, "+919000200088", "Admin no TOTP", [("platform_admin", None)])
    for path in ("/v1/admin/overview", "/v1/admin/audit", "/v1/admin/integrations", "/v1/admin/finance/summary"):
        for who in (tenant, world["owner"], no_totp):
            assert client.get(path, headers=who["h"]).status_code in (401, 403), (path, who["phone"])
    assert client.get("/v1/admin/overview", headers=staff["support"]["h"]).status_code == 200
    # Each role reaches only its own area.
    assert client.get("/v1/admin/finance/summary", headers=staff["support"]["h"]).status_code == 403
    assert client.get("/v1/admin/finance/summary", headers=staff["finance"]["h"]).status_code == 200
    assert client.get("/v1/admin/bookings", headers=staff["finance"]["h"]).status_code == 200  # to cancel paid
    assert client.get("/v1/admin/disputes", headers=staff["finance"]["h"]).status_code == 403
    assert client.get("/v1/admin/bookings", headers=staff["support"]["h"]).status_code == 200
    assert client.get("/v1/admin/listings", headers=staff["moderator"]["h"]).status_code == 200
    assert client.get("/v1/admin/listings", headers=staff["support"]["h"]).status_code == 403
    for path in ("/v1/admin/audit", "/v1/admin/integrations", "/v1/admin/compliance-documents"):
        assert client.get(path, headers=staff["support"]["h"]).status_code == 403
        assert client.get(path, headers=world["admin"]["h"]).status_code == 200


def test_document_rejection_tells_the_owner_and_never_counts(client, db, world, pg, staff):
    pid = pg["id"]
    doc = client.post(f"/v1/properties/{pid}/compliance-documents", headers=world["owner"]["h"], json={
        "doc_type": "fire_noc", "doc_number": "TSFS/1187", "issued_on": "2025-02-14", "expires_on": "2028-02-13",
        "upload_id": completed_upload(db, world["owner"]["id"], pid)}).json()
    queue = client.get("/v1/admin/compliance-documents", headers=world["admin"]["h"]).json()["items"]
    assert [d["id"] for d in queue] == [doc["id"]] and queue[0]["operator"] == "Sri Sai Hostels"

    url = f"/v1/admin/compliance-documents/{doc['id']}/reject"
    assert client.post(url, headers=staff["moderator"]["h"], json={"reason": "Expired NOC"}).status_code == 403
    assert client.post(url, headers=world["admin"]["h"], json={"reason": "no"}).status_code == 422
    r = client.post(url, headers=world["admin"]["h"],
                    json={"reason": "The NOC on the document expired on 13 Feb 2026."})
    assert r.status_code == 200 and r.json()["rejection_reason"].startswith("The NOC")
    assert client.post(url, headers=world["admin"]["h"], json={"reason": "Again please"}).json()["code"] \
        == "document_wrong_state"
    verify = client.post(f"/v1/admin/compliance-documents/{doc['id']}/verify", headers=world["admin"]["h"])
    assert verify.status_code == 422  # DB: never verified and rejected at once

    status = client.get(f"/v1/properties/{pid}/compliance", headers=world["owner"]["h"]).json()["documents"]
    fire = next(d for d in status if d["doc_type"] == "fire_noc")
    assert fire["status"] == "missing" and fire["rejection_reason"].startswith("The NOC")
    sent = outbox(db, "compliance.rejected")
    assert sent and sent[0][1]["reason"].startswith("The NOC")
    assert client.get("/v1/admin/compliance-documents", params={"state": "rejected"},
                      headers=world["admin"]["h"]).json()["items"][0]["id"] == doc["id"]
    assert audits(db, "compliance.reject") == 1


def test_suspended_listing_leaves_search_and_owner_cannot_relist(client, db, world, pg, staff):
    mod = staff["moderator"]["h"]
    assert any(c["slug"] == pg["slug"] for c in client.get("/v1/admin/listings", headers=mod).json()["items"])
    r = client.post(f"/v1/admin/properties/{pg['id']}/suspend", headers=mod,
                    json={"reason": "Photos are of a different building"})
    assert r.status_code == 200 and r.json()["listed"] is False and r.json()["suspended_at"]
    assert client.get(f"/v1/public/listings/{pg['slug']}").status_code == 404
    assert outbox(db, "listing.suspended")[0][1]["reason"] == "Photos are of a different building"

    owner = world["owner"]["h"]
    assert client.post(f"/v1/properties/{pg['id']}/publish", headers=owner).json()["code"] == "listing_suspended"
    settings = client.get(f"/v1/properties/{pg['id']}/settings", headers=owner).json()
    assert settings["suspension_reason"] == "Photos are of a different building"  # the owner sees why
    with pytest.raises(psycopg.errors.CheckViolation):  # the database refuses it too
        db.execute("UPDATE properties SET listed = true WHERE id = %s", (pg["id"],))

    suspended = client.get("/v1/admin/listings", params={"state": "suspended"}, headers=mod).json()["items"]
    assert [x["id"] for x in suspended] == [pg["id"]]
    assert client.post(f"/v1/admin/properties/{pg['id']}/reinstate", headers=mod).json()["suspended_at"] is None
    assert audits(db, "property.suspend") == 1 and audits(db, "property.reinstate") == 1


def test_disputes_tenant_reports_support_resolves(client, db, world, pg, staff):
    tenant = make_user(db, PHONE, "Priya Reddy", [("tenant", None)])
    b = client.post("/v1/bookings", headers=tenant["h"], json=booking_body(pg)).json()
    url = f"/v1/bookings/{b['id']}/disputes"
    text = {"kind": "listing_mismatch", "description": "The room had no attached bathroom as listed."}
    other = make_user(db, "+919000300077", "Someone", [("tenant", None)])
    assert client.post(url, headers=other["h"], json=text).status_code == 404  # not their booking
    r = client.post(url, headers=tenant["h"], json=text)
    assert r.status_code == 201 and r.json()["status"] == "open"
    assert client.post(url, headers=tenant["h"], json=text).json()["code"] == "dispute_exists"

    support = staff["support"]["h"]
    queue = client.get("/v1/admin/disputes", headers=support).json()["items"]
    assert queue[0]["tenant_name"] == "Priya Reddy" and queue[0]["booking_status"] == "requested"
    done = client.post(f"/v1/admin/disputes/{r.json()['id']}/resolve", headers=support,
                       json={"resolution": "We spoke to the owner; the listing now says common bathroom."})
    assert done.status_code == 200 and done.json()["status"] == "resolved"
    assert client.get("/v1/me/disputes", headers=tenant["h"]).json()[0]["resolution"].startswith("We spoke")
    assert outbox(db, "dispute.resolved")[0][0] == PHONE
    assert audits(db, "admin.disputes.list") == 1

    # Support can cancel the booking with a reason; the tenant is told.
    c = client.post(f"/v1/admin/bookings/{b['id']}/cancel", headers=support,
                    json={"reason": "The PG has closed for renovation"})
    assert c.status_code == 200 and c.json()["status"] == "cancelled"
    assert db.execute("SELECT cancelled_by FROM bookings WHERE id = %s", (b["id"],)).fetchone()[0] == "system"
    found = client.get("/v1/admin/bookings", params={"booking_id": b["id"]}, headers=support).json()["items"]
    assert len(found) == 1 and audits(db, "admin.bookings.list") >= 1


def test_finance_summary_reconcile_and_accounts(client, db, world, pg, staff):
    fin = staff["finance"]["h"]
    s = client.get("/v1/admin/finance/summary", headers=fin).json()
    assert s["provider"] == "simulated" and s["paid_30d_paise"] == 0
    r = client.post("/v1/admin/finance/reconcile", headers=fin)
    assert r.status_code == 200 and set(r.json()) >= {"checked", "refunds_recorded"}
    accounts = client.get("/v1/admin/payment-accounts", headers=fin).json()
    assert {a["operator"] for a in accounts} >= {"Sri Sai Hostels"}
    assert all(a["status"] is None for a in accounts)  # nothing linked yet (the simulated account is hidden)
    assert client.get("/v1/admin/payments", headers=fin).json()["items"] == []
    assert audits(db, "payments.reconcile") == 1


def test_templates_integrations_and_test_send(client, db, world):
    admin = world["admin"]["h"]
    rows = client.get("/v1/admin/templates", params={"event": "integration."}, headers=admin).json()
    assert {(r["channel"], r["language"]) for r in rows} == {
        (c, lang) for c in ("sms_dlt", "whatsapp", "email_ses", "push_expo") for lang in ("en", "te")} | {
        (c, "hi") for c in ("email_ses", "push_expo")}
    assert all(r["needs_registration"] for r in rows if r["channel"] in ("sms_dlt", "whatsapp"))

    services = {s["service"]: s for s in client.get("/v1/admin/integrations", headers=admin).json()}
    assert set(services) == {"sms", "whatsapp", "email", "push", "maps", "payments"}
    assert services["payments"]["adapter"] == "simulated" and services["payments"]["configured"] is False

    r = client.post("/v1/admin/integrations/test", headers=admin, json={"channel": "sms"})
    assert r.status_code == 200 and r.json() == {"queued": 1, "to": "••••0004"}
    assert outbox(db, "integration.test")[0][0] == "+919000200004"  # only ever the admin's own phone
    db.execute("UPDATE users SET email = NULL, email_verified_at = NULL WHERE phone = '+919000200004'")
    assert client.post("/v1/admin/integrations/test", headers=admin,
                       json={"channel": "email"}).json()["code"] == "test_send_unavailable"  # no email to send to


def test_feature_flags_pause_features(client, db, world, pg):
    admin = world["admin"]["h"]
    flags = {f["key"]: f for f in client.get("/v1/admin/flags", headers=admin).json()}
    assert flags["bookings.requests"]["enabled"] is True
    assert client.put("/v1/admin/flags/bookings.requests", headers=world["owner"]["h"],
                      json={"enabled": False, "reason": "Load test"}).status_code == 403
    r = client.put("/v1/admin/flags/bookings.requests", headers=admin,
                   json={"enabled": False, "reason": "Owner app outage"})
    assert r.status_code == 200 and r.json()["enabled"] is False
    tenant = make_user(db, PHONE, "Priya Reddy", [("tenant", None)])
    assert client.post("/v1/bookings", headers=tenant["h"], json=booking_body(pg)).json()["code"] == "feature_paused"
    client.put("/v1/admin/flags/bookings.requests", headers=admin, json={"enabled": True, "reason": "Fixed"})
    assert client.post("/v1/bookings", headers=tenant["h"], json=booking_body(pg)).status_code == 201
    assert client.put("/v1/admin/flags/no.such", headers=admin,
                      json={"enabled": True, "reason": "Typo test"}).status_code == 404
    assert audits(db, "flag.set") == 2


def test_audit_log_viewer_filters_and_logs_itself(client, db, world, pg):
    admin = world["admin"]["h"]
    client.put("/v1/admin/flags/reviews.writing", headers=admin, json={"enabled": False, "reason": "Spam wave"})
    page = client.get("/v1/admin/audit", params={"action": "flag.", "limit": 5}, headers=admin).json()
    assert [e["action"] for e in page["items"]] == ["flag.set"]
    entry = page["items"][0]
    assert entry["detail"]["reason"] == "Spam wave" and entry["actor"] == "Srini ••0004"
    assert audits(db, "audit.view") == 1
    for on in (True, False):
        client.put("/v1/admin/flags/payments.online", headers=admin, json={"enabled": on, "reason": "Paging test"})
    everything = client.get("/v1/admin/audit", params={"limit": 2}, headers=admin).json()
    assert len(everything["items"]) == 2 and everything["next_cursor"]
    nxt = client.get("/v1/admin/audit", params={"limit": 2, "cursor": everything["next_cursor"]}, headers=admin)
    assert nxt.status_code == 200 and nxt.json()["items"][0]["id"] < everything["items"][-1]["id"]


def test_user_lookup_is_exact_and_logged_and_block_ends_sessions(client, db, world, staff):
    tenant = make_user(db, PHONE, "Priya Reddy", [("tenant", None)])
    support = staff["support"]["h"]
    assert client.post("/v1/admin/users/find", json={"phone": "+9198765"}, headers=support).status_code == 422
    found = client.post("/v1/admin/users/find", json={"phone": PHONE}, headers=support).json()
    assert len(found) == 1 and found[0]["roles"] == ["tenant"] and found[0]["open_sessions"] == 1
    assert audits(db, "user.lookup") == 1

    url = f"/v1/admin/users/{tenant['id']}/active"
    assert client.put(url, headers=support, json={"active": False, "reason": "Abusive messages"}).status_code == 403
    r = client.put(url, headers=world["admin"]["h"], json={"active": False, "reason": "Abusive messages to owners"})
    assert r.status_code == 200 and r.json()["active"] is False and r.json()["open_sessions"] == 0
    assert client.get("/v1/me", headers=tenant["h"]).status_code == 401


def test_self_service_export_has_my_data_and_is_recorded(client, db, world, pg):
    tenant = make_user(db, PHONE, "Priya Reddy", [("tenant", None)])
    client.post("/v1/bookings", headers=tenant["h"], json=booking_body(pg))
    r = client.get("/v1/me/data-export", headers=tenant["h"])
    assert r.status_code == 200 and "attachment" in r.headers["content-disposition"]
    data = json.loads(r.content)
    assert data["profile"]["phone"] == PHONE and data["bookings"][0]["tenant_name"] == "Priya Reddy"
    assert "Sri Sai Hostels" not in r.text or data["roles"] == []  # nothing about other people
    mine = client.get("/v1/me/data-requests", headers=tenant["h"]).json()
    assert mine[0]["kind"] == "export" and mine[0]["status"] == "completed"
    assert audits(db, "data.export") == 1


def test_erasure_is_blocked_then_done_and_keeps_legal_records(client, db, world, pg, staff):
    tenant = make_user(db, PHONE, "Priya Reddy", [("tenant", None)])
    h = tenant["h"]
    s = review_stay(client, world, pg)
    review = client.post("/v1/reviews", headers=h, json=review_body(s)).json()
    client.post(f"/v1/admin/reviews/{review['id']}/decision", headers=world["admin"]["h"],
                json={"decision": "publish"})
    booking = client.post("/v1/bookings", headers=h, json=booking_body(pg, move_in_date=str(
        date.today() + timedelta(days=20)))).json()
    assert client.put(f"/v1/me/shortlist/{pg['id']}", headers=h).status_code == 200

    r = client.post("/v1/me/data-requests", headers=h, json={"kind": "erasure", "reason": "Moving abroad"})
    assert r.status_code == 201
    assert client.post("/v1/me/data-requests", headers=h, json={"kind": "erasure"}).json()["code"] \
        == "data_request_exists"
    queue = client.get("/v1/admin/data-requests", headers=staff["support"]["h"]).json()["items"]
    assert queue[0]["blockers"] == ["open_booking"]
    url = f"/v1/admin/data-requests/{r.json()['id']}/close"
    assert client.post(url, headers=staff["support"]["h"], json={"action": "erase"}).status_code == 403
    assert client.post(url, headers=world["admin"]["h"], json={"action": "erase"}).json()["code"] == "erasure_blocked"

    client.post(f"/v1/bookings/{booking['id']}/cancel", headers=h, json={"reason": "Changed plans"})
    done = client.post(url, headers=world["admin"]["h"], json={"action": "erase"})
    assert done.status_code == 200, done.text
    assert done.json()["status"] == "completed" and "Kept as the law requires" in done.json()["outcome"]

    user = db.execute("SELECT phone, name, email, active, erased_at FROM users WHERE id = %s",
                      (tenant["id"],)).fetchone()
    assert user[:4] == (None, None, None, False) and user[4] is not None
    assert client.get("/v1/me", headers=h).status_code == 401
    assert db.execute("SELECT tenant_name, occupation FROM bookings WHERE id = %s",
                      (booking["id"],)).fetchone() == ("Former tenant", None)
    rv = db.execute("SELECT status::text, body, author_display FROM reviews WHERE id = %s",
                    (review["id"],)).fetchone()
    assert rv[0] == "removed" and "author's request" in rv[1] and rv[2] == "Former resident"
    assert client.get(f"/v1/public/listings/{pg['slug']}/reviews").json()["items"] == []
    assert db.execute("SELECT count(*) FROM shortlists WHERE user_id = %s", (tenant["id"],)).fetchone()[0] == 0
    # The last message tells them the outcome; every other message to them no longer holds their phone.
    addresses = db.execute("SELECT to_address, dedupe_key FROM notifications_outbox WHERE recipient_user_id = %s",
                           (tenant["id"],)).fetchall()
    assert [a for a, k in addresses if a != "erased"] == [PHONE]
    assert [k for a, k in addresses if a == PHONE][0].endswith(":closed")
    # The PG's own resident register is untouched (police rules), and the audit row exists.
    assert db.execute("SELECT count(*) FROM residents WHERE phone = %s", (PHONE,)).fetchone()[0] == 1
    assert audits(db, "user.erase") == 1

    # Logging in again with the same phone makes a fresh, empty account.
    fresh = make_user(db, PHONE, None, [("tenant", None)])
    assert fresh["id"] != tenant["id"]

    # The cleanup job scrubs the last message once it has been sent.
    db.execute("UPDATE notifications_outbox SET status = 'sent' WHERE recipient_user_id = %s", (tenant["id"],))
    import psycopg

    from jobs import cleanup
    from tests.conftest import TEST_DSN
    with psycopg.connect(TEST_DSN) as c:
        assert cleanup.run(c)["erased_outbox"] >= 1
    assert db.execute("SELECT count(*) FROM notifications_outbox WHERE recipient_user_id = %s "
                      "AND to_address <> 'erased'", (tenant["id"],)).fetchone()[0] == 0


def test_rejecting_a_data_request_needs_a_reason(client, db, world):
    tenant = make_user(db, PHONE, "Priya Reddy", [("tenant", None)])
    req = client.post("/v1/me/data-requests", headers=tenant["h"], json={"kind": "erasure"}).json()
    url = f"/v1/admin/data-requests/{req['id']}/close"
    assert client.post(url, headers=world["admin"]["h"], json={"action": "reject"}).status_code == 422
    r = client.post(url, headers=world["admin"]["h"],
                    json={"action": "reject", "outcome": "We could not confirm this request came from you."})
    assert r.status_code == 200 and r.json()["status"] == "rejected"
    assert client.get("/v1/me/data-requests", headers=tenant["h"]).json()[0]["outcome"].startswith("We could not")
    assert outbox(db, "data_request.closed")[0][0] == PHONE


def test_support_cancels_unpaid_bookings_only_paid_ones_need_finance(client, db, world, pg, staff):
    tenant = make_user(db, PHONE, "Priya Reddy", [("tenant", None)])
    b = accepted_booking(client, world, {**pg, "tenant": tenant})
    co = client.post(f"/v1/bookings/{b['id']}/pay", headers=tenant["h"]).json()
    url = f"/v1/admin/bookings/{b['id']}/cancel"
    reason = {"reason": "The PG has closed for renovation"}
    # A payment in progress could still become money to refund: support cannot cancel.
    r = client.post(url, headers=staff["support"]["h"], json=reason)
    assert r.status_code == 403 and r.json()["code"] == "forbidden"
    complete(client, co["reference"])
    assert client.post(url, headers=staff["support"]["h"], json=reason).status_code == 403
    assert client.post(url, headers=staff["moderator"]["h"], json=reason).status_code == 403
    assert db.execute("SELECT status::text FROM bookings WHERE id = %s", (b["id"],)).fetchone()[0] == "confirmed"

    r = client.post(url, headers=staff["finance"]["h"], json=reason)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "cancelled"
    assert db.execute("SELECT status::text FROM payment_orders WHERE reference = %s",
                      (co["reference"],)).fetchone()[0] == "refunded"
    detail = db.execute("SELECT detail FROM audit_log WHERE action = 'booking.cancel'").fetchone()[0]
    assert detail["by"] == "finance" and detail["refund"] is True

    # An unpaid booking: support may cancel it, and so may an admin; finance's grant is for refunds.
    other = make_user(db, "+919000300077", "Divya", [("tenant", None)])
    b2 = client.post("/v1/bookings", headers=other["h"], json=booking_body(pg)).json()
    url2 = f"/v1/admin/bookings/{b2['id']}/cancel"
    assert client.post(url2, headers=staff["finance"]["h"], json=reason).status_code == 403
    assert client.post(url2, headers=staff["support"]["h"], json=reason).status_code == 200


def test_admin_export_only_against_an_open_request(client, db, world, staff):
    tenant = make_user(db, PHONE, "Priya Reddy", [("tenant", None)])
    support, admin = staff["support"]["h"], world["admin"]["h"]
    body = {"user_id": str(tenant["id"]), "kind": "export",
            "identity_check": "Called back the registered phone; they confirmed the email request."}
    assert client.post("/v1/admin/data-requests", headers=admin,
                       json=body | {"identity_check": "ok"}).status_code == 422  # say how, 5-300 chars
    assert client.post("/v1/admin/data-requests", headers=admin,
                       json=body | {"identity_check": "x" * 301}).status_code == 422
    assert client.post("/v1/admin/data-requests", headers=staff["finance"]["h"], json=body).status_code == 403
    r = client.post("/v1/admin/data-requests", headers=support, json=body)
    assert r.status_code == 201, r.text
    req = r.json()
    assert req["channel"] == "outside" and req["identity_check"].startswith("Called back")
    assert audits(db, "data_request.recorded") == 1

    url = f"/v1/admin/users/{tenant['id']}/export"
    assert client.get(url, headers=support, params={"request_id": req["id"]}).status_code == 403  # support
    assert client.get(url, headers=admin).status_code == 422  # no request id
    other = make_user(db, "+919000300077", "Divya", [("tenant", None)])
    assert client.get(f"/v1/admin/users/{other['id']}/export", headers=admin,
                      params={"request_id": req["id"]}).status_code == 404  # someone else's request
    d = client.get(url, headers=admin, params={"request_id": req["id"]})
    assert d.status_code == 200 and json.loads(d.content)["profile"]["phone"] == PHONE
    row = db.execute("SELECT detail FROM audit_log WHERE action = 'data.export'").fetchone()[0]
    assert row == {"by": "admin", "request_id": req["id"]}
    # Answering it closed the export request; a second download needs a new request.
    closed = client.get(url, headers=admin, params={"request_id": req["id"]})
    assert closed.status_code == 409 and closed.json()["code"] == "data_request_closed"
    assert client.get("/v1/me/data-requests", headers=tenant["h"]).json()[0]["status"] == "completed"
    with pytest.raises(psycopg.errors.CheckViolation):  # an outside request always says how
        db.execute("INSERT INTO data_requests (user_id, kind, channel) VALUES (%s, 'export', 'outside')",
                   (tenant["id"],))


def test_self_service_export_is_limited_to_five_a_day(client, db, world):
    tenant = make_user(db, PHONE, "Priya Reddy", [("tenant", None)])
    for _ in range(5):
        assert client.get("/v1/me/data-export", headers=tenant["h"]).status_code == 200
    r = client.get("/v1/me/data-export", headers=tenant["h"])
    assert r.status_code == 429 and r.json()["code"] == "rate_limited" and int(r.headers["retry-after"]) > 0
    assert audits(db, "data.export") == 5
