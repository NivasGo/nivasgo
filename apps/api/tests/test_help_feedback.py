"""Section 3a: 'Was this helpful?' stores no personal data and is rate-limited."""
from app.security import ratelimit


def test_feedback_is_stored_without_personal_data(client, db):
    r = client.post("/v1/public/help-feedback", json={"slug": "booking-amount", "helpful": True, "language": "te"})
    assert r.status_code == 201 and r.json() == {"recorded": True}
    cols = {r[0] for r in db.execute(
        "SELECT column_name FROM information_schema.columns WHERE table_name = 'help_feedback'")}
    assert cols == {"id", "slug", "helpful", "language", "created_at"}  # nothing about the person
    assert db.execute("SELECT slug, helpful, language FROM help_feedback").fetchall() == [
        ("booking-amount", True, "te")]


def test_bad_slugs_are_refused(client):
    for slug in ("", "x", "../etc/passwd", "Booking Amount", "a" * 61):
        r = client.post("/v1/public/help-feedback", json={"slug": slug, "helpful": False})
        assert r.status_code == 422, slug


def test_rate_limited_per_article(client, db):
    db.execute("INSERT INTO rate_limit_events (bucket, key_hash) SELECT 'help_feedback', %s "
               "FROM generate_series(1, 299)", (ratelimit.key_hash("help_feedback", "refunds"),))
    assert client.post("/v1/public/help-feedback", json={"slug": "refunds", "helpful": False}).status_code == 201
    r = client.post("/v1/public/help-feedback", json={"slug": "refunds", "helpful": False})
    assert r.status_code == 429 and r.json()["code"] == "rate_limited"
    # Other articles are not affected.
    assert client.post("/v1/public/help-feedback", json={"slug": "log-in", "helpful": True}).status_code == 201
