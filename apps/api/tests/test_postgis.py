"""PostGIS: migration 006 moves lat/lng into geography(Point) with a GIST index."""
import psycopg
import pytest

from app.migrate import migrate
from tests.conftest import TEST_DSN, _admin_dsn, unlimited_plan


@pytest.fixture()
def scratch_dsn():
    admin, name = _admin_dsn(TEST_DSN)
    scratch = name + "_migration"
    with psycopg.connect(admin, autocommit=True) as c:
        c.execute(f'DROP DATABASE IF EXISTS "{scratch}" WITH (FORCE)')
        c.execute(f'CREATE DATABASE "{scratch}"')
    info = psycopg.conninfo.conninfo_to_dict(TEST_DSN) | {"dbname": scratch}
    yield psycopg.conninfo.make_conninfo(**info)
    with psycopg.connect(admin, autocommit=True) as c:
        c.execute(f'DROP DATABASE IF EXISTS "{scratch}" WITH (FORCE)')


def test_migration_backfills_location_from_lat_lng(scratch_dsn):
    migrate(scratch_dsn, until="005")
    with psycopg.connect(scratch_dsn, autocommit=True) as c:
        op = c.execute("INSERT INTO operators (name, phone) VALUES ('Op', '+919000200001') RETURNING id").fetchone()[0]
        c.execute("""INSERT INTO properties (operator_id, name, gender_policy, address, locality, city, lat, lng)
                     VALUES (%s, 'With point', 'girls', 'x', 'Gachibowli', 'Hyderabad', 17.440081, 78.348915),
                            (%s, 'No point', 'boys', 'x', 'Ameerpet', 'Hyderabad', NULL, NULL)""", (op, op))
    migrate(scratch_dsn)
    with psycopg.connect(scratch_dsn) as c:
        rows = dict(c.execute("""SELECT name, CASE WHEN location IS NULL THEN NULL
                                   ELSE ARRAY[ST_Y(location::geometry), ST_X(location::geometry)] END
                                 FROM properties""").fetchall())
        assert rows["No point"] is None
        lat, lng = rows["With point"]
        assert abs(lat - 17.440081) < 1e-9 and abs(lng - 78.348915) < 1e-9
        cols = {r[0] for r in c.execute(
            "SELECT column_name FROM information_schema.columns WHERE table_name = 'properties'")}
        assert "location" in cols and not {"lat", "lng"} & cols
        idx = c.execute("SELECT indexdef FROM pg_indexes WHERE indexname = 'properties_location_gix'").fetchone()
        assert idx and "USING gist (location)" in idx[0]


def test_create_property_stores_point_and_supports_distance_queries(client, world, db):
    h = world["owner"]["h"]
    unlimited_plan(db, world["operator_id"])  # two properties: more than Free allows
    base = {"gender_policy": "girls", "address": "x", "city": "Hyderabad"}
    gachibowli = client.post("/v1/properties", headers=h, json=base | {
        "name": "Near", "locality": "Gachibowli", "lat": 17.4401, "lng": 78.3489}).json()
    client.post("/v1/properties", headers=h, json=base | {
        "name": "Far", "locality": "Ameerpet", "lat": 17.4375, "lng": 78.4482})
    assert gachibowli["lat"] == pytest.approx(17.4401) and gachibowli["lng"] == pytest.approx(78.3489)
    assert "location" not in gachibowli

    near = db.execute("""SELECT name FROM properties
                         WHERE ST_DWithin(location, ST_MakePoint(78.3500, 17.4410)::geography, 2000)""").fetchall()
    assert [r[0] for r in near] == ["Near"]

    half = client.post("/v1/properties", headers=h, json=base | {"name": "Half", "locality": "x", "lat": 17.4})
    assert half.status_code == 422
