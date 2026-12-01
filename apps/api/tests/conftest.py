"""Tests run against a REAL Postgres (constraints, views and triggers are the business rules,
so mocking the DB would test nothing). Set TEST_DATABASE_URL; the database is recreated."""
import os
import uuid

import psycopg
import pytest

TEST_DSN = os.getenv("TEST_DATABASE_URL", "postgresql://postgres@localhost:5432/nivasgo_test")
os.environ["DATABASE_URL"] = TEST_DSN
os.environ.setdefault("WA_APP_SECRET", "test-secret")
os.environ.setdefault("WA_VERIFY_TOKEN", "test-verify")

from fastapi.testclient import TestClient  # noqa: E402

from app.auth import hash_token  # noqa: E402
from app.main import app  # noqa: E402
from app.migrate import migrate  # noqa: E402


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
    yield


KEEP = {"schema_migrations", "compliance_requirements", "spatial_ref_sys"}  # last one: PostGIS


@pytest.fixture()
def db():
    with psycopg.connect(TEST_DSN, autocommit=True) as c:
        tables = [r[0] for r in c.execute(
            "SELECT tablename FROM pg_tables WHERE schemaname = 'public'") if r[0] not in KEEP]
        c.execute("TRUNCATE " + ", ".join(tables) + " RESTART IDENTITY CASCADE")
        yield c


@pytest.fixture()
def client(db):
    with TestClient(app) as c:
        yield c


def _user(db, operator_id, role, phone, name):
    uid = db.execute(
        "INSERT INTO app_users (operator_id, name, phone, role) VALUES (%s,%s,%s,%s) RETURNING id",
        (operator_id, name, phone, role)).fetchone()[0]
    token = uuid.uuid4().hex
    db.execute("INSERT INTO api_tokens (token_sha256, user_id) VALUES (%s, %s)", (hash_token(token), uid))
    return {"id": uid, "phone": phone, "h": {"Authorization": f"Bearer {token}"}}


@pytest.fixture()
def world(db):
    op = db.execute("INSERT INTO operators (name, phone, language) VALUES ('Sri Sai Hostels', '+919800000001', 'te') "
                    "RETURNING id").fetchone()[0]
    other = db.execute("INSERT INTO operators (name, phone, language) VALUES ('Other PG', '+919800000009', 'en') "
                       "RETURNING id").fetchone()[0]
    return {
        "operator_id": op,
        "owner": _user(db, op, "owner", "+919800000001", "Ramesh Kumar"),
        "warden": _user(db, op, "warden", "+919800000002", "Lakshmi"),
        "staff": _user(db, op, "staff", "+919800000003", "Cook Raju"),
        "admin": _user(db, None, "platform_admin", "+919800000004", "Srini"),
        "other_owner": _user(db, other, "owner", "+919800000009", "Someone Else"),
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
        "full_name": "Priya Reddy", "phone": "+919876500001", "gender": "female",
        "id_type": "aadhaar", "id_masked": "XXXX-XXXX-4321", "permanent_address": "Guntur, AP",
        "occupation": "IT employee", "employer_or_institute": "Infosys",
        "emergency_contact_name": "Ravi Reddy", "emergency_contact_phone": "+919876500099",
        "consent_given": True,
    }
    return base | over
