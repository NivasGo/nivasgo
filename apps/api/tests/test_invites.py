"""Invite links and resident ownership (docs/adr/0036 §7, §8)."""
import json
import logging
import secrets
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta

import pytest

from app.logging_setup import redact
from tests.conftest import make_user, resident, unlimited_plan
from tests.test_plan_limits import set_plan

PASSWORD = "monsoon kite garden 42"
RES_PHONE = "+919000400001"


def account(db, phone, n, *, email=True, password=True, phone_verified=False):
    """A tenant account made the ADR 0036 way: email + password, the mobile only a typed contact."""
    return make_user(db, phone, f"Person {n}", [("tenant", None)],
                     email=f"person{n}@example.com" if email else False,
                     password=PASSWORD if password else None, phone_verified=phone_verified)


@pytest.fixture()
def stay(client, world, girls_pg):
    r = client.post("/v1/stays/move-in", headers=world["owner"]["h"], json={
        "bed_id": girls_pg["r101"]["beds"][0]["id"], "resident": resident(phone=RES_PHONE),
        "move_in_date": str(date.today() - timedelta(days=40))})
    assert r.status_code == 201, r.text
    return r.json()


def token_of(url: str) -> str:
    return url.rsplit("/i/", 1)[1]


def invite_resident(client, h, stay_id):
    r = client.post(f"/v1/stays/{stay_id}/resident-invite", headers=h)
    assert r.status_code == 201, r.text
    return r.json()


def my_stay_seen(client, h) -> bool:
    return client.get("/v1/me/complaints", headers=h).json()["can_raise"]


# --- §8: whose resident record is it --------------------------------------------------------------------------------

def test_typed_unverified_mobile_sees_nothing_invite_linked_and_verified_legacy_do(client, db, world, stay):
    typed = account(db, RES_PHONE, 1)  # typed the resident's mobile at sign-up; never proved it
    assert not my_stay_seen(client, typed["h"])
    assert client.get("/v1/me/upi-payees", headers=typed["h"]).json()["items"] == []
    assert client.get("/v1/me/reviewable-stays", headers=typed["h"]).json() == []
    assert client.post("/v1/me/complaints", headers=typed["h"], json={
        "category": "water", "description": "No water since morning."}).status_code in (404, 409)

    legacy = make_user(db, "+919000400002", "Legacy", [("tenant", None)])  # verified mobile (before ADR 0036)
    db.execute("UPDATE residents SET phone = %s WHERE id = %s", (legacy["phone"], stay["resident_id"]))
    assert my_stay_seen(client, legacy["h"])
    assert client.get("/v1/me/reviewable-stays", headers=legacy["h"]).json() != []

    linked = account(db, "+919000400003", 3)
    url = invite_resident(client, world["owner"]["h"], stay["id"])["url"]
    assert client.post(f"/v1/invite-links/{token_of(url)}/accept", headers=linked["h"]).status_code == 200
    assert my_stay_seen(client, linked["h"])
    c = client.post("/v1/me/complaints", headers=linked["h"], json={
        "category": "water", "description": "No water in the bathroom since morning."})
    assert c.status_code == 201, c.text
    assert client.get(f"/v1/me/complaints/{c.json()['id']}", headers=linked["h"]).status_code == 200
    # The typed-mobile account still sees nothing, not even the complaint by id.
    assert not my_stay_seen(client, typed["h"])
    assert client.get(f"/v1/me/complaints/{c.json()['id']}", headers=typed["h"]).status_code == 404


# --- §7: resident invites -------------------------------------------------------------------------------------------

def test_resident_invite_link_preview_accept_single_use_and_audit(client, db, world, stay, caplog):
    caplog.set_level(logging.DEBUG)
    h = world["owner"]["h"]
    made = invite_resident(client, h, stay["id"])
    token = token_of(made["url"])
    assert made["url"].startswith("http") and "/i/" in made["url"] and len(token) >= 43
    stored = db.execute("SELECT token_hash, expires_at - created_at FROM invites").fetchone()
    assert stored[0] != token and len(stored[0]) == 64 and stored[1] == timedelta(days=7)
    state = client.get(f"/v1/stays/{stay['id']}/resident-invite", headers=h).json()
    assert state["on_app"] is False and state["invite"]["status"] == "invited"
    assert token not in json.dumps(state)

    preview = client.get(f"/v1/invite-links/{token}").json()
    assert preview["status"] == "active" and preview["kind"] == "resident"
    assert preview["property_name"] == "Sri Sai Ladies Hostel" and preview["role"] is None
    assert set(preview) == {"status", "kind", "role", "property_name", "expires_at", "consent_needed",
                            "notice_version"}
    assert preview["consent_needed"] is False  # consented at move-in (test_consent.py: pending asks on the link)
    assert "Priya" not in json.dumps(preview) and RES_PHONE not in json.dumps(preview)

    who = account(db, "+919000400011", 11)
    ok = client.post(f"/v1/invite-links/{token}/accept", headers=who["h"])
    assert ok.status_code == 200 and ok.json() == {"kind": "resident", "role": None,
                                                   "property_name": "Sri Sai Ladies Hostel"}
    assert db.execute("SELECT user_id FROM residents WHERE id = %s", (stay["resident_id"],)).fetchone()[0] == who["id"]
    # Single use: the same link again, by anyone, is the unknown-link answer.
    again = client.post(f"/v1/invite-links/{token}/accept", headers=account(db, "+919000400012", 12)["h"])
    assert again.status_code == 404 and again.json()["code"] == "invite_not_found"
    assert client.get(f"/v1/invite-links/{token}").json() == {"status": "unavailable", "kind": None, "role": None,
                                                             "property_name": None, "expires_at": None,
                                                             "consent_needed": False, "notice_version": None}
    assert client.get(f"/v1/stays/{stay['id']}/resident-invite", headers=h).json() == {"on_app": True, "linked": True,
                                                                                      "invite": None}
    # Joined: no new invite for this resident.
    assert client.post(f"/v1/stays/{stay['id']}/resident-invite", headers=h).json()["code"] == "resident_on_app"

    audit = db.execute("SELECT action, detail::text FROM audit_log WHERE entity = 'invite' ORDER BY id").fetchall()
    assert [a[0] for a in audit] == ["invite.create", "invite.accept"]
    for _, detail in audit:
        assert token not in detail and stored[0] not in detail and RES_PHONE not in detail and "Priya" not in detail
    assert token not in caplog.text and stored[0] not in caplog.text


def test_warden_invites_staff_cannot_and_other_operator_gets_404(client, db, world, stay):
    assert client.post(f"/v1/stays/{stay['id']}/resident-invite", headers=world["warden"]["h"]).status_code == 201
    assert client.post(f"/v1/stays/{stay['id']}/resident-invite", headers=world["staff"]["h"]).status_code == 403
    assert client.get(f"/v1/stays/{stay['id']}/resident-invite", headers=world["staff"]["h"]).status_code == 403
    for method, path in (("post", ""), ("get", ""), ("post", "/revoke")):
        r = getattr(client, method)(f"/v1/stays/{stay['id']}/resident-invite{path}", headers=world["other_owner"]["h"])
        assert r.status_code == 404 and r.json()["code"] == "stay_not_found"


def test_new_invite_revokes_the_old_one_and_revoke_stops_it(client, db, world, stay):
    h = world["owner"]["h"]
    first = token_of(invite_resident(client, h, stay["id"])["url"])
    second = token_of(invite_resident(client, h, stay["id"])["url"])
    assert client.get(f"/v1/invite-links/{first}").json()["status"] == "unavailable"
    assert client.get(f"/v1/invite-links/{second}").json()["status"] == "active"
    assert db.execute("SELECT count(*) FROM invites WHERE used_at IS NULL AND revoked_at IS NULL").fetchone()[0] == 1
    r = client.post(f"/v1/stays/{stay['id']}/resident-invite/revoke", headers=h)
    assert r.status_code == 200 and r.json()["invite"] is None
    assert client.get(f"/v1/invite-links/{second}").json()["status"] == "unavailable"
    who = account(db, "+919000400013", 13)
    assert client.post(f"/v1/invite-links/{second}/accept", headers=who["h"]).json()["code"] == "invite_not_found"
    assert client.post(f"/v1/stays/{stay['id']}/resident-invite/revoke", headers=h).status_code == 404
    assert [a[0] for a in db.execute("SELECT action FROM audit_log WHERE entity = 'invite' ORDER BY id")] == [
        "invite.create", "invite.create", "invite.revoke"]
    # The database keeps one live invite per resident even if the code forgot to revoke.
    invite_resident(client, h, stay["id"])
    with pytest.raises(Exception, match="invites_one_live_resident"):
        db.execute("""INSERT INTO invites (operator_id, kind, resident_id, token_hash, created_by, expires_at)
                      SELECT operator_id, 'resident', resident_id, repeat('b', 64), created_by, now() + interval '1 day'
                      FROM invites WHERE revoked_at IS NULL""")


def test_expired_link_looks_unknown_and_cannot_be_accepted(client, db, world, stay):
    h = world["owner"]["h"]
    token = token_of(invite_resident(client, h, stay["id"])["url"])
    db.execute("""UPDATE invites SET created_at = now() - interval '8 days',
                                     expires_at = now() - interval '1 day'""")
    assert client.get(f"/v1/invite-links/{token}").json()["status"] == "unavailable"
    assert client.get(f"/v1/invite-links/{'x' * 43}").json()["status"] == "unavailable"
    assert client.get(f"/v1/stays/{stay['id']}/resident-invite", headers=h).json()["invite"]["status"] == "expired"
    r = client.post(f"/v1/invite-links/{token}/accept", headers=account(db, "+919000400014", 14)["h"])
    assert r.status_code == 404 and r.json()["code"] == "invite_not_found"


def test_accept_needs_email_and_password_and_refuses_a_taken_resident(client, db, world, stay):
    h = world["owner"]["h"]
    token = token_of(invite_resident(client, h, stay["id"])["url"])
    no_pw = account(db, "+919000400015", 15, password=False)
    r = client.post(f"/v1/invite-links/{token}/accept", headers=no_pw["h"])
    assert r.status_code == 403 and r.json()["code"] == "invite_needs_email_account"
    # Someone else's account already holds the record (linked earlier): a fresh invite can't move it.
    holder = account(db, "+919000400016", 16)
    db.execute("UPDATE residents SET user_id = %s WHERE id = %s", (holder["id"], stay["resident_id"]))
    r = client.post(f"/v1/invite-links/{token}/accept", headers=account(db, "+919000400017", 17)["h"])
    assert r.status_code == 409 and r.json()["code"] == "invite_resident_taken"


def test_two_accepts_at_once_only_one_wins(client, db, world, stay):
    token = token_of(invite_resident(client, world["owner"]["h"], stay["id"])["url"])
    people = [account(db, f"+91900040002{i}", 20 + i) for i in range(2)]
    with ThreadPoolExecutor(2) as pool:
        codes = sorted(pool.map(lambda p: client.post(f"/v1/invite-links/{token}/accept",
                                                      headers=p["h"]).status_code, people))
    assert codes == [200, 404]
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'invite.accept'").fetchone()[0] == 1


def test_preview_is_rate_limited(client, db):
    for _ in range(30):
        assert client.get(f"/v1/invite-links/{'y' * 43}").status_code == 200
    assert client.get(f"/v1/invite-links/{'y' * 43}").status_code == 429


def test_invite_tokens_are_scrubbed_from_logs():
    token = secrets.token_urlsafe(32)
    for path in (f"/v1/invite-links/{token}", f"/v1/invite-links/{token}/accept", f"/i/{token}"):
        assert token not in redact(f"GET {path} 200")


# --- §7: team invites -----------------------------------------------------------------------------------------------

def test_team_invite_accept_gives_the_role_and_links_the_staff_member(client, db, world, girls_pg):
    unlimited_plan(db, world["operator_id"])
    h = world["owner"]["h"]
    member = client.post("/v1/staff", headers=h, json={
        "property_id": girls_pg["property"]["id"], "name": "Ravi", "job": "cook", "salary_paise": 600000,
        "joined_on": str(date.today() - timedelta(days=3))}).json()
    r = client.post("/v1/team-invites", headers=h, json={"name": "  Ravi  Kumar ", "phone": "+919000400031",
                                                         "role": "staff", "staff_member_id": member["id"]})
    assert r.status_code == 201, r.text
    made = r.json()
    assert made["invite"]["name"] == "Ravi Kumar" and made["invite"]["status"] == "invited"
    assert made["invite"]["phone_last4"] == "0031" and "phone" not in made["invite"]
    listed = client.get("/v1/team-invites", headers=h).json()
    assert [i["id"] for i in listed] == [made["invite"]["id"]] and "url" not in listed[0]
    token = token_of(made["url"])
    preview = client.get(f"/v1/invite-links/{token}").json()
    assert preview == {"status": "active", "kind": "team", "role": "staff", "property_name": "Sri Sai Ladies Hostel",
                       "expires_at": preview["expires_at"], "consent_needed": False, "notice_version": None}

    ravi = account(db, "+919000400031", 31)
    ok = client.post(f"/v1/invite-links/{token}/accept", headers=ravi["h"])
    assert ok.status_code == 200 and ok.json()["role"] == "staff"
    grant = db.execute("""SELECT role::text, operator_id, granted_by FROM role_grants
                          WHERE user_id = %s AND role <> 'tenant'""", (ravi["id"],)).fetchone()
    assert grant == ("staff", world["operator_id"], world["owner"]["id"])
    assert db.execute("SELECT user_id FROM staff_members WHERE id = %s", (member["id"],)).fetchone()[0] == ravi["id"]
    assert client.get("/v1/team-invites", headers=h).json() == []
    # Same permissions as any staff: the bed map, never resident personal data.
    assert client.get(f"/v1/properties/{girls_pg['property']['id']}/residents", headers=ravi["h"]).status_code == 403
    detail = db.execute("SELECT detail FROM audit_log WHERE action = 'invite.accept'").fetchone()[0]
    assert detail["role"] == "staff" and "Ravi" not in json.dumps(detail) and "0031" not in json.dumps(detail)


def test_team_invite_revoke_replace_other_operator_and_who_may(client, db, world):
    unlimited_plan(db, world["operator_id"])
    h = world["owner"]["h"]
    body = {"name": "Lakshmi", "phone": "+919000400032", "role": "warden"}
    first = client.post("/v1/team-invites", headers=h, json=body).json()
    second = client.post("/v1/team-invites", headers=h, json=body).json()  # same mobile: replaces the first
    assert client.get(f"/v1/invite-links/{token_of(first['url'])}").json()["status"] == "unavailable"
    assert [i["id"] for i in client.get("/v1/team-invites", headers=h).json()] == [second["invite"]["id"]]
    # Wardens and staff can't invite team; the other owner can't see or revoke this one.
    assert client.post("/v1/team-invites", headers=world["warden"]["h"], json=body).status_code == 403
    assert client.get("/v1/team-invites", headers=world["other_owner"]["h"]).json() == []
    r = client.post(f"/v1/team-invites/{second['invite']['id']}/revoke", headers=world["other_owner"]["h"])
    assert r.status_code == 404
    r = client.post(f"/v1/team-invites/{second['invite']['id']}/revoke", headers=h)
    assert r.status_code == 200 and r.json()["status"] == "revoked"
    assert client.get(f"/v1/invite-links/{token_of(second['url'])}").json()["status"] == "unavailable"
    # Someone already on the team can't take a second role from a link.
    third = client.post("/v1/team-invites", headers=h, json=body).json()
    teammate = account(db, "+919000400034", 34)
    db.execute("INSERT INTO role_grants (user_id, role, operator_id) VALUES (%s, 'staff', %s)",
               (teammate["id"], world["operator_id"]))
    r = client.post(f"/v1/invite-links/{token_of(third['url'])}/accept", headers=teammate["h"])
    assert r.status_code == 409 and r.json()["code"] == "invite_already_on_team"
    assert client.get(f"/v1/invite-links/{token_of(third['url'])}").json()["status"] == "active"  # still usable


def test_team_invites_count_against_the_plan(client, db, world):
    set_plan(db, world["operator_id"], "basic")  # 2 warden/staff logins: the world has a warden and a staff
    h = world["owner"]["h"]
    r = client.post("/v1/team-invites", headers=h, json={"name": "Ravi", "phone": "+919000400033", "role": "staff"})
    assert r.status_code == 409 and r.json()["code"] == "plan_limit_team"
    assert db.execute("SELECT count(*) FROM invites").fetchone()[0] == 0
    # One leaves: one invite fits; a second waiting invite would go over, so it is refused too.
    db.execute("UPDATE role_grants SET revoked_at = now() WHERE user_id = %s", (world["staff"]["id"],))
    assert client.post("/v1/team-invites", headers=h,
                       json={"name": "Ravi", "phone": "+919000400033", "role": "staff"}).status_code == 201
    r = client.post("/v1/team-invites", headers=h, json={"name": "Anil", "phone": "+919000400035", "role": "staff"})
    assert r.status_code == 409 and r.json()["code"] == "plan_limit_team"


# --- review fixes: a wrong accept can be undone; team members can't take a resident link ------------------------

def test_a_team_member_of_the_operator_cannot_accept_a_resident_invite(client, db, world, stay):
    token = token_of(invite_resident(client, world["owner"]["h"], stay["id"])["url"])
    teammate = account(db, "+919000400041", 41)
    db.execute("INSERT INTO role_grants (user_id, role, operator_id) VALUES (%s, 'warden', %s)",
               (teammate["id"], world["operator_id"]))
    r = client.post(f"/v1/invite-links/{token}/accept", headers=teammate["h"])
    assert r.status_code == 409 and r.json()["code"] == "invite_works_here"
    assert client.get(f"/v1/invite-links/{token}").json()["status"] == "active"  # still there for the resident
    assert db.execute("SELECT user_id FROM residents WHERE id = %s", (stay["resident_id"],)).fetchone()[0] is None


def test_unlink_undoes_a_wrong_accept_and_allows_a_new_invite(client, db, world, stay):
    h, path = world["owner"]["h"], f"/v1/stays/{stay['id']}/resident-invite"
    r = client.post(f"{path}/unlink", headers=h)
    assert r.status_code == 409 and r.json()["code"] == "resident_not_linked"
    wrong = account(db, "+919000400042", 42)
    token = token_of(invite_resident(client, h, stay["id"])["url"])
    assert client.post(f"/v1/invite-links/{token}/accept", headers=wrong["h"]).status_code == 200
    state = client.get(path, headers=h).json()
    assert state["on_app"] and state["linked"]
    assert client.post(f"{path}/unlink", headers=world["staff"]["h"]).status_code == 403
    r = client.post(f"{path}/unlink", headers=world["other_owner"]["h"])
    assert r.status_code == 404 and r.json()["code"] == "stay_not_found"
    r = client.post(f"{path}/unlink", headers=world["warden"]["h"])
    assert r.status_code == 200, r.text
    assert r.json()["linked"] is False and r.json()["on_app"] is False
    assert not my_stay_seen(client, wrong["h"])
    audit = db.execute("SELECT actor_id, detail FROM audit_log WHERE action = 'invite.unlink'").fetchall()
    assert len(audit) == 1 and audit[0][0] == world["warden"]["id"]
    assert audit[0][1]["user_id"] == str(wrong["id"])
    # A new invite goes out and the right person takes it.
    right = account(db, "+919000400043", 43)
    token = token_of(invite_resident(client, h, stay["id"])["url"])
    assert client.post(f"/v1/invite-links/{token}/accept", headers=right["h"]).status_code == 200
    assert my_stay_seen(client, right["h"])


def test_erasure_clears_the_resident_link(client, db, world, stay):
    import psycopg
    from psycopg.rows import dict_row

    from app.privacy import erase_user
    from tests.conftest import TEST_DSN

    person = account(db, "+919000400044", 44)
    token = token_of(invite_resident(client, world["owner"]["h"], stay["id"])["url"])
    assert client.post(f"/v1/invite-links/{token}/accept", headers=person["h"]).status_code == 200
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        erase_user(c, person["id"], world["admin"]["id"], files=[])
    assert db.execute("SELECT user_id FROM residents WHERE id = %s", (stay["resident_id"],)).fetchone()[0] is None


def test_team_invite_revoke_follows_the_active_operator(client, db, world):
    """Owner of A who is also warden of B, acting as A, can't revoke B's invite (review of PR #237)."""
    other_op = db.execute("SELECT operator_id FROM role_grants WHERE user_id = %s",
                          (world["other_owner"]["id"],)).fetchone()[0]
    unlimited_plan(db, other_op)
    db.execute("INSERT INTO role_grants (user_id, role, operator_id) VALUES (%s, 'warden', %s)",
               (world["owner"]["id"], other_op))
    b_invite = client.post("/v1/team-invites", headers=world["other_owner"]["h"],
                           json={"name": "Anil", "phone": "+919000400045", "role": "staff"}).json()["invite"]
    h = world["owner"]["h"] | {"X-Operator-Id": str(world["operator_id"])}
    assert client.post(f"/v1/team-invites/{b_invite['id']}/revoke", headers=h).status_code == 404
    assert db.execute("SELECT revoked_at FROM invites WHERE id = %s", (b_invite["id"],)).fetchone()[0] is None


def test_two_invites_at_once_never_500(client, db, world, stay):
    unlimited_plan(db, world["operator_id"])
    h = world["owner"]["h"]
    body = {"name": "Kiran", "phone": "+919000400046", "role": "staff"}
    for make in (lambda _: client.post(f"/v1/stays/{stay['id']}/resident-invite", headers=h),
                 lambda _: client.post("/v1/team-invites", headers=h, json=body)):
        with ThreadPoolExecutor(4) as pool:
            codes = list(pool.map(make, range(4)))
        assert {r.status_code for r in codes} <= {201, 409} and 201 in [r.status_code for r in codes]
        assert all(r.json()["code"] == "invite_conflict" for r in codes if r.status_code == 409)
    assert db.execute("SELECT count(*) FROM invites WHERE used_at IS NULL AND revoked_at IS NULL").fetchone()[0] == 2
