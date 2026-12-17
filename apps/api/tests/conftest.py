"""Tests run against a REAL Postgres (constraints, views and triggers are the business rules,
so mocking the DB would test nothing). Set TEST_DATABASE_URL; the database is recreated."""
import os

import psycopg
import pytest
from psycopg.rows import dict_row

TEST_DSN = os.getenv("TEST_DATABASE_URL", "postgresql://postgres@localhost:5432/nivasgo_test")
os.environ["DATABASE_URL"] = TEST_DSN
os.environ.setdefault("WA_APP_SECRET", "test-secret")
os.environ.setdefault("WA_VERIFY_TOKEN", "test-verify")
os.environ.setdefault("APP_ENV", "test")  # never development: no Mailpit mirroring in tests

from fastapi.testclient import TestClient  # noqa: E402

from app.config import settings  # noqa: E402
from app.flags import ensure_defaults as ensure_flag_defaults  # noqa: E402
from app.main import app  # noqa: E402
from app.migrate import migrate  # noqa: E402
from app.notifications.catalog import sync_templates  # noqa: E402
from app.security import passwords as _passwords  # noqa: E402
from app.security.tokens import create_session  # noqa: E402

# Tests hash many passwords: cheap argon2id parameters here only (production tunes ARGON2_*).
settings.argon2_time_cost, settings.argon2_memory_kib, settings.argon2_parallelism = 1, 8192, 1


def _admin_dsn(dsn: str) -> tuple[str, str]:
    info = psycopg.conninfo.conninfo_to_dict(dsn)
    dbname = info.pop("dbname")
    info["dbname"] = "postgres"
    return psycopg.conninfo.make_conninfo(**info), dbname


@pytest.fixture(scope="session", autouse=True)
def database():
    admin, name = _admin_dsn(TEST_DSN)
    with psycopg.connect(admin, autocommit=True) as c:
        c.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        c.execute(f'CREATE DATABASE "{name}"')
    migrate(TEST_DSN)
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        sync_templates(c)
    # The API under test connects as a login that is only a member of nivasgo_api (docs/adr/0025), as in
    # production, so every API test also proves the app works with least privilege. Fixtures (`db`) keep the
    # owner connection to set up data.
    with psycopg.connect(admin, autocommit=True) as c:
        if not c.execute("SELECT 1 FROM pg_roles WHERE rolname = 'nivasgo_api_tests'").fetchone():
            c.execute("CREATE ROLE nivasgo_api_tests LOGIN PASSWORD 'api-tests-only' IN ROLE nivasgo_api")
    settings.database_url = psycopg.conninfo.make_conninfo(TEST_DSN, user="nivasgo_api_tests",
                                                           password="api-tests-only")
    yield


# Reference data that survives between tests. spatial_ref_sys belongs to PostGIS.
KEEP = {"schema_migrations", "compliance_requirements", "spatial_ref_sys", "notification_templates",
        "cities", "localities", "landmarks", "request_transitions", "property_types", "place_aliases",
        "place_shortcuts"}


def ensure_pricing_defaults(c) -> None:
    """The plans and size categories migrations 040 and 045 seed (owner pricing, docs/adr/0031)."""
    c.execute("""INSERT INTO billing_plans (key, name_en, name_te, monthly_paise, annual_paise, sort, features,
                     max_properties, max_beds, max_team) VALUES
                   ('free', 'Free', 'ఉచితం', 0, 0, 10, '{listing,requests,bed_map}', 1, 30, 1),
                   ('basic', 'Basic', 'బేసిక్', 19900, 199000, 20, '{listing,requests,bed_map,rent_reminders,compliance}',
                    1, 60, 2),
                   ('standard', 'Standard', 'స్టాండర్డ్', 39900, 399000, 30,
                    '{listing,requests,bed_map,rent_reminders,compliance,online_rent,reports}', 3, 200, 10),
                   ('pro', 'Pro', 'ప్రో', 79900, 799000, 40,
                    '{listing,requests,bed_map,rent_reminders,compliance,online_rent,reports,priority_support}',
                    NULL, NULL, NULL)""")
    c.execute("""INSERT INTO billing_bands (key, min_beds, max_beds, sort)
                 VALUES ('small', 0, 20, 10), ('medium', 21, 60, 20), ('large', 61, NULL, 30)""")


@pytest.fixture()
def db():
    with psycopg.connect(TEST_DSN, autocommit=True) as c:
        tables = [r[0] for r in c.execute(
            "SELECT tablename FROM pg_tables WHERE schemaname = 'public'") if r[0] not in KEEP]
        c.execute("TRUNCATE " + ", ".join(tables) + " RESTART IDENTITY CASCADE")
        c.execute("INSERT INTO platform_fee_settings DEFAULT VALUES")  # the one settings row (fee off)
        ensure_pricing_defaults(c)
        c.execute("SELECT book_builtin_categories()")  # the money book's built-in categories (migration 048)
        ensure_flag_defaults(c)
        yield c


def consent_for(db, bed_id, phone) -> str:
    """A verified, unused move-in consent challenge for this bed's operator and the resident's phone
    (what POST /move-in/consent + verify produce; tests/test_owner.py covers the real flow)."""
    return str(db.execute(
        """INSERT INTO consent_challenges (operator_id, property_id, phone, code_hash, notice_version, language,
                                           expires_at, verified_at, created_by)
           SELECT p.operator_id, p.id, %s, 'test', 'test', 'en', now() + interval '15 minutes', now(),
                  (SELECT id FROM users ORDER BY created_at LIMIT 1)
           FROM beds b JOIN rooms r ON r.id = b.room_id JOIN properties p ON p.id = r.property_id
           WHERE b.id = %s RETURNING id""", (phone, bed_id)).fetchone()[0])


class _Client(TestClient):
    """Adds a verified consent code to move-ins that don't send one, so older tests stay focused."""

    def post(self, url, *args, **kwargs):
        body = kwargs.get("json")
        if (url == "/v1/stays/move-in" and isinstance(body, dict) and "consent_challenge_id" not in body
                and isinstance(body.get("resident"), dict)):
            with psycopg.connect(TEST_DSN, autocommit=True) as c:
                kwargs["json"] = body | {"consent_challenge_id": consent_for(c, body["bed_id"],
                                                                             body["resident"]["phone"])}
        return super().post(url, *args, **kwargs)


@pytest.fixture(autouse=True)
def real_sms_provider(monkeypatch):
    """Tests run with the "log" SMS adapter but are written for a real provider's order (SMS -> WhatsApp ->
    email). The email-first order without one (app.requests.sms_available) has its own test."""
    from app import requests as rq

    monkeypatch.setattr(rq, "sms_available", lambda: True)


@pytest.fixture(autouse=True)
def turnstile_auth_off(monkeypatch):
    """Sign-up, login and guest requests skip Turnstile in tests (TURNSTILE_AUTH); test_turnstile_auth.py turns
    it on."""
    monkeypatch.setattr(settings, "turnstile_auth", False)


@pytest.fixture()
def mobile_login_on(monkeypatch):
    """MOBILE_LOGIN_ENABLED=true for tests of the SMS ways in (off by default, docs/adr/0036 §2)."""
    monkeypatch.setattr(settings, "mobile_login_enabled", True)


@pytest.fixture()
def client(db):
    with _Client(app) as c:
        yield c


def make_user(db, phone, name=None, grants=(), *, client="web", mfa=False, email=None, password=None,
              phone_verified=True):
    """A user with role grants and a live session. grants: [(role, operator_id | None), ...]. Everyone gets a
    verified email unless one is given (email=False: none): it is how people sign in, requests to owners and
    publishing a listing need it verified (docs/adr/0036). The mobile counts as proven by a code (an account from
    before ADR 0036) unless phone_verified=False."""
    if email is None and any(r == "owner" for r, _ in grants):
        email = f"owner{phone[-6:]}@example.com"
    if email is None and any(r == "authority_user" for r, _ in grants):  # officers need a government email
        email = f"officer{phone[-6:]}@police.example.gov.in"
    if email is None:  # email is how everyone signs in, and requests need it verified (docs/adr/0036)
        email = f"user{phone[1:]}@example.com"
    uid = db.execute(
        """INSERT INTO users (phone, name, email, email_verified_at, terms_version, terms_accepted_at,
                              privacy_version, privacy_accepted_at, phone_verified_at)
           VALUES (%s, %s, %s, CASE WHEN %s THEN now() END, 'test', now(), 'test', now(), CASE WHEN %s THEN now() END)
           RETURNING id""",
        (phone, name, email or None, bool(email), phone_verified)).fetchone()[0]
    if password:
        db.execute("UPDATE users SET password_hash = %s WHERE id = %s", (_passwords.hash_password(password), uid))
    for role, scope_id in grants:  # operator id, or the authority org id for authority_user
        officer = role == "authority_user"
        db.execute("""INSERT INTO role_grants (user_id, role, operator_id, authority_org_id, verification_note)
                      VALUES (%s, %s, %s, %s, %s)""",
                   (uid, role, None if officer else scope_id, scope_id if officer else None,
                    "Letter from the SHO, ref TEST/1" if officer else None))
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        privileged = any(r in ("platform_admin", "support", "finance", "moderator", "authority_user")
                         for r, _ in grants)
        tokens = create_session(c, uid, client, privileged=privileged)
        if mfa:
            c.execute("UPDATE auth_sessions SET totp_verified_at = now() WHERE id = %s", (tokens.session_id,))
    return {"id": uid, "phone": phone, "session_id": tokens.session_id, "refresh": tokens.refresh_token,
            "h": {"Authorization": f"Bearer {tokens.access_token}"}}


def unlimited_plan(db, operator_id) -> None:
    """Pro (no limits) for a test that adds more than the Free plan allows (docs/adr/0031 §11)."""
    db.execute("""UPDATE operator_billing SET plan_key = 'pro', period_start = current_date,
                      period_end = current_date + 30, locked_price_paise = 0 WHERE operator_id = %s""", (operator_id,))


def _user(db, operator_id, role, phone, name):
    # Wardens and staff in the world have no email (the notice tests rely on it: push or SMS instead).
    return make_user(db, phone, name, [(role, operator_id)], mfa=role == "platform_admin",
                     email=False if role in ("warden", "staff") else None)


@pytest.fixture()
def world(db):
    op = db.execute("INSERT INTO operators (name, phone, language) VALUES ('Sri Sai Hostels', '+919000200001', 'te') "
                    "RETURNING id").fetchone()[0]
    other = db.execute("INSERT INTO operators (name, phone, language) VALUES ('Other PG', '+919000200009', 'en') "
                       "RETURNING id").fetchone()[0]
    return {
        "operator_id": op,
        "owner": _user(db, op, "owner", "+919000200001", "Ramesh Kumar"),
        "warden": _user(db, op, "warden", "+919000200002", "Lakshmi"),
        "staff": _user(db, op, "staff", "+919000200003", "Cook Raju"),
        "admin": _user(db, None, "platform_admin", "+919000200004", "Srini"),
        "other_owner": _user(db, other, "owner", "+919000200009", "Someone Else"),
    }


@pytest.fixture()
def girls_pg(client, world):
    """A girls' PG in Gachibowli with room 101 (2-sharing, ₹9,000) and 102 (3-sharing, ₹7,500)."""
    h = world["owner"]["h"]
    prop = client.post("/v1/properties", headers=h, json={
        "name": "Sri Sai Ladies Hostel", "gender_policy": "girls", "address": "Plot 12, Anjaiah Nagar",
        "locality": "Gachibowli", "city": "Hyderabad", "food_included": True}).json()
    r101 = client.post(f"/v1/properties/{prop['id']}/rooms", headers=h, json={
        "label": "101", "floor": 1, "sharing": 2, "monthly_rent_paise": 900000}).json()
    r102 = client.post(f"/v1/properties/{prop['id']}/rooms", headers=h, json={
        "label": "102", "floor": 1, "sharing": 3, "monthly_rent_paise": 750000}).json()
    return {"property": prop, "r101": r101, "r102": r102}


def resident(**over):
    base = {
        "full_name": "Priya Reddy", "phone": "+919000400001", "gender": "female",
        "id_type": "aadhaar", "id_masked": "XXXX-XXXX-4321", "permanent_address": "Guntur, AP",
        "occupation": "IT employee", "employer_or_institute": "Infosys",
        "emergency_contact_name": "Ravi Reddy", "emergency_contact_phone": "+919000400099",
        "consent_given": True,
    }
    return base | over


def completed_upload(db, user_id, property_id, purpose="compliance_doc", content_type="application/pdf"):
    """A finished upload row without touching storage (for tests that are not about files)."""
    import uuid
    return str(db.execute(
        """INSERT INTO uploads (purpose, status, uploaded_by, operator_id, property_id, content_type, size_bytes,
                                object_key, completed_at)
           SELECT %s, 'uploaded', %s, operator_id, id, %s, 1234, %s, now() FROM properties WHERE id = %s
           RETURNING id""", (purpose, user_id, content_type, f"raw/{uuid.uuid4()}", property_id)).fetchone()[0])


def scan_now() -> dict:
    """What the worker does: get a malware verdict for every pending upload (MALWARE_SCANNER=simulated in tests:
    it tags the object on MinIO as GuardDuty would on S3, then reads the tag)."""
    from app.scanning import build_scanner, scan_pending

    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        return scan_pending(c, build_scanner(), limit=100)
