"""Phase 7: verified-stay reviews, moderation, owner replies, derived metrics and the rating sort."""
from datetime import date, timedelta

import pytest

from app.routers.reviews import has_contact
from tests.conftest import make_user, resident

PHONE = "+919000400001"


@pytest.fixture()
def pg(client, db, world, girls_pg):
    pid = girls_pg["property"]["id"]
    client.post(f"/v1/properties/{pid}/vacancy/confirm", headers=world["owner"]["h"])
    db.execute("UPDATE properties SET listed = true WHERE id = %s", (pid,))
    slug = db.execute("SELECT slug FROM properties WHERE id = %s", (pid,)).fetchone()[0]
    return {"id": pid, "slug": slug, **girls_pg}


def stay(client, world, pg, *, days_ago=40, phone=PHONE, bed=0, name="Priya Reddy") -> str:
    r = client.post("/v1/stays/move-in", headers=world["owner"]["h"], json={
        "bed_id": pg["r102"]["beds"][bed]["id"], "resident": resident(phone=phone, full_name=name),
        "move_in_date": str(date.today() - timedelta(days=days_ago))})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def body(stay_id, **over):
    return {"stay_id": stay_id, "safety": 5, "cleanliness": 4, "food": 4, "owner_warden": 5, "value": 4,
            "body": "Clean rooms and the warden is strict about gate time. Sunday biryani is good."} | over


def publish(client, world, review_id):
    r = client.post(f"/v1/admin/reviews/{review_id}/decision", headers=world["admin"]["h"],
                    json={"decision": "publish"})
    assert r.status_code == 200, r.text
    return r.json()


def test_only_residents_with_a_real_stay_can_review(client, db, world, pg):
    tenant = make_user(db, PHONE, "Priya Reddy", [("tenant", None)])
    recent = stay(client, world, pg, days_ago=10)
    assert client.get("/v1/me/reviewable-stays", headers=tenant["h"]).json() == []  # under 30 days
    assert client.post("/v1/reviews", headers=tenant["h"], json=body(recent)).json()["code"] == "review_not_allowed"

    db.execute("UPDATE stays SET move_in_date = current_date - 45 WHERE id = %s", (recent,))
    stays = client.get("/v1/me/reviewable-stays", headers=tenant["h"]).json()
    assert [s["stay_id"] for s in stays] == [recent] and stays[0]["food_included"] is True

    stranger = make_user(db, "+919000300077", "Someone", [("tenant", None)])
    assert client.post("/v1/reviews", headers=stranger["h"], json=body(recent)).status_code == 403

    # Moved out more than 12 months ago: too late.
    db.execute("UPDATE stays SET move_in_date = current_date - 500, move_out_date = current_date - 400 "
               "WHERE id = %s", (recent,))
    assert client.get("/v1/me/reviewable-stays", headers=tenant["h"]).json() == []


def test_write_moderate_publish_and_show(client, db, world, pg):
    tenant = make_user(db, PHONE, "Priya Reddy", [("tenant", None)])
    s = stay(client, world, pg)
    h = tenant["h"]
    assert client.post("/v1/reviews", headers=h, json=body(s, food=None)).status_code == 422  # food PG: rate food
    assert client.post("/v1/reviews", headers=h, json=body(s, deposit_outcome="full")).status_code == 422
    bad = client.post("/v1/reviews", headers=h, json=body(s, body="Great place, call the owner on 90004 43210 now"))
    assert bad.json()["code"] == "review_contains_contact"

    r = client.post("/v1/reviews", headers=h, json=body(s))
    assert r.status_code == 201, r.text
    review = r.json()
    assert review["status"] == "pending" and review["overall"] == 4.4
    assert client.post("/v1/reviews", headers=h, json=body(s)).json()["code"] == "review_not_allowed"  # one per stay

    public = client.get(f"/v1/public/listings/{pg['slug']}/reviews").json()
    assert public["items"] == []  # nothing public before moderation
    assert client.get("/v1/admin/reviews", headers=world["owner"]["h"]).status_code == 403
    queue = client.get("/v1/admin/reviews", headers=world["admin"]["h"]).json()["items"]
    assert [q["id"] for q in queue] == [review["id"]]

    publish(client, world, review["id"])
    r = client.get(f"/v1/public/listings/{pg['slug']}/reviews")
    item = r.json()["items"][0]
    assert item["author_display"] == "Priya · IT employee" and item["still_living_there"] is True
    assert item["stayed_months"] >= 1 and item["food"] == 4
    for secret in ("9000400001", "Reddy", "Guntur", "XXXX"):
        assert secret not in r.text
    assert db.execute("SELECT count(*) FROM notifications_outbox WHERE event_key = 'review.published'"
                      ).fetchone()[0] == 1
    assert db.execute("SELECT count(*) FROM notifications_outbox WHERE event_key = 'review.new'").fetchone()[0] >= 1

    detail = client.get(f"/v1/public/listings/{pg['slug']}").json()
    assert detail["reviews"]["count"] == 1 and detail["reviews"]["safety"] == 5.0
    assert detail["reviews"]["deposit_refund_percent"] is None  # fewer than 3 answers
    search = client.get("/v1/public/listings", params={"city": "hyderabad", "sort": "rating"}).json()
    card = next(c for c in search["items"] if c["slug"] == pg["slug"])
    assert card["review_count"] == 1 and card["rating"] == 4.4

    # The author can withdraw it.
    assert client.delete(f"/v1/reviews/{review['id']}", headers=h).status_code == 204
    assert client.get(f"/v1/public/listings/{pg['slug']}/reviews").json()["items"] == []
    assert client.get("/v1/me/reviews", headers=h).json()[0]["status"] == "removed"


def test_rejection_needs_a_reason_and_tells_the_author(client, db, world, pg):
    tenant = make_user(db, PHONE, "Priya Reddy", [("tenant", None)])
    review = client.post("/v1/reviews", headers=tenant["h"], json=body(stay(client, world, pg))).json()
    mod = make_user(db, "+919000200055", "Mod", [("moderator", None)], mfa=True)
    url = f"/v1/admin/reviews/{review['id']}/decision"
    assert client.post(url, headers=mod["h"], json={"decision": "reject"}).status_code == 422
    r = client.post(url, headers=mod["h"], json={"decision": "reject", "reason": "Names another resident"})
    assert r.status_code == 200 and r.json()["status"] == "rejected"
    assert client.post(url, headers=mod["h"], json={"decision": "publish"}).json()["code"] == "review_wrong_state"
    mine = client.get("/v1/me/reviews", headers=tenant["h"]).json()[0]
    assert mine["status"] == "rejected" and mine["moderation_reason"] == "Names another resident"
    sent = db.execute("SELECT variables FROM notifications_outbox WHERE event_key = 'review.rejected'").fetchone()
    assert sent[0]["reason"] == "Names another resident"
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'review.reject'").fetchone()[0] == 1


def test_owner_replies_and_flags(client, db, world, pg):
    tenant = make_user(db, PHONE, "Priya Reddy", [("tenant", None)])
    review = client.post("/v1/reviews", headers=tenant["h"], json=body(stay(client, world, pg))).json()
    url = f"/v1/owner/reviews/{review['id']}/reply"
    assert client.put(url, headers=world["owner"]["h"], json={"text": "Thank you"}).json()["code"] \
        == "review_not_published"
    publish(client, world, review["id"])
    assert client.put(url, headers=world["owner"]["h"],
                      json={"text": "Call me at owner@pg.in"}).json()["code"] == "review_contains_contact"
    assert client.put(url, headers=world["warden"]["h"], json={"text": "Thank you"}).status_code == 403
    assert client.put(url, headers=world["other_owner"]["h"], json={"text": "Thank you"}).status_code == 404
    r = client.put(url, headers=world["owner"]["h"], json={"text": "We added a second sump since then. Thank you."})
    assert r.status_code == 200 and r.json()["owner_reply"].startswith("We added")
    listed = client.get(f"/v1/properties/{pg['id']}/reviews", headers=world["warden"]["h"]).json()["items"]
    assert listed[0]["owner_reply"].startswith("We added")
    assert client.get(f"/v1/properties/{pg['id']}/reviews", headers=world["other_owner"]["h"]).status_code == 404

    flag = client.post(f"/v1/owner/reviews/{review['id']}/flag", headers=world["owner"]["h"],
                       json={"reason": "This person never stayed in room 102"})
    assert flag.status_code == 200
    flagged = client.get("/v1/admin/reviews", params={"state": "flagged"}, headers=world["admin"]["h"]).json()
    assert [x["flagged_reason"] for x in flagged["items"]] == ["This person never stayed in room 102"]
    keep = client.post(f"/v1/admin/reviews/{review['id']}/decision", headers=world["admin"]["h"],
                       json={"decision": "keep"})
    assert keep.json()["status"] == "published" and keep.json()["flagged_reason"] is None


def test_review_photos_must_be_the_authors_own(client, db, world, pg):
    tenant = make_user(db, PHONE, "Priya Reddy", [("tenant", None)])
    s = stay(client, world, pg)

    def photo(owner_id):
        up = db.execute(
            """INSERT INTO uploads (purpose, status, uploaded_by, property_id, operator_id, content_type, size_bytes,
                                    object_key, completed_at)
               SELECT 'review_photo', 'uploaded', %s, id, operator_id, 'image/jpeg', 100, gen_random_uuid()::text,
                      now() FROM properties WHERE id = %s RETURNING id""", (owner_id, pg["id"])).fetchone()[0]
        return str(db.execute(
            """INSERT INTO photos (property_id, purpose, upload_id, uploaded_by, label, status, width, height)
               VALUES (%s, 'review_photo', %s, %s, 'room', 'pending', 800, 600) RETURNING id""",
            (pg["id"], up, owner_id)).fetchone()[0])

    other = photo(world["owner"]["id"])
    r = client.post("/v1/reviews", headers=tenant["h"], json=body(s, photo_ids=[other]))
    assert r.status_code == 422
    mine = photo(tenant["id"])
    r = client.post("/v1/reviews", headers=tenant["h"], json=body(s, photo_ids=[mine]))
    assert r.status_code == 201, r.text
    assert db.execute("SELECT review_id::text FROM photos WHERE id = %s", (mine,)).fetchone()[0] == r.json()["id"]


def test_published_review_photos_come_with_thumb_and_card_sizes(client, db, world, pg):
    tenant = make_user(db, PHONE, "Priya Reddy", [("tenant", None)])
    s = stay(client, world, pg)
    review = client.post("/v1/reviews", headers=tenant["h"], json=body(s)).json()["id"]
    db.execute("""INSERT INTO photos (property_id, purpose, uploaded_by, label, status, width, height, media_key,
                                      has_variants, review_id)
                  VALUES (%s, 'review_photo', %s, 'room', 'approved', 1600, 1200, 'p/r1.webp', true, %s),
                         (%s, 'review_photo', %s, 'room', 'approved', 800, 600, 'p/r2.webp', false, %s)""",
               (pg["id"], tenant["id"], review, pg["id"], tenant["id"], review))
    publish(client, world, review)
    item = client.get(f"/v1/public/listings/{pg['slug']}/reviews").json()["items"][0]
    sized = {p["url"].rsplit("/", 1)[1]: p for p in item["photo_sizes"]}
    assert sized["r1.webp"]["thumb_url"].endswith("/p/r1-thumb.webp") and sized["r1.webp"]["width"] == 1600
    assert sized["r1.webp"]["card_url"].endswith("/p/r1-card.webp")
    assert sized["r2.webp"]["thumb_url"] is None and sized["r2.webp"]["card_url"] is None  # older: full only
    assert sorted(item["photos"]) == sorted(p["url"] for p in item["photo_sizes"])


def test_bayesian_rating_deposit_reliability_and_reply_time(client, db, world, pg):
    """Stats come from published reviews only; deposit % needs 3 movers-out; reply time needs 3 replies."""
    owner_id = world["owner"]["id"]
    for i in range(3):  # room 102 has 3 beds
        s = stay(client, world, pg, phone=f"+91900040010{i}", bed=i, name=f"Resident{i} X")
        db.execute("UPDATE stays SET move_out_date = current_date - 5 WHERE id = %s", (s,))
        db.execute(
            """INSERT INTO reviews (stay_id, property_id, author_user_id, safety, cleanliness, food, owner_warden,
                   value, deposit_outcome, body, author_display, stayed_months, stayed_until, status)
               VALUES (%s, %s, %s, 5, 5, 5, 5, 5, %s, 'A good stay overall, would recommend it.', 'Resident', 3,
                       current_date - 5, 'published')""",
            (s, pg["id"], owner_id, "full" if i < 2 else "partial"))
    stats = db.execute("SELECT * FROM property_review_stats WHERE property_id = %s", (pg["id"],)).fetchone()
    assert stats[1] == 3  # review_count
    detail = client.get(f"/v1/public/listings/{pg['slug']}").json()
    assert detail["reviews"]["deposit_refund_percent"] == 67
    assert detail["reviews"]["rating"] == 5.0  # prior mean is 5.0 too
    assert detail["reply_minutes"] is None  # no replies yet


def test_contact_detection():
    for text in ("call 9000443210", "+91 90004 43210", "mail me a.b@x.in", "see https://x.y", "www.pg.com"):
        assert has_contact(text), text
    for text in ("Rent is 7500 a month", "Room 102, 3 sharing", "Stayed 8 months in 2025"):
        assert not has_contact(text), text
