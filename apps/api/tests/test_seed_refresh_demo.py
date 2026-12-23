"""scripts/seed.py --refresh-demo: rewrites only the seeded demo listings' descriptions."""
import psycopg
from psycopg.rows import dict_row

from scripts.seed import refresh_demo
from tests.conftest import TEST_DSN


def add_property(db, operator_id, address):
    return db.execute(
        """INSERT INTO properties (operator_id, name, gender_policy, address, locality, city, location, description)
           VALUES (%s, 'Orchid House', 'coed', %s, 'Madhapur', 'Hyderabad',
                   ST_SetSRID(ST_MakePoint(78.3915, 17.4483), 4326)::geography, 'old dev text')
           RETURNING id""", (operator_id, address)).fetchone()[0]


def description(db, pid):
    return db.execute("SELECT description FROM properties WHERE id = %s", (pid,)).fetchone()[0]


def test_refreshes_demo_listings_only(db, world):
    demo = add_property(db, world["operator_id"], "Plot 13, Demo Street (fictional)")
    real = add_property(db, world["operator_id"], "12-3-45, Road No. 2, Madhapur")
    db.commit()

    with psycopg.connect(TEST_DSN, row_factory=dict_row) as conn:
        assert refresh_demo(conn) == 1

    assert description(db, demo).startswith("Orchid House is co-living space for men and women in Madhapur")
    assert description(db, real) == "old dev text"  # a real owner's listing with the same name is never touched
