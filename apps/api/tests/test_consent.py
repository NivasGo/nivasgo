"""Move-in consent without SMS (Srini, 17 Dec 2026; migration 084): a move-in never waits for consent. It is recorded
by code (only while SMS is on), on paper with a photo of the signed form, or later on the resident's invite link."""
from datetime import date, timedelta

import psycopg
import pytest
from psycopg.rows import dict_row

from app.config import settings
from tests.conftest import completed_upload, resident
from tests.test_invites import account, invite_resident, token_of

PHONE = "+919000400001"


def audits(db, action):
    return [r[0] for r in db.execute("SELECT detail FROM audit_log WHERE action = %s ORDER BY id", (action,))]


def move_in(client, h, bed, *, phone=PHONE, upload=None, given=None):
    """A walk-in move-in with no consent code (SMS off): pending, or on paper with the form's upload."""
    return client.post("/v1/stays/move-in", headers=h, json={
        "bed_id": bed, "resident": resident(phone=phone, consent_given=upload is not None if given is None else given),
        "consent_challenge_id": None, "consent_upload_id": upload, "language": "en",
        "move_in_date": str(date.today() - timedelta(days=3))})


def consent_row(db, stay_id):
    return db.execute("""SELECT res.consent_method, res.consent_version, res.consent_at IS NOT NULL,
                                res.consent_upload_id::text
                         FROM stays s JOIN residents res ON res.id = s.resident_id WHERE s.id = %s""",
                      (stay_id,)).fetchone()


def form(db, world, pid, purpose="consent_form"):
    return completed_upload(db, world["owner"]["id"], pid, purpose=purpose, content_type="image/webp")


def test_move_in_with_sms_off_and_no_code_leaves_consent_pending(client, db, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    assert not settings.mobile_login_enabled  # the default until DLT approval
    sent = client.post("/v1/move-in/consent", headers=h, json={"property_id": pid, "phone": PHONE})
    assert sent.status_code == 403 and sent.json()["code"] == "mobile_login_off"

    r = move_in(client, h, girls_pg["r101"]["beds"][0]["id"])
    assert r.status_code == 201, r.text
    assert consent_row(db, r.json()["id"]) == ("pending", None, False, None)
    assert db.execute("SELECT language FROM residents").fetchone()[0] == "en"
    assert audits(db, "stay.move_in")[-1]["consent"] == "pending"
    assert audits(db, "consent.record") == []
    # The owner sees it on the list and the detail.
    rows = client.get(f"/v1/properties/{pid}/residents", headers=h).json()["items"]
    assert [x["consent_method"] for x in rows] == ["pending"]
    d = client.get(f"/v1/stays/{r.json()['id']}/resident", headers=h).json()
    assert (d["consent_at"], d["consent_version"], d["consent_upload_id"]) == (None, None, None)
    # Saying consent was given without a code or a form is refused.
    other = move_in(client, h, girls_pg["r101"]["beds"][1]["id"], phone="+919000400002", given=True)
    assert other.status_code == 422 and other.json()["code"] == "consent_required"


def test_a_returning_resident_keeps_the_consent_they_gave(client, db, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    first = move_in(client, h, girls_pg["r101"]["beds"][0]["id"], upload=form(db, world, pid))
    assert first.status_code == 201, first.text
    out = client.post(f"/v1/stays/{first.json()['id']}/move-out", headers=h, json={})
    assert out.status_code == 200, out.text
    again = move_in(client, h, girls_pg["r102"]["beds"][0]["id"])
    assert again.status_code == 201, again.text
    assert consent_row(db, again.json()["id"])[:3] == ("paper", settings.privacy_notice_version, True)


def test_paper_consent_needs_the_signed_form_and_stores_it(client, db, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    bed = girls_pg["r101"]["beds"][0]["id"]
    # A form upload without the tick, the tick without a form, a code and a form together: refused.
    upload = form(db, world, pid)
    assert move_in(client, h, bed, upload=upload, given=False).json()["code"] == "consent_required"
    both = client.post("/v1/stays/move-in", headers=h, json={
        "bed_id": bed, "resident": resident(phone=PHONE), "consent_upload_id": upload})  # conftest adds a code
    assert both.status_code == 422 and both.json()["code"] == "validation_failed"
    # An upload made for something else: refused.
    wrong = form(db, world, pid, purpose="deduction_photo")
    assert move_in(client, h, bed, upload=wrong).json()["code"] == "upload_purpose_mismatch"

    r = move_in(client, h, bed, upload=upload)
    assert r.status_code == 201, r.text
    stay_id = r.json()["id"]
    assert consent_row(db, stay_id) == ("paper", settings.privacy_notice_version, True, upload)
    resident_id = r.json()["resident_id"]
    assert db.execute("SELECT resident_id::text FROM uploads WHERE id = %s", (upload,)).fetchone()[0] == resident_id
    rec = audits(db, "consent.record")
    assert rec == [{"method": "paper", "notice_version": settings.privacy_notice_version, "stay_id": stay_id,
                    "upload_id": upload, "language": "en"}]
    # One form, one resident.
    again = move_in(client, h, girls_pg["r101"]["beds"][1]["id"], phone="+919000400002", upload=upload)
    assert again.status_code == 409

    # The owner reads it through the private-file endpoint (audited); another operator gets 404.
    d = client.get(f"/v1/stays/{stay_id}/resident", headers=h).json()
    assert d["consent_upload_id"] == upload and d["resident"]["consent_method"] == "paper"
    db.execute("UPDATE uploads SET scan_status = 'clean', scanned_at = now() WHERE id = %s", (upload,))
    assert client.get(f"/v1/files/{upload}", headers=world["other_owner"]["h"]).status_code == 404
    assert client.get(f"/v1/files/{upload}", headers=world["staff"]["h"]).status_code == 404  # never personal data
    seen = client.get(f"/v1/files/{upload}", headers=h)
    assert seen.status_code == 200, seen.text
    read = audits(db, "file.read")
    assert len(read) == 1 and read[0]["purpose"] == "consent_form" and read[0]["resident_id"] == resident_id


def test_paper_consent_later_on_a_pending_resident(client, db, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    stay = move_in(client, h, girls_pg["r101"]["beds"][0]["id"]).json()
    url = f"/v1/stays/{stay['id']}/consent/paper"
    upload = form(db, world, pid)
    assert client.post(url, headers=world["other_owner"]["h"], json={"upload_id": upload}).status_code == 404
    assert client.post(url, headers=world["staff"]["h"], json={"upload_id": upload}).status_code == 403
    wrong = form(db, world, pid, purpose="receipt_photo")
    assert client.post(url, headers=h, json={"upload_id": wrong}).json()["code"] == "upload_purpose_mismatch"

    ok = client.post(url, headers=world["warden"]["h"], json={"upload_id": upload})
    assert ok.status_code == 200, ok.text
    assert ok.json()["consent_method"] == "paper" and ok.json()["consent_version"] == settings.privacy_notice_version
    assert consent_row(db, stay["id"]) == ("paper", settings.privacy_notice_version, True, upload)
    assert audits(db, "consent.record")[-1]["method"] == "paper"
    again = client.post(url, headers=h, json={"upload_id": form(db, world, pid)})
    assert again.status_code == 409 and again.json()["code"] == "consent_already_given"


def test_the_database_refuses_consent_without_its_proof(client, db, world, girls_pg):
    stay = move_in(client, world["owner"]["h"], girls_pg["r101"]["beds"][0]["id"]).json()
    rid = stay["resident_id"]
    bad = [
        ("UPDATE residents SET consent_method = 'paper', consent_version = 'v', consent_at = now() WHERE id = %s",
         "paper_consent_has_document"),
        ("UPDATE residents SET consent_method = 'invite_link', consent_version = 'v' WHERE id = %s",
         "consent_given_has_version_and_time"),
        ("UPDATE residents SET consent_method = 'otp', consent_at = now() WHERE id = %s",
         "consent_given_has_version_and_time"),
        ("UPDATE residents SET consent_at = now() WHERE id = %s", "consent_given_has_version_and_time"),
        ("UPDATE residents SET consent_version = 'v' WHERE id = %s", "consent_given_has_version_and_time"),
        ("UPDATE residents SET consent_method = 'nod', consent_version = 'v', consent_at = now() WHERE id = %s",
         "residents_consent_method_check"),
    ]
    for sql, constraint in bad:
        with pytest.raises(psycopg.errors.CheckViolation) as e:
            db.execute(sql, (rid,))
        assert e.value.diag.constraint_name == constraint
    db.execute("""UPDATE residents SET consent_method = 'invite_link', consent_version = 'v', consent_at = now()
                  WHERE id = %s""", (rid,))


def test_invite_link_asks_for_consent_and_records_it(client, db, world, girls_pg):
    h = world["owner"]["h"]
    stay = move_in(client, h, girls_pg["r101"]["beds"][0]["id"]).json()
    token = token_of(invite_resident(client, h, stay["id"])["url"])
    preview = client.get(f"/v1/invite-links/{token}").json()
    assert preview["consent_needed"] is True and preview["notice_version"] == settings.privacy_notice_version

    me = account(db, "+919000400003", 3)
    no = client.post(f"/v1/invite-links/{token}/accept", headers=me["h"])
    assert no.status_code == 422 and no.json()["code"] == "invite_consent_required"
    no = client.post(f"/v1/invite-links/{token}/accept", headers=me["h"], json={"agree_to_privacy_notice": False})
    assert no.status_code == 422
    assert consent_row(db, stay["id"])[0] == "pending"  # nothing linked or recorded

    ok = client.post(f"/v1/invite-links/{token}/accept", headers=me["h"], json={"agree_to_privacy_notice": True})
    assert ok.status_code == 200, ok.text
    assert consent_row(db, stay["id"]) == ("invite_link", settings.privacy_notice_version, True, None)
    rec = db.execute("SELECT actor_id::text, entity_id, detail FROM audit_log WHERE action = 'consent.record'"
                     ).fetchone()
    assert rec == (str(me["id"]), stay["resident_id"],
                   {"method": "invite_link", "notice_version": settings.privacy_notice_version, "language": "en"})
    assert audits(db, "invite.accept")[-1]["consent"] == "invite_link"


def test_consented_residents_link_without_the_notice_step(client, db, world, girls_pg):
    h = world["owner"]["h"]
    stay = move_in(client, h, girls_pg["r101"]["beds"][0]["id"], upload=form(db, world, girls_pg["property"]["id"]))
    token = token_of(invite_resident(client, h, stay.json()["id"])["url"])
    assert client.get(f"/v1/invite-links/{token}").json()["consent_needed"] is False
    me = account(db, "+919000400003", 3)
    assert client.post(f"/v1/invite-links/{token}/accept", headers=me["h"]).status_code == 200
    assert consent_row(db, stay.json()["id"])[0] == "paper"  # unchanged
    assert len(audits(db, "consent.record")) == 1


def test_a_booking_resident_on_the_app_can_still_be_asked_on_an_invite(client, db, world, girls_pg):
    """Moved in from a booking, the tenant's account already holds the record, but consent is pending: the owner can
    still send the invite, and the same account accepts it to give consent."""
    h = world["owner"]["h"]
    me = account(db, "+919000400003", 3)
    stay = move_in(client, h, girls_pg["r101"]["beds"][0]["id"]).json()
    db.execute("UPDATE residents SET user_id = %s WHERE id = %s", (me["id"], stay["resident_id"]))
    token = token_of(invite_resident(client, h, stay["id"])["url"])
    ok = client.post(f"/v1/invite-links/{token}/accept", headers=me["h"], json={"agree_to_privacy_notice": True})
    assert ok.status_code == 200, ok.text
    assert consent_row(db, stay["id"])[0] == "invite_link"
    # Consented and on the app: no more invites.
    assert client.post(f"/v1/stays/{stay['id']}/resident-invite", headers=h).json()["code"] == "resident_on_app"


def test_retention_deletes_the_signed_form_with_the_register_data(client, db, world, girls_pg, monkeypatch):
    """The form carries the name and signature: anonymising the resident deletes it too (audited)."""
    from app import retention

    upload = form(db, world, girls_pg["property"]["id"])
    stay = move_in(client, world["owner"]["h"], girls_pg["r101"]["beds"][0]["id"], upload=upload).json()
    db.execute("UPDATE stays SET move_out_date = %s, closed_at = now() WHERE id = %s",
               (date.today() - timedelta(days=2), stay["id"]))
    deleted = []
    monkeypatch.setattr(retention, "_delete_object", deleted.append)
    monkeypatch.setattr(settings, "resident_register_retention_days", 1)
    with psycopg.connect(settings.database_url, row_factory=dict_row) as conn:
        assert retention.anonymize_expired_residents(conn) == 1
        conn.commit()
    assert len(deleted) == 1
    assert db.execute("SELECT status FROM uploads WHERE id = %s", (upload,)).fetchone()[0] == "deleted"
    assert audits(db, "file.deleted")[-1] == {"purpose": "consent_form", "reason": "retention",
                                              "resident_id": stay["resident_id"]}


def test_consent_can_be_asked_in_hindi_and_the_resident_keeps_hindi(client, db, world, girls_pg, mobile_login_on):
    """Hindi is a third language for the privacy notice (draft, needs native + legal review). The consent version
    and timestamp are recorded exactly as for English and Telugu; only the language set grew."""
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    bed = girls_pg["r101"]["beds"][0]["id"]
    c = client.post("/v1/move-in/consent", headers=h, json={"property_id": pid, "phone": PHONE, "language": "hi"})
    assert c.status_code == 201, c.text
    cid = c.json()["challenge_id"]
    assert db.execute("SELECT language, notice_version FROM consent_challenges WHERE id = %s", (cid,)
                      ).fetchone() == ("hi", settings.privacy_notice_version)
    # The notice goes out in Hindi, on SMS and WhatsApp, with the privacy words of the wording table.
    sent = db.execute("""SELECT o.language, t.body, o.variables FROM notifications_outbox o
                         JOIN notification_templates t ON t.id = o.template_id
                         WHERE o.event_key = 'resident.consent_code' ORDER BY o.id""").fetchall()
    assert sent and all(lang == "hi" and "गोपनीयता सूचना" in body and "{code}" in body for lang, body, _ in sent)
    code = sent[0][2]["code"]
    assert client.post(f"/v1/move-in/consent/{cid}/verify", headers=h, json={"code": code}).json()["verified"] is True
    stay = client.post("/v1/stays/move-in", headers=h, json={
        "bed_id": bed, "resident": resident(phone=PHONE), "consent_challenge_id": cid, "language": "hi"})
    assert stay.status_code == 201, stay.text
    row = db.execute("""SELECT consent_method, consent_version, consent_at IS NOT NULL, language, consent_language
                        FROM residents""").fetchone()
    assert row == ("otp", settings.privacy_notice_version, True, "hi", "hi")
    assert audits(db, "consent.record")[-1]["language"] == "hi"
    # Another operator still cannot use or verify it.
    assert client.post(f"/v1/move-in/consent/{cid}/verify", headers=world["other_owner"]["h"],
                       json={"code": code}).status_code == 404


def test_each_consent_stores_the_language_of_the_notice(client, db, world, girls_pg):
    """Language (en/te/hi) next to version and timestamp, whichever way consent was given; shown on the resident
    panel and in the audit row. Pending consent has none (the database refuses one)."""
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    lang = lambda stay_id: db.execute(  # noqa: E731
        "SELECT res.consent_language FROM stays s JOIN residents res ON res.id = s.resident_id WHERE s.id = %s",
        (stay_id,)).fetchone()[0]
    # Paper later, in Telugu.
    stay = move_in(client, h, girls_pg["r101"]["beds"][0]["id"]).json()
    assert lang(stay["id"]) is None
    with pytest.raises(psycopg.errors.CheckViolation):
        with db.transaction():
            db.execute("UPDATE residents SET consent_language = 'en' WHERE id = %s", (stay["resident_id"],))
    ok = client.post(f"/v1/stays/{stay['id']}/consent/paper", headers=h,
                     json={"upload_id": form(db, world, pid), "language": "te"})
    assert ok.status_code == 200, ok.text
    assert ok.json()["consent_language"] == "te" and lang(stay["id"]) == "te"
    assert audits(db, "consent.record")[-1]["language"] == "te"
    detail = client.get(f"/v1/stays/{stay['id']}/resident", headers=h).json()
    assert (detail["consent_version"], detail["consent_language"]) == (settings.privacy_notice_version, "te")
    # On the invite link, in Hindi.
    other = move_in(client, h, girls_pg["r101"]["beds"][1]["id"], phone="+919000400004").json()
    token = token_of(invite_resident(client, h, other["id"])["url"])
    me = account(db, "+919000400005", 5)
    r = client.post(f"/v1/invite-links/{token}/accept", headers=me["h"],
                    json={"agree_to_privacy_notice": True, "language": "hi"})
    assert r.status_code == 200, r.text
    assert lang(other["id"]) == "hi" and audits(db, "consent.record")[-1]["language"] == "hi"
