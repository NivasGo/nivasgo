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


def confirmations(db, pid):
    return db.execute("SELECT count(*) FROM vacancy_confirmations WHERE property_id = %s", (pid,)).fetchone()[0]


def test_confirm_demo_confirms_demo_listings_only(db, world):
    from scripts.seed import STALE, confirm_demo

    demo = add_property(db, world["operator_id"], "Plot 13, Demo Street (fictional)")
    real = add_property(db, world["operator_id"], "12-3-45, Road No. 2, Madhapur")
    stale = add_property(db, world["operator_id"], "Plot 9, Demo Street (fictional)")
    db.execute("UPDATE properties SET name = %s WHERE id = %s", (STALE, stale))
    db.commit()

    with psycopg.connect(TEST_DSN, row_factory=dict_row) as conn:
        assert confirm_demo(conn) == 1

    assert confirmations(db, demo) == 1
    assert confirmations(db, real) == 0  # a real owner's listing is never confirmed for them
    assert confirmations(db, stale) == 0  # the listing that is stale on purpose keeps showing the warning
