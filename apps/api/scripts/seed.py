"""Demo data for local development. NEVER runs in production.

    python -m scripts.seed            # no-op if data already exists
    python -m scripts.seed --reset    # wipe all app data, then seed
    python -m scripts.seed --refresh-demo  # rewrite the demo listings' descriptions only (QA after a seed change)
    python -m scripts.seed --confirm-demo  # confirm the demo listings' beds (daily on QA, with qa-health)

Creates 3 operators, 12 properties in Hyderabad and Vijayawada, rooms and beds, fake residents
with stays (so availability is DERIVED, never typed), vacancy confirmations, and demo photos.
Photos come from docs/design/photos (Unsplash placeholders, see CREDITS.md) and go through the
real upload pipeline: presigned PUT of the original -> app.photos.ingest_photo (EXIF/GPS strip,
resize) -> property_photos with is_demo = true.

Everything here is fictional: names, phone numbers (+91 90000 xxxxx), emails (demo<number>@example.com, which never
receives mail) and masked IDs.

Demo accounts sign in with email + password (docs/adr/0036). The password comes from SEED_DEMO_PASSWORD, set only
on local and CI stacks (local: the last line of .local/test-passwords.txt, passed in by scripts/dev.mjs and
scripts/local-test.mjs; CI: generated per run). Without it the accounts get no password ("Forgot password?" sets
one through Mailpit). The seed never prints it, and production refuses both the seed and the variable."""
import argparse
import io
import os
import random
import sys
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import httpx2
import psycopg
from PIL import Image, ImageOps
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from app import plan_limits, requests, scanning, storage, tasks, upi_ids, uploads
from app.auth import CurrentUser, load_grants
from app.config import require_startup_settings, settings
from app.flags import ensure_defaults as ensure_flag_defaults
from app.notifications.catalog import sync_templates
from app.requests import now_ist
from app.security import passwords

PHOTOS_DIR = Path(os.getenv("SEED_PHOTOS_DIR", "/photos"))
rng = random.Random(20261130)  # deterministic

OPERATORS = [
    {"name": "Sri Sai Hostels", "owner": "Ramesh K.", "phone": "+919000010001", "language": "te"},
    {"name": "Green Nest Living", "owner": "Anjali R.", "phone": "+919000010002", "language": "en"},
    {"name": "Krishna Residency Group", "owner": "Venkat P.", "phone": "+919000010003", "language": "te"},
    {"name": "Lotus Living", "owner": "Meena S.", "phone": "+919000010004", "language": "en"},
    {"name": "Coastal Homes", "owner": "Ravi T.", "phone": "+919000010005", "language": "te"},
    {"name": "Scholar Residences", "owner": "Farhan A.", "phone": "+919000010006", "language": "en"},
]

# (operator index, name, kind, gender policy, locality, city, lat, lng, food, base rent in rupees or None)
# Local and QA only (never production). 33 places across Hyderabad, Vijayawada and Visakhapatnam, all four
# kinds, varied names. The first 12 keep the original room set (ROOM_TYPES; e2e flows use "Sri Sai Ladies
# Hostel"); the others get rooms and rents for their kind (ROOM_PLANS), from about 4,500 to 18,000 a month.
PROPERTIES = [
    (0, "Sri Sai Ladies Hostel", "hostel", "girls", "Gachibowli", "Hyderabad", 17.4401, 78.3489, True, None),
    (0, "Ashoka Men's PG", "pg", "boys", "Gachibowli", "Hyderabad", 17.4435, 78.3550, True, None),
    (1, "Tulasi Women's PG", "pg", "girls", "Kondapur", "Hyderabad", 17.4647, 78.3651, True, None),
    (1, "Orchid House", "coliving", "coed", "Madhapur", "Hyderabad", 17.4483, 78.3915, False, None),
    (0, "Cyber Heights Executive PG", "pg", "boys", "Madhapur", "Hyderabad", 17.4512, 78.3880, True, None),
    (1, "Banyan Men's Hostel", "hostel", "boys", "Kondapur", "Hyderabad", 17.4610, 78.3700, True, None),
    (0, "Lakshmi Residency", "pg", "girls", "Ameerpet", "Hyderabad", 17.4375, 78.4482, True, None),
    (1, "Scholars' Students Hostel", "student_housing", "boys", "Ameerpet", "Hyderabad", 17.4350, 78.4440,
     True, None),
    (1, "Kaveri Ladies Hostel", "hostel", "girls", "Kukatpally", "Hyderabad", 17.4849, 78.4138, True, None),
    (0, "Nandini Women's Residency", "pg", "girls", "Gachibowli", "Hyderabad", 17.4380, 78.3620, True, None),
    (2, "Krishna Ladies Hostel", "hostel", "girls", "Benz Circle", "Vijayawada", 16.4996, 80.6560, True, None),
    (2, "Godavari Men's Residency", "pg", "boys", "Benz Circle", "Vijayawada", 16.5030, 80.6510, True, None),
    (3, "The Nook Co-living", "coliving", "coed", "Kondapur", "Hyderabad", 17.4628, 78.3608, False, 13000),
    (3, "Saffron Women's PG", "pg", "girls", "Madhapur", "Hyderabad", 17.4500, 78.3930, True, 9500),
    (5, "Campus Corner Residence", "student_housing", "boys", "SR Nagar", "Hyderabad", 17.4416, 78.4404,
     True, 7500),
    (2, "Mehfil Men's Hostel", "hostel", "boys", "SR Nagar", "Hyderabad", 17.4430, 78.4390, True, 5000),
    (3, "Garden View PG", "pg", "boys", "Begumpet", "Hyderabad", 17.4447, 78.4664, True, 8000),
    (2, "Sunrise Ladies Hostel", "hostel", "girls", "Dilsukhnagar", "Hyderabad", 17.3687, 78.5247, True, 4800),
    (5, "Metro Point Student Hostel", "student_housing", "boys", "Dilsukhnagar", "Hyderabad", 17.3700,
     78.5260, True, 5500),
    (3, "Indigo Co-living", "coliving", "coed", "Gachibowli", "Hyderabad", 17.4420, 78.3600, False, 15500),
    (1, "Vasantha Women's PG", "pg", "girls", "Kukatpally", "Hyderabad", 17.4860, 78.4100, True, 7000),
    (0, "Trident Men's PG", "pg", "boys", "Kukatpally", "Hyderabad", 17.4830, 78.4160, True, 6500),
    (3, "Lotus Co-living Studios", "coliving", "coed", "Madhapur", "Hyderabad", 17.4470, 78.3880, False,
     17000),
    (5, "Bookworm Student Residence", "student_housing", "girls", "Ameerpet", "Hyderabad", 17.4360, 78.4460,
     True, 8500),
    (2, "Amaravati Women's PG", "pg", "girls", "Benz Circle", "Vijayawada", 16.5010, 80.6580, True, 6500),
    (5, "Siddhartha Students' Hostel", "student_housing", "boys", "Kanuru", "Vijayawada", 16.4940, 80.6840,
     True, 6000),
    (4, "Riverside Co-living", "coliving", "coed", "Labbipet", "Vijayawada", 16.5050, 80.6390, False, 9500),
    (2, "Pinnacle Men's Hostel", "hostel", "boys", "Patamata", "Vijayawada", 16.4910, 80.6650, True, 4500),
    (4, "Sea Breeze Women's PG", "pg", "girls", "MVP Colony", "Visakhapatnam", 17.7425, 83.3360, True, 7500),
    (4, "Waltair Men's PG", "pg", "boys", "Dwaraka Nagar", "Visakhapatnam", 17.7290, 83.3080, True, 7000),
    (5, "AU Scholars Residence", "student_housing", "girls", "Maddilapalem", "Visakhapatnam", 17.7380,
     83.3210, True, 6500),
    (4, "Coastline Co-living", "coliving", "coed", "Rushikonda", "Visakhapatnam", 17.7820, 83.3850, False,
     12000),
    (4, "Harbour View Men's Hostel", "hostel", "boys", "Gajuwaka", "Visakhapatnam", 17.6960, 83.2110, True,
     4800),
]
# The one listing with no activity for 7+ days (hidden from search), to show freshness rules.
STALE = "Godavari Men's Residency"

# (label, floor, sharing, ac, attached_bath, rent in rupees)
ROOM_TYPES = [
    ("101", 1, 2, True, True, 9000), ("102", 1, 3, False, False, 7500),
    ("201", 2, 3, False, False, 7000), ("202", 2, 4, False, False, 6000),
    ("301", 3, 1, True, True, 12000),
]
# Rooms by kind for the newer places: (label, floor, sharing, ac, attached_bath, rent offset from base).
ROOM_PLANS = {
    "hostel": [("101", 1, 3, False, False, 0), ("102", 1, 4, False, False, -300), ("201", 2, 4, False, False, -300),
               ("203", 2, 3, True, False, 1500)],
    "pg": [("101", 1, 2, True, True, 2000), ("102", 1, 3, False, False, 0), ("201", 2, 2, False, False, 800),
           ("202", 2, 3, False, True, 400)],
    # Two single AC rooms at different rents are on different floors (the listing says which floor each is on).
    "coliving": [("101", 1, 1, True, True, 0), ("102", 1, 2, True, True, -3500), ("201", 2, 1, True, True, 1000),
                 ("202", 2, 1, False, True, -1500)],
    "student_housing": [("101", 1, 2, False, False, 0), ("102", 1, 3, False, False, -1000),
                        ("201", 2, 2, True, False, 1500), ("202", 2, 4, False, False, -1500)],
}


def rooms_for(i: int, kind: str, base: int | None) -> list[tuple]:
    if base is None:
        return ROOM_TYPES[: 3 + i % 3]
    return [(label, floor, sharing, ac, bath, min(18000, max(4500, base + off)))
            for label, floor, sharing, ac, bath, off in ROOM_PLANS[kind]]


FEMALE = ["Priya", "Sneha", "Divya", "Kavya", "Harika", "Manasa", "Sravya", "Ramya", "Lakshmi", "Anusha"]
MALE = ["Rahul", "Kiran", "Suresh", "Arjun", "Vamsi", "Naveen", "Sai", "Teja", "Pavan", "Mahesh"]
SURNAMES = ["Reddy", "Rao", "Naidu", "Varma", "Chowdary", "Sharma", "Goud", "Kumar"]
WORK = [("IT employee", "Infosys"), ("IT employee", "TCS"), ("Student", "JNTU"),
        ("IT employee", "Deloitte"), ("Student", "Osmania University"), ("Analyst", "Wipro")]

# Photos per property: (file, label). The building rotates so listings don't all look the same.
BUILDINGS = ["building-pink.jpg", "building-windows.jpg", "building-balconies.jpg"]
# Room photos that match the kind: bunks for hostels, desks for student housing, private rooms for co-living.
ROOMS_BY_KIND = {
    "pg": ["room-twin-beds.jpg", "room-beds-neat.jpg", "room-green-two-beds.jpg", "room-two-beds-rug.jpg"],
    "hostel": ["room-bunks-window.jpg", "room-bunk.jpg", "room-beds-neat.jpg"],
    "coliving": ["room-white-linen.jpg", "room-blue-linen.jpg", "desk-laptop.jpg"],
    "student_housing": ["room-desk-bright.jpg", "desk-corner.jpg", "room-bunk.jpg"],
}
FOOD = ["food-thali.jpg", "food-steel-plate.jpg", "food-roti.jpg", "food-tray.jpg"]


def reset(conn: psycopg.Connection) -> None:
    keep = {"schema_migrations", "compliance_requirements", "spatial_ref_sys", "cities", "localities", "landmarks",
            "request_transitions", "property_types", "place_aliases", "place_shortcuts"}
    tables = [r["tablename"] for r in conn.execute(
        "SELECT tablename FROM pg_tables WHERE schemaname = 'public'") if r["tablename"] not in keep]
    # SQL text from fixed fragments: table names read from pg_catalog by the dev seed; never production.
    # nosemgrep: nivasgo-sql-built-with-string-formatting
    conn.execute("TRUNCATE " + ", ".join(tables) + " RESTART IDENTITY CASCADE")
    conn.execute("INSERT INTO platform_fee_settings DEFAULT VALUES")  # the one settings row (fee off)
    ensure_flag_defaults(conn)
    conn.execute("SELECT book_builtin_categories()")  # the money book's built-in categories (048)
    seed_pricing(conn)


# Owner pricing (docs/adr/0031): the plans and categories migration 040 made, and Srini's three launch rules
# (2026-12-05). Active locally so the owner page shows them; production starts with none (rules are made in
# the admin console, as drafts, and activated after their "What changes" preview).
PRICING_RULES = [
    {"name": "Hyderabad Small ₹149", "city_slugs": ["hyderabad"], "bands": ["small"], "plan_keys": ["basic"],
     "effect": "set_price", "value": 14900, "note": "Launch offer for small places in Hyderabad (seed)"},
    {"name": "Vijayawada: first 3 months free", "city_slugs": ["vijayawada"],
     "plan_keys": ["basic", "standard", "pro"], "effect": "free", "first_months": 3,
     "note": "Launch offer for Vijayawada owners, from the day they join (seed)"},
    {"name": "Medium ₹149 for 2027 Q1", "bands": ["medium"], "plan_keys": ["basic"], "effect": "set_price",
     "value": 14900, "starts_on": "2027-01-01", "ends_on": "2027-03-31", "note": "January to March 2027 (seed)"},
]


def seed_pricing(conn: psycopg.Connection) -> None:
    """Idempotent: plans and categories if missing; each launch rule once (by name), active."""
    conn.execute("""INSERT INTO billing_plans (key, name_en, name_te, monthly_paise, annual_paise, sort, features,
                     max_properties, max_beds, max_team) VALUES
                   ('free', 'Free', 'ఉచితం', 0, 0, 10, '{listing,requests,bed_map}', 1, 30, 1),
                   ('basic', 'Basic', 'బేసిక్', 19900, 199000, 20, '{listing,requests,bed_map,rent_reminders,compliance}',
                    1, 60, 2),
                   ('standard', 'Standard', 'స్టాండర్డ్', 39900, 399000, 30,
                    '{listing,requests,bed_map,rent_reminders,compliance,online_rent,reports}', 3, 200, 10),
                   ('pro', 'Pro', 'ప్రో', 79900, 799000, 40,
                    '{listing,requests,bed_map,rent_reminders,compliance,online_rent,reports,priority_support}',
                    NULL, NULL, NULL)
                    ON CONFLICT (key) DO NOTHING""")
    if not conn.execute("SELECT 1 FROM billing_bands LIMIT 1").fetchone():
        conn.execute("""INSERT INTO billing_bands (key, min_beds, max_beds, sort)
                        VALUES ('small', 0, 20, 10), ('medium', 21, 60, 20), ('large', 61, NULL, 30)""")
    conn.execute("INSERT INTO operator_billing (operator_id) SELECT id FROM operators ON CONFLICT DO NOTHING")
    for rule in PRICING_RULES:
        if conn.execute("SELECT 1 FROM pricing_rules WHERE name = %s", (rule["name"],)).fetchone():
            continue
        cols = {"states": [], "city_slugs": [], "bands": [], "starts_on": None, "ends_on": None,
                "first_months": None, "value": None} | rule
        conn.execute(
            """INSERT INTO pricing_rules (name, status, states, city_slugs, bands, plan_keys, effect, value, starts_on,
                   ends_on, first_months, note, activated_at)
               VALUES (%(name)s, 'active', %(states)s, %(city_slugs)s, %(bands)s, %(plan_keys)s, %(effect)s, %(value)s,
                   %(starts_on)s, %(ends_on)s, %(first_months)s, %(note)s, now())""", cols)


def acting_as(conn, user_id) -> CurrentUser:
    """The seed acts as a real person (no HTTP session): same authorization code paths."""
    u = conn.execute("SELECT id, phone, name, language FROM users WHERE id = %s", (user_id,)).fetchone()
    return CurrentUser(id=u["id"], phone=u["phone"], name=u["name"], language=u["language"], session_id=uuid4(),
                       client="web", grants=load_grants(conn, user_id), mfa_satisfied=True)


def cover_variant(data: bytes, variant: int) -> bytes:
    """The same demo photo seen differently (each variant crops a little more, alternating sides, mirrored on odd
    ones, warmer from 2), so 33 listings get 33 different covers. Small JPEG; the upload pipeline makes the WebP."""
    if not variant:
        return data
    im = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
    w, h = im.size
    cw, ch = int(w * (1 - 0.07 * variant)), int(h * (1 - 0.07 * variant))
    left = 0 if variant % 2 else w - cw
    im = im.crop((left, (h - ch) // 2, left + cw, (h - ch) // 2 + ch))
    if variant % 2:
        im = ImageOps.mirror(im)
    if variant >= 2:
        r, g, b = im.split()
        im = Image.merge("RGB", (r.point(lambda v: min(255, int(v * 1.08))), g, b.point(lambda v: int(v * 0.92))))
    im.thumbnail((1280, 1280))
    out = io.BytesIO()
    im.save(out, "JPEG", quality=80)
    return out.getvalue()


def upload_demo_photo(conn, owner: CurrentUser, admin: CurrentUser, property_id, file: str, label: str,
                      order: int, variant: int = 0) -> None:
    """Exactly the real upload path: presigned PUT -> complete (EXIF/GPS strip, WebP) -> moderation.
    Marked is_demo, so production refuses them (app and database)."""
    data = cover_variant((PHOTOS_DIR / file).read_bytes(), variant)
    ticket = uploads.create_upload(conn, owner, purpose="listing_photo", content_type="image/jpeg",
                                   size_bytes=len(data), property_id=property_id)
    httpx2.put(ticket["url"], content=data, headers=ticket["headers"], timeout=30).raise_for_status()
    done = uploads.complete_upload(conn, owner, ticket["upload_id"], label=label, is_demo=True)
    conn.execute("UPDATE photos SET sort_order = %s WHERE id = %s", (order, done["photo"]["id"]))
    scan(conn, done["id"])  # what the worker does: approval needs a clean malware scan
    uploads.approve_photo(conn, admin, done["photo"]["id"])  # so listing screens have something to show


AMENITY_POOL = ["washing_machine", "housekeeping", "power_backup", "ro_water", "hot_water", "cctv",
                "biometric_entry", "study_table", "wardrobe", "two_wheeler_parking", "lift", "gym", "tv_lounge",
                "fridge", "security_guard", "laundry_service"]
RULE_POOL = ["no_cooking_in_rooms", "no_smoking", "no_alcohol", "id_required", "no_overnight_guests", "no_pets"]
DISHES = {
    "breakfast": ["Idli, chutney", "Upma", "Poha", "Dosa, sambar", "Puri, aloo", "Pongal", "Bread, omelette"],
    "lunch": ["Rice, dal, curry, curd", "Rice, sambar, fry", "Chapati, rajma, rice", "Veg pulao, raita",
              "Rice, rasam, dal", "Chicken / veg biryani", "Curd rice, pickle"],
    "dinner": ["Chapati, paneer curry", "Rice, egg curry / veg", "Chapati, dal", "Fried rice, manchurian",
               "Rice, tomato dal", "Chapati, mixed veg", "Dosa, chutney"],
}
# Veg-only kitchens (migration 037: a veg-only menu has no meat, fish or egg).
VEG_DISHES = {
    "breakfast": [d if d != "Bread, omelette" else "Bread, butter, banana" for d in DISHES["breakfast"]],
    "lunch": [d if d != "Chicken / veg biryani" else "Veg biryani, raita" for d in DISHES["lunch"]],
    "dinner": [d if d != "Rice, egg curry / veg" else "Rice, mixed veg curry" for d in DISHES["dinner"]],
}
DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
# A one-page PDF standing in for licences in demo data (the pipeline keeps PDFs as uploaded).
DEMO_PDF = (b"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>"
            b"endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n")


KIND_TEXT = {"pg": "paying guest accommodation", "hostel": "hostel", "coliving": "co-living space",
             "student_housing": "student residence"}
WHO_TEXT = {"girls": "women", "boys": "men", "coed": "men and women"}


def describe(name: str, kind: str, policy: str, locality: str, city: str, food: bool, warden: bool) -> str:
    """A short, realistic listing description (fictional place; owners write their own in the listing editor)."""
    return (f"{name} is {KIND_TEXT[kind]} for {WHO_TEXT[policy]} in {locality}, {city}. Rooms are cleaned daily and "
            f"have a study table and a wardrobe for each resident. "
            + ("Home-style meals are served daily. " if food else "There is a shared kitchen with a fridge. ")
            + ("The warden lives on site." if warden else "A caretaker is at the gate every evening."))


def listing_content(i: int, name: str, kind: str, food: bool, owner_name: str, policy: str = "coed",
                    locality: str = "", city: str = "") -> dict:
    """Demo listing text and facts (seed only; real owners fill these in the listing editor)."""
    meals = ["breakfast", "lunch", "dinner"] if food and i % 4 else (["breakfast", "dinner"] if food else [])
    veg_only = food and i % 5 == 3
    dishes = VEG_DISHES if veg_only else DISHES
    warden = kind != "coliving" and i % 6 != 5
    # Electricity: co-living is metered (₹9 a unit), some PGs charge a fixed ₹500 a month, the rest include it.
    electricity = "metered" if kind == "coliving" else ("fixed" if kind == "pg" and i % 3 == 0 else "included")
    return {
        "kind": kind,
        "description": describe(name, kind, policy, locality, city, food, warden),
        "warden_on_site": warden,
        "electricity": electricity,
        "electricity_fixed_paise": 50000 if electricity == "fixed" else None,
        "electricity_unit_paise": 900 if electricity == "metered" else None,
        "visitors_from": "10:00",
        "amenities": ["wifi", *rng.sample(AMENITY_POOL, k=rng.randint(5, 10))],
        "meals": meals,
        "veg_only": veg_only,
        "food_menu": ({d: {m: dishes[m][(j + i) % 7] for m in meals} for j, d in enumerate(DAYS)} if meals else None),
        "house_rules": rng.sample(RULE_POOL, k=4),
        "gate_closes_at": "22:30" if i % 2 else "23:00",
        "visitors_until": "20:00",
        "notice_days": 30,
        "operating_since": 2014 + i % 9,
        "manager_display_name": owner_name,
        "rent_includes": (["food"] if food else []) + ["wifi", "housekeeping", "water"],
    }


def upload_private(conn, owner: CurrentUser, purpose: str, content_type: str, data: bytes, property_id) -> object:
    """Real upload path for private files (compliance documents, CCTV photos)."""
    ticket = uploads.create_upload(conn, owner, purpose=purpose, content_type=content_type, size_bytes=len(data),
                                   property_id=property_id)
    httpx2.put(ticket["url"], content=data, headers=ticket["headers"], timeout=30).raise_for_status()
    uploads.complete_upload(conn, owner, ticket["upload_id"])
    scan(conn, ticket["upload_id"])
    return ticket["upload_id"]


def scan(conn, upload_id, wait_seconds: int = 180) -> None:
    """The worker's malware scan, run inline so the demo files are viewable at once. On QA the verdict is the tag
    GuardDuty writes a few seconds after the object lands, so wait for it (the worker would pick it up anyway)."""
    row = conn.execute("SELECT * FROM uploads WHERE id = %s FOR UPDATE", (upload_id,)).fetchone()
    scanner, deadline = scanning.build_scanner(), time.monotonic() + wait_seconds
    while scanning.scan_upload(conn, scanner, row) == "waiting" and time.monotonic() < deadline:
        time.sleep(2)


def make_verified(conn, owner: CurrentUser, admin: CurrentUser, property_id, food: bool, n: int,
                  police: bool = True) -> None:
    """Documents verified by the admin, a CCTV check from today and (with `police`) every resident's police
    verification done: the listing shows "Verified" (the Safe Stay badge, migration 037)."""
    if police:
        conn.execute(
            """UPDATE residents SET police_verification = 'verified'
               WHERE id IN (SELECT s.resident_id FROM stays s JOIN beds b ON b.id = s.bed_id
                            JOIN rooms r ON r.id = b.room_id WHERE r.property_id = %s)""", (property_id,))
    docs = ["police_registration", "trade_licence", "fire_noc", "building_approval"] + (["fssai"] if food else [])
    for doc in docs:
        upload_id = upload_private(conn, owner, "compliance_doc", "application/pdf", DEMO_PDF, property_id)
        conn.execute(
            """INSERT INTO compliance_documents (property_id, doc_type, doc_number, issued_on, expires_on, upload_id,
                                                 verified_by, verified_at)
               VALUES (%s, %s, %s, current_date - 200, current_date + %s, %s, %s, now())""",
            (property_id, doc, f"DEMO-{doc[:3].upper()}-{n:03d}", 120 + 60 * n % 300, upload_id, admin.id))
    jpeg = (PHOTOS_DIR / "desk-laptop.jpg").read_bytes()
    upload_id = upload_private(conn, owner, "cctv_photo", "image/jpeg", jpeg, property_id)
    conn.execute("INSERT INTO cctv_checks (property_id, cameras_total, cameras_working, upload_id) "
                 "VALUES (%s, 6, 6, %s)", (property_id, upload_id))


# Demo people who can log in with phone OTP (fictional numbers). Grants: (role, operator index | None).
DEMO_USERS = [
    ("+919000019999", "Demo Admin", "en", [("platform_admin", None)], "admin console (OTP + TOTP)"),
    ("+919000019998", "Demo Warden", "te", [("warden", 0)], "web /owner as warden of Sri Sai Hostels"),
    ("+919000019991", "Demo Warden 2", "en", [("warden", 5)],
     "web /owner as warden of Scholar Residences (plan limit reached: adding beds is refused)"),
    ("+919000019997", "Demo Tenant", "en", [("tenant", None)], "web or mobile as a tenant"),
    ("+919000019994", "Demo Support", "en", [("support", None)], "admin console as support (OTP + TOTP)"),
    ("+919000019993", "Demo Finance", "en", [("finance", None)], "admin console as finance (OTP + TOTP)"),
    ("+919000019992", "Ramu", "te", [("staff", 0)],
     "web /owner and the app as staff of Sri Sai Hostels (cleaner at Ashoka Men's PG): tasks and complaints "
     "assigned to him, Submit expense"),
]


def demo_email(phone: str) -> str:
    """+919000010001 -> demo9000010001@example.com (packages/e2e/stack.ts emailFor follows the same rule)."""
    return f"demo{phone.removeprefix('+91')}@example.com"


_demo_hash: list[str | None] = []


def demo_password_hash() -> str | None:
    """One argon2id hash of SEED_DEMO_PASSWORD for every demo account (hashing once keeps the seed fast)."""
    if not _demo_hash:
        password = os.environ.get("SEED_DEMO_PASSWORD") or None
        _demo_hash.append(passwords.hash_password(password) if password else None)
    return _demo_hash[0]


def make_user(conn, phone: str, name: str, language: str, grants: list[tuple[str, object]]) -> object:
    # Every demo account has a verified email (its login; requests and listings need it verified) and a verified
    # mobile (so mobile login works too when MOBILE_LOGIN_ENABLED is on).
    uid = conn.execute(
        """INSERT INTO users (phone, phone_verified_at, name, language, email, email_verified_at, password_hash,
                              password_changed_at, terms_version, terms_accepted_at, privacy_version,
                              privacy_accepted_at)
           VALUES (%s, now(), %s, %s, %s, now(), %s, CASE WHEN %s THEN now() END, %s, now(), %s, now())
           RETURNING id""",
        (phone, name, language, demo_email(phone), demo_password_hash(), demo_password_hash() is not None,
         settings.terms_version, settings.privacy_notice_version)).fetchone()["id"]
    for role, operator_id in grants:
        conn.execute("INSERT INTO role_grants (user_id, role, operator_id) VALUES (%s, %s, %s)",
                     (uid, role, operator_id))
    return uid


def seed_upi_id(conn: psycopg.Connection, owner: dict, admin_id) -> None:
    """Sri Sai Hostels (Ramesh K.) takes Pay by UPI: an active UPI ID that is obviously fake (no real UPI app has the
    handle @nivasgo), checked by the demo admin, and booking amounts by UPI allowed (a new owner has no track record),
    with both ways to pay switched on."""
    row = upi_ids.add(conn, owner["operator_id"], None, "ramesh.demo@nivasgo", "Ramesh Kumar", owner["user_id"])
    upi_ids.mark_matches(conn, row["id"], admin_id)
    conn.execute(
        """UPDATE operators SET booking_upi_allowed_by = %s, booking_upi_allowed_at = now(),
               booking_upi_allowed_reason = 'Demo data: booking amounts by UPI allowed' WHERE id = %s""",
        (admin_id, owner["operator_id"]))
    # The owner's own switch: Pay by UPI and Pay online both on for booking amounts and rent.
    for purpose in ("booking_amount", "rent"):
        conn.execute(
            """INSERT INTO operator_payment_settings (operator_id, purpose, upi_enabled, online_enabled, updated_by)
               VALUES (%s, %s, true, true, %s)""", (owner["operator_id"], purpose, owner["user_id"]))


def seed(conn: psycopg.Connection, with_photos: bool) -> list[str]:
    logins: list[str] = []
    owners = []
    for o in OPERATORS:
        op = conn.execute("INSERT INTO operators (name, phone, language) VALUES (%s,%s,%s) RETURNING id",
                          (o["name"], o["phone"], o["language"])).fetchone()["id"]
        uid = make_user(conn, o["phone"], o["owner"], o["language"], [("owner", op)])
        logins.append(f"{demo_email(o['phone'])}  owner of {o['name']} (web /owner, mobile owner mode)")
        owners.append({"operator_id": op, "user_id": uid})
    for phone, name, language, grants, where in DEMO_USERS:
        make_user(conn, phone, name, language,
                  [(role, owners[i]["operator_id"] if i is not None else None) for role, i in grants])
        logins.append(f"{demo_email(phone)}  {name}: {where}")
    admin = acting_as(conn, conn.execute("SELECT id FROM users WHERE phone = '+919000019999'").fetchone()["id"])
    seed_upi_id(conn, owners[0], admin.id)

    phone_seq = 20000
    covers_used: dict[str, int] = {}
    for i, (oi, name, kind, policy, locality, city, lat, lng, food, base) in enumerate(PROPERTIES):
        owner = owners[oi]
        prop = conn.execute(
            # A fixed slug (name + locality, not the random id): after a re-seed the web's cached search and
            # listing pages still link to pages that exist (walk follow-up 9).
            """INSERT INTO properties (operator_id, name, gender_policy, address, locality, city,
                                      location, food_included, slug)
               VALUES (%s,%s,%s,%s,%s,%s, ST_SetSRID(ST_MakePoint(%s,%s),4326)::geography, %s,
                       slugify(%s || '-' || %s) || '-' || substr(md5(%s || '-' || %s), 1, 5)) RETURNING id""",
            (owner["operator_id"], name, policy, f"Plot {10 + i}, Demo Street (fictional)", locality, city,
             lng, lat, food, name, locality, name, locality)).fetchone()["id"]
        content = listing_content(i, name, kind, food, OPERATORS[oi]["owner"], policy, locality, city)
        conn.execute(
            """UPDATE properties SET kind = %(kind)s, description = %(description)s, amenities = %(amenities)s,
                   meals = %(meals)s, veg_only = %(veg_only)s, food_menu = %(food_menu)s,
                   house_rules = %(house_rules)s, gate_closes_at = %(gate_closes_at)s,
                   visitors_until = %(visitors_until)s, notice_days = %(notice_days)s,
                   operating_since = %(operating_since)s, manager_display_name = %(manager_display_name)s,
                   rent_includes = %(rent_includes)s, warden_on_site = %(warden_on_site)s,
                   electricity = %(electricity)s, electricity_fixed_paise = %(electricity_fixed_paise)s,
                   electricity_unit_paise = %(electricity_unit_paise)s, visitors_from = %(visitors_from)s
               WHERE id = %(id)s""", content | {"id": prop, "food_menu": Jsonb(content["food_menu"])
                                                 if content["food_menu"] else None})

        beds = []
        for label, floor, sharing, ac, bath, rent in rooms_for(i, kind, base):
            room = conn.execute(
                """INSERT INTO rooms (property_id, floor, label, sharing, ac, attached_bath, monthly_rent_paise)
                   VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                (prop, floor, label, sharing, ac, bath, rent * 100)).fetchone()["id"]
            for b in range(sharing):
                bed = conn.execute("INSERT INTO beds (room_id, label) VALUES (%s,%s) RETURNING id",
                                   (room, chr(65 + b))).fetchone()["id"]
                beds.append((bed, rent * 100))

        # Fill roughly 60-80% of beds with fake residents. Availability is whatever is left.
        stale = name == STALE  # no activity in 15+ days -> out of search (VACANCY_HIDE_DAYS)
        occupied = rng.sample(beds, k=max(1, int(len(beds) * rng.uniform(0.6, 0.8))))
        for n_stay, (bed, rent) in enumerate(occupied):
            phone_seq += 1
            female = policy == "girls" or (policy == "coed" and rng.random() < 0.5)
            first = rng.choice(FEMALE if female else MALE)
            occupation, employer = rng.choice(WORK)
            res = conn.execute(
                """INSERT INTO residents (operator_id, full_name, phone, gender, id_type, id_masked,
                       permanent_address, occupation, employer_or_institute, emergency_contact_name,
                       emergency_contact_phone, consent_version, consent_at)
                   VALUES (%s,%s,%s,%s,'aadhaar',%s,%s,%s,%s,%s,%s,%s, now()) RETURNING id""",
                (owner["operator_id"], f"{first} {rng.choice(SURNAMES)}", f"+9190000{phone_seq:05d}",
                 "female" if female else "male", f"XXXX-XXXX-{rng.randint(1000, 9999)}",
                 "Demo address (fictional)", occupation, employer, "Demo Contact",
                 f"+9190001{phone_seq:05d}", settings.privacy_notice_version)).fetchone()["id"]
            days_ago = rng.randint(15, 400)
            stay = conn.execute(
                """INSERT INTO stays (bed_id, resident_id, move_in_date, rent_paise, deposit_paise,
                                      created_by, created_at)
                   VALUES (%s, %s, (now() AT TIME ZONE 'Asia/Kolkata')::date - %s, %s, %s, %s,
                           now() - make_interval(days => %s)) RETURNING id, move_in_date""",
                (bed, res, days_ago, rent, rent, owner["user_id"], days_ago if stale else 0)).fetchone()
            # The deposit (the room's: one month's rent) received at move-in, in the rent ledger, so Residents and
            # Deposits held show what is held (follow-up 8). Ashoka Men's PG gets its own in seed_money_book.
            if name != BOOK_PROPERTY:
                conn.execute(
                    """INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, method, created_by, created_at)
                       VALUES (%s, 'deposit_received', %s, %s, %s,
                               (%s::date + time '11:00') AT TIME ZONE 'Asia/Kolkata')""",
                    (stay["id"], rent, "cash" if n_stay % 3 == 0 else "upi", owner["user_id"],
                     stay["move_in_date"]))
            if n_stay == 0 and i % 2 == 0:  # one resident on notice: that bed shows "from <date>"
                conn.execute("UPDATE stays SET notice_given_on = (now() AT TIME ZONE 'Asia/Kolkata')::date - 10 "
                             "WHERE resident_id = %s", (res,))

        if not stale:
            ago = timedelta(hours=rng.randint(1, 60))
            conn.execute("""INSERT INTO vacancy_confirmations (property_id, via, confirmed_by, confirmed_at)
                            VALUES (%s, 'web', %s, now() - %s)""",
                         (prop, owner["user_id"],
                          # Sri Sai Ladies Hostel: confirmed minutes ago, so it says "Beds updated today" at any
                          # hour in IST (e2e listing-page.spec); the others 1-60 hours ago.
                          timedelta(minutes=5) if name == "Sri Sai Ladies Hostel" else ago))

        if with_photos and i % 3 != 2:
            # Sri Sai Ladies Hostel keeps its residents' police verification "Not started": documents and CCTV
            # are in order, and the badge says why it is not active (owner dashboard, compliance page).
            make_verified(conn, acting_as(conn, owner["user_id"]), admin, prop, food, i,
                          police=name != "Sri Sai Ladies Hostel")

        if with_photos:
            rooms = ROOMS_BY_KIND[kind]
            # The cover is different on every listing: the kind's room photos in turn, and once they are all used
            # the same photos again, mirrored / cropped / tinted (cover_variant): no two listings share a cover.
            seen = covers_used.get(kind, 0)
            covers_used[kind] = seen + 1
            cover_file, cover_v = rooms[seen % len(rooms)], seen // len(rooms)
            second = rooms[(seen + 1) % len(rooms)]
            photos = [(cover_file, "room", cover_v), (BUILDINGS[i % len(BUILDINGS)], "building", 0),
                      (second, "room", cover_v + 1 if second == cover_file else cover_v),
                      (FOOD[i % len(FOOD)], "food", 0)]
            # Demo listings get 3-4 photos, far below the 20 a property may have (migration 065 refuses the 21st).
            assert len(photos) <= uploads.LISTING_PHOTO_LIMIT
            for order, (file, label, variant) in enumerate(photos if food else photos[:3]):
                upload_demo_photo(conn, acting_as(conn, owner["user_id"]), admin, prop, file, label, order, variant)

    # The demo tenant has one visit request and one request to book waiting at Sri Sai Ladies Hostel,
    # so the owner's inbox (web /owner/requests, WhatsApp) has something to answer.
    tenant = acting_as(conn, conn.execute("SELECT id FROM users WHERE phone = '+919000019997'").fetchone()["id"])
    first = conn.execute("SELECT id FROM properties WHERE name = 'Sri Sai Ladies Hostel'").fetchone()["id"]
    slot = requests.visit_slots(conn, first)[2]
    requests.request_visit(conn, tenant, requests.VisitRequest(first, slot, "in_person", "Coming with my mother"))
    room = conn.execute("""SELECT sharing, ac, attached_bath FROM bed_availability WHERE property_id = %s
                           AND status = 'available' LIMIT 1""", (first,)).fetchone()
    requests.request_booking(conn, tenant, requests.BookingRequest(
        first, room["sharing"], room["ac"], room["attached_bath"],
        (now_ist() + timedelta(days=6)).date(), 6, None, "IT employee", "Infosys", "Demo Tenant"))

    seed_reviews(conn, rng)
    seed_money_book(conn)
    seed_staff(conn, with_photos)
    seed_tasks(conn, owners[0]["user_id"])
    resident_phone = seed_complaints(conn)
    seed_cash_counts(conn)  # last: the book is complete, so each count's "book says" is right
    seed_meter_readings(conn)
    if resident_phone:
        logins.append(f"{resident_phone}  Demo Resident (tenant)  web /complaints or the app: lives at Ashoka Men's PG")

    # Authority access (docs/adr/0023): a fictional police organisation covering three localities, one officer
    # (authority portal in the admin console) and a second platform admin, since approval needs two.
    org = conn.execute(
        """INSERT INTO authority_orgs (name, kind, jurisdiction, city_slug)
           VALUES ('Demo Police Station (fictional)', 'police', 'Gachibowli Zone', 'hyderabad') RETURNING id"""
    ).fetchone()["id"]
    conn.execute("""INSERT INTO authority_jurisdictions (org_id, locality_id)
                    SELECT %s, id FROM localities
                    WHERE city_slug = 'hyderabad' AND slug IN ('gachibowli', 'madhapur', 'kondapur')""", (org,))
    officer = make_user(conn, "+919000019996", "Demo Inspector", "en", [])
    # Officers need a verified government email and a note on how we verified them (fictional address).
    conn.execute("UPDATE users SET email = 'inspector@demo-police.example.gov.in', email_verified_at = now() "
                 "WHERE id = %s", (officer,))
    conn.execute("""INSERT INTO role_grants (user_id, role, authority_org_id, verification_note)
                    VALUES (%s, 'authority_user', %s, 'Demo data: no real verification')""", (officer, org))
    make_user(conn, "+919000019995", "Demo Admin 2", "en", [("platform_admin", None)])
    logins += ["inspector@demo-police.example.gov.in  Demo Inspector: admin console, authority portal (TOTP)",
               f"{demo_email('+919000019995')}  Demo Admin 2: admin console; the second approval for authority "
               "requests"]
    seed_plan_limits(conn, owners)
    return logins


def seed_plan_limits(conn: psycopg.Connection, owners: list[dict]) -> None:
    """Plan limits (docs/adr/0031 §11). Every demo owner is on Free with more than it allows. Sri Sai Hostels gets
    a 30-day notice starting today (the banner on Today and Plan & billing; e2e flows still add rooms and staff
    there: with the demo warden and Ramu it is over the team limit too).
    Scholar Residences gets one that ended 10 days ago, so adding beds beyond the limit is refused (its demo warden
    is +919000019991). The other owners get theirs from the worker's billing job (or their first addition)."""
    today = now_ist().date()
    for oi, started in ((0, today), (5, today - timedelta(days=plan_limits.NOTICE_DAYS + 10))):
        plan_limits.sync(conn, owners[oi]["operator_id"], started)


DEMO_REVIEWS = [
    (5, 5, 4, 5, 4, "Clean rooms and the warden is strict about gate time. Sunday biryani is good. (demo review)"),
    (4, 4, 3, 4, 4, "Good Wi-Fi and quiet floors for studying. Water was short for a week in summer. (demo review)"),
    (5, 4, 4, 5, 5, "Safe area, CCTV at the gate and the owner fixes things quickly. (demo review)"),
    (4, 3, 4, 4, 3, "Rooms are small but the food is like home. Laundry could be faster. (demo review)"),
]


def seed_reviews(conn: psycopg.Connection, rng: random.Random) -> None:
    """Published demo reviews from residents who stayed 30+ days (each gets a demo tenant account),
    one owner reply per listing. Text is marked "(demo review)"; the seed never runs in production."""
    props = conn.execute("SELECT id, food_included, operator_id FROM properties WHERE listed ORDER BY name").fetchall()
    for n, prop in enumerate(props):
        stays = conn.execute(
            """SELECT s.id, s.move_in_date, res.full_name, res.phone, res.occupation FROM stays s
               JOIN residents res ON res.id = s.resident_id JOIN beds b ON b.id = s.bed_id
               JOIN rooms r ON r.id = b.room_id
               WHERE r.property_id = %s AND s.move_in_date <= current_date - 30 ORDER BY s.move_in_date LIMIT %s""",
            (prop["id"], 1 + n % 4)).fetchall()
        for k, st in enumerate(stays):
            first = st["full_name"].split(" ")[0]
            uid = make_user(conn, st["phone"], st["full_name"], "en", [("tenant", None)])
            safety, clean, food, owner, value, text = DEMO_REVIEWS[(n + k) % len(DEMO_REVIEWS)]
            months = max(1, (now_ist().date() - st["move_in_date"]).days // 30)
            conn.execute(
                """INSERT INTO reviews (stay_id, property_id, author_user_id, safety, cleanliness, food, owner_warden,
                       value, body, author_display, stayed_months, status, moderated_at, created_at)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'published', now(), now() - make_interval(days => %s))""",
                (st["id"], prop["id"], uid, safety, clean, food if prop["food_included"] else None, owner, value,
                 text, f"{first} · {st['occupation']}" if st["occupation"] else first, months, rng.randint(2, 90)))
        if stays:
            conn.execute("""UPDATE reviews SET owner_reply = 'Thank you for staying with us. (demo reply)',
                                  owner_reply_at = now() WHERE id = (SELECT id FROM reviews WHERE property_id = %s
                                  ORDER BY created_at LIMIT 1)""", (prop["id"],))


# Tasks at Ashoka Men's PG (docs/adr/0032 §3): (title, days from today, assignee, repeat, done).
DEMO_TASKS = [
    ("Fix the geyser on the first floor", 0, "warden", "none", False),
    ("Buy cleaning supplies", -2, "owner", "none", False),
    ("Repaint the common room", 6, "owner", "none", False),
    ("Get the gas cylinder refilled", -1, "warden", "none", True),
    ("Check the water purifier filter", 3, "warden", "weekly", False),
    ("Sweep the terrace and the stairs", 0, "staff", "daily", False),
    ("Clean the overhead water tank", 2, "staff", "none", False),
]


def seed_tasks(conn: psycopg.Connection, owner_id) -> None:
    """Ashoka Men's PG: typed tasks for the owner and the demo warden (open, overdue, upcoming, done), the
    starter "Confirm beds today" done by the warden, and the system tasks the worker would open."""
    prop = conn.execute("SELECT id FROM properties WHERE name = 'Ashoka Men''s PG'").fetchone()["id"]
    warden = conn.execute("SELECT id FROM users WHERE phone = '+919000019998'").fetchone()["id"]
    staff = conn.execute("SELECT id FROM users WHERE phone = '+919000019992'").fetchone()["id"]
    who = {"owner": owner_id, "warden": warden, "staff": staff}
    today = tasks.today_ist()
    for title, days, assignee, repeat, done in DEMO_TASKS:
        row = conn.execute(
            """INSERT INTO tasks (property_id, title, due_on, assignee_id, repeat, created_by)
               VALUES (%s, %s, %s, %s, %s, %s) RETURNING *""",
            (prop, title, today + timedelta(days=days), who[assignee], repeat, owner_id)).fetchone()
        if done:
            tasks.complete(conn, row, who[assignee], today)
    beds = conn.execute("SELECT * FROM tasks WHERE property_id = %s AND title_key = 'confirm_beds'",
                        (prop,)).fetchone()
    conn.execute("UPDATE tasks SET assignee_id = %s WHERE id = %s", (warden, beds["id"]))
    tasks.complete(conn, beds | {"assignee_id": warden}, warden, today)
    tasks.sync_system_tasks(conn)



# Complaints at Ashoka Men's PG (docs/adr/0032 §4), in every state: (category, description, days ago raised,
# final status, assignee role, timeline [(status, days ago, by role, note)]). The demo resident has the open
# one (raised in the app) and the resolved one (written down by the warden), so Reopen shows.
DEMO_COMPLAINTS = [
    ("plumbing", "The bathroom tap on the first floor keeps dripping all night.", 3, "open", None,
     []),
    ("electricity", "The tube light in the room flickers and goes off in the evening.", 2, "assigned", "warden",
     [("assigned", 2, "owner", "The warden will check it today.")]),
    ("internet", "Wi-Fi drops every few minutes on the second floor.", 5, "in_progress", "warden",
     [("assigned", 4, "owner", None), ("in_progress", 1, "warden", "Called the ACT technician; visit tomorrow.")]),
    ("furniture", "The cupboard door hinge is broken and the door won't close.", 6, "resolved", "warden",
     [("assigned", 6, "owner", None), ("resolved", 1, "warden", "New hinge fitted.")]),
    ("cleaning", "The second-floor corridor was not swept for two days.", 1, "assigned", "staff",
     [("assigned", 1, "owner", "Ramu, please sweep it today.")]),
    ("water", "No hot water in the morning for two days.", 12, "closed", "warden",
     [("assigned", 12, "owner", None), ("resolved", 10, "warden", "Geyser element replaced."),
      ("closed", 9, "owner", None)]),
]


def seed_complaints(conn: psycopg.Connection) -> str | None:
    """Ashoka Men's PG: complaints open, assigned, in progress, resolved and closed, with their timelines and one
    repair cost in the money book. The first resident there gets a login (Demo Resident) to raise and follow
    complaints; returns that phone."""
    prop = conn.execute("SELECT id, operator_id FROM properties WHERE name = 'Ashoka Men''s PG'").fetchone()
    if not prop:
        return None
    stays = conn.execute(
        """SELECT s.id, res.phone FROM stays s JOIN residents res ON res.id = s.resident_id
           JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
           WHERE r.property_id = %s AND s.move_out_date IS NULL ORDER BY r.label, b.label""",
        (prop["id"],)).fetchall()
    owner = conn.execute("""SELECT user_id FROM role_grants WHERE operator_id = %s AND role = 'owner'
                            AND revoked_at IS NULL ORDER BY granted_at LIMIT 1""",
                         (prop["operator_id"],)).fetchone()["user_id"]
    warden = conn.execute("SELECT id FROM users WHERE phone = '+919000019998'").fetchone()["id"]
    resident_phone = stays[0]["phone"]
    resident_user = make_user(conn, resident_phone, "Demo Resident", "en", [("tenant", None)])
    staff = conn.execute("SELECT id FROM users WHERE phone = '+919000019992'").fetchone()["id"]
    who = {"owner": owner, "warden": warden, "resident": resident_user, "staff": staff}
    now = datetime.now(UTC)
    today = tasks.today_ist()
    for n, (category, text, days, status, assignee, timeline) in enumerate(DEMO_COMPLAINTS):
        stay = stays[0] if n in (0, 3) else stays[n % len(stays)]  # the demo resident's: open and resolved
        by_resident = n == 0
        raised_at = now - timedelta(days=days, hours=3)
        resolved = next((now - timedelta(days=d) for s, d, _, _ in timeline if s == "resolved"), None)
        closed = next((now - timedelta(days=d) for s, d, _, _ in timeline if s == "closed"), None)
        cid = conn.execute(
            """INSERT INTO complaints (property_id, stay_id, category, description, status, assignee_id, raised_by,
                                       raised_via, resolved_at, closed_at, created_at, updated_at)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id, ref""",
            (prop["id"], stay["id"], category, text, status, who.get(assignee), resident_user if by_resident
             else warden, "resident" if by_resident else "owner", resolved, closed, raised_at,
             now)).fetchone()
        conn.execute("""INSERT INTO complaint_events (complaint_id, status, by_user, by_role, at)
                        VALUES (%s, 'open', %s, %s, %s)""",
                     (cid["id"], resident_user if by_resident else warden, "resident" if by_resident else "warden",
                      raised_at))
        for s, d, role, note in timeline:
            conn.execute("""INSERT INTO complaint_events (complaint_id, status, note, by_user, by_role, at)
                            VALUES (%s, %s, %s, %s, %s, %s)""",
                         (cid["id"], s, note, who[role], role, now - timedelta(days=d)))
        if status == "closed":  # what the geyser repair cost, in Income & expenses
            repairs = conn.execute("SELECT id FROM book_categories WHERE operator_id IS NULL AND key = 'repairs'"
                                   ).fetchone()
            conn.execute(
                """INSERT INTO book_entries (operator_id, property_id, direction, amount_paise, method, category_id,
                                             entry_date, vendor, note, complaint_id, created_by, created_at)
                   VALUES (%s, %s, 'out', 85000, 'cash', %s, %s, 'Venkat Electricals', %s, %s, %s, %s)""",
                (prop["operator_id"], prop["id"], repairs["id"], today - timedelta(days=10),
                 f"{cid['ref']}: Water", cid["id"], owner, now - timedelta(days=10)))
    return resident_phone

# Income & expenses (docs/adr/0032) for Ashoka Men's PG: the last ~5 weeks of rent and deposits in the rent ledger
# (the book reads them, never copies), everyday expenses and a few incomes, recurring bills (salaries on the 1st,
# lease on the 5th, internet on the 10th, a weekly water tanker) with their bills paid or still open, opening
# balances, cash counts and one reversed entry. Fictional amounts; deterministic (seeded random).
BOOK_PROPERTY = "Ashoka Men's PG"
BOOK_RECURRING = [  # category, amount (rupees), method, vendor, monthly day or None, weekly ISO day or None
    ("lease", 15000, "bank", "Building owner (lease)", 5, None),
    ("internet", 1999, "upi", "ACT Fibernet", 10, None),
    ("water", 900, "cash", "Sai Ganesh water tanker", None, 6),
]
BOOK_EXPENSES = [  # days ago, category, rupees, method, vendor, note
    (33, "groceries", 2590, "cash", "Rythu Bazaar", "Vegetables for the week"),
    (31, "gas", 1105, "cash", "HP Gas", "Commercial cylinder"),
    (30, "groceries", 1700, "upi", "Ratnadeep Supermarket", "Rice 50 kg, dal, oil"),
    (27, "groceries", 1250, "cash", "Rythu Bazaar", "Vegetables"),
    (26, "repairs", 2300, "cash", "Ravi Plumbing", "Leaking tap, room 204"),
    (24, "groceries", 2350, "upi", "Ratnadeep Supermarket", "Monthly provisions"),
    (22, "cleaning", 850, "cash", "Sri Lakshmi Stores", "Phenyl, brooms, bin bags"),
    (20, "groceries", 1180, "cash", "Rythu Bazaar", "Vegetables and eggs"),
    (18, "electricity", 6450, "upi", "TGSPDCL", "November bill"),
    (17, "gas", 1105, "cash", "HP Gas", "Commercial cylinder"),
    (15, "groceries", 1340, "cash", "Rythu Bazaar", "Vegetables"),
    (13, "groceries", 1760, "upi", "Ratnadeep Supermarket", "Atta, sugar, tea powder"),
    (11, "repairs", 1250, "cash", "Venkat Electricals", "Tube lights, 2nd floor"),
    (9, "groceries", 1110, "cash", "Rythu Bazaar", "Vegetables and fruit"),
    (7, "taxes", 2500, "bank", "GHMC", "Trade licence renewal fee"),
    (6, "groceries", 2050, "upi", "Ratnadeep Supermarket", "Monthly provisions"),
    (4, "groceries", 1220, "cash", "Rythu Bazaar", "Vegetables"),
    (3, "gas", 1105, "cash", "HP Gas", "Commercial cylinder"),
    (2, "cleaning", 620, "cash", "Sri Lakshmi Stores", "Detergent"),
    (1, "groceries", 1160, "cash", "Rythu Bazaar", "Vegetables and eggs"),
    (0, "groceries", 740, "cash", "Rythu Bazaar", "Milk and curd"),
]
BOOK_INCOMES = [  # days ago, category, rupees, method, from, note
    (29, "laundry", 1200, "cash", "Residents", "Ironing, November week 1"),
    (21, "parking", 500, "upi", "Room 103", "Bike parking, November"),
    (16, "extra_electricity", 2400, "upi", "AC room 201", "AC units above the limit"),
    (12, "guest_food", 600, "cash", "Guests of room 105", "Lunch for 4 guests"),
    (8, "laundry", 1350, "cash", "Residents", "Ironing"),
    (1, "laundry", 900, "cash", "Residents", "Ironing"),
]


def seed_money_book(conn: psycopg.Connection) -> None:
    from datetime import date, datetime, time
    from zoneinfo import ZoneInfo

    from app import book

    ist = ZoneInfo("Asia/Kolkata")
    r = random.Random(20261205)
    today = book.today_ist()
    prop = conn.execute("SELECT id, operator_id FROM properties WHERE name = %s", (BOOK_PROPERTY,)).fetchone()
    if not prop:
        return
    owner = conn.execute("""SELECT user_id FROM role_grants WHERE operator_id = %s AND role = 'owner'
                            ORDER BY granted_at LIMIT 1""", (prop["operator_id"],)).fetchone()["user_id"]
    cats = {c["key"]: c["id"] for c in conn.execute(
        "SELECT key, id FROM book_categories WHERE operator_id IS NULL").fetchall()}

    now = datetime.now(ist) - timedelta(minutes=5)

    def at(d: date, hour: int) -> datetime:  # never in the future (today's rows are sorted by when they were added)
        return min(datetime.combine(d, time(hour, r.randint(0, 59)), ist), now)

    def add(d: date, direction: str, key: str, rupees: int, method: str, vendor: str | None, note: str | None,
            bill_id=None) -> dict:
        return conn.execute(
            """INSERT INTO book_entries (operator_id, property_id, direction, amount_paise, method, category_id,
                   entry_date, vendor, note, bill_id, created_by, created_at)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id, ref""",
            (prop["operator_id"], prop["id"], direction, rupees * 100, method, cats[key], d, vendor, note, bill_id,
             owner, at(d, r.randint(9, 20)))).fetchone()

    start = today - timedelta(days=40)
    for account, rupees in (("cash", 25000), ("bank", 60000)):
        conn.execute("""INSERT INTO book_openings (operator_id, property_id, account, amount_paise, as_of, created_by,
                            created_at) VALUES (%s, %s, %s, %s, %s, %s, %s)""",
                     (prop["operator_id"], prop["id"], account, rupees * 100, start, owner, at(start, 8)))

    # Rent ledger: deposits at move-in; last month's and this month's rent (most paid, a few still pending).
    stays = conn.execute(
        """SELECT s.id, s.rent_paise, s.deposit_paise, s.move_in_date FROM stays s JOIN beds b ON b.id = s.bed_id
           JOIN rooms rm ON rm.id = b.room_id WHERE rm.property_id = %s AND s.move_out_date IS NULL
           ORDER BY s.move_in_date""", (prop["id"],)).fetchall()
    this_month = today.replace(day=1)
    last_month = (this_month - timedelta(days=1)).replace(day=1)
    for n, s in enumerate(stays):
        conn.execute("""INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, method, created_by, created_at)
                        VALUES (%s, 'deposit_received', %s, %s, %s, %s)""",
                     (s["id"], s["deposit_paise"], "cash" if n % 3 == 0 else "upi", owner,
                      at(s["move_in_date"], 11)))
        for period in (last_month, this_month):
            if s["move_in_date"] > period:
                continue
            conn.execute("""INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, period, created_by,
                                created_at) VALUES (%s, 'rent_due', %s, %s, %s, %s)""",
                         (s["id"], s["rent_paise"], period, owner, at(period, 6)))
            if period == this_month and n % 4 == 3:
                continue  # still pending this month
            paid_on = min(today, period + timedelta(days=r.randint(0, 6)))
            conn.execute("""INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, method, created_by,
                                created_at) VALUES (%s, 'payment', %s, %s, %s, %s)""",
                         (s["id"], s["rent_paise"], "cash" if n % 2 == 0 else "upi", owner, at(paid_on, 10)))

    # Recurring bills: each occurrence in the window is a bill; older ones were paid, the last two days' are open.
    for key, rupees, method, vendor, day, weekday in BOOK_RECURRING:
        rec = conn.execute(
            """INSERT INTO book_recurring (operator_id, property_id, category_id, amount_paise, method, vendor,
                   frequency, day_of_month, weekday, starts_on, created_by)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING *""",
            (prop["operator_id"], prop["id"], cats[key], rupees * 100, method, vendor,
             "monthly" if day else "weekly", day, weekday, start, owner)).fetchone()
        for back in range(40, -1, -1):
            d = today - timedelta(days=back)
            if not book.falls_on(rec, d):
                continue
            due = conn.execute("""INSERT INTO book_bills (recurring_id, operator_id, property_id, due_on, amount_paise)
                                  VALUES (%s, %s, %s, %s, %s) RETURNING id""",
                               (rec["id"], prop["operator_id"], prop["id"], d, rupees * 100)).fetchone()["id"]
            if back >= 2:
                add(d, "out", key, rupees, method, vendor, None, bill_id=due)
                conn.execute("UPDATE book_bills SET status = 'paid', done_by = %s, done_at = %s WHERE id = %s",
                             (owner, at(d, 21), due))

    for days, key, rupees, method, vendor, note in BOOK_EXPENSES:
        add(today - timedelta(days=days), "out", key, rupees, method, vendor, note)
    for days, key, rupees, method, vendor, note in BOOK_INCOMES:
        add(today - timedelta(days=days), "in", key, rupees, method, vendor, note)

    # A groceries bill typed twice, then reversed with the reason.
    twice = add(today - timedelta(days=5), "out", "groceries", 3060, "cash", "Rythu Bazaar", "Vegetables")
    conn.execute("""INSERT INTO book_entries (operator_id, property_id, kind, direction, amount_paise, method,
                        category_id, entry_date, reverses_id, reason, created_by)
                    SELECT operator_id, property_id, 'reversal', direction, amount_paise, method, category_id,
                           entry_date, id, 'Entered twice; the 4-day-old entry is the real one', %s
                    FROM book_entries WHERE id = %s""", (owner, twice["id"]))



def seed_cash_counts(conn: psycopg.Connection) -> None:
    """Ashoka Men's PG: cash counted most evenings this week, after every other entry is in (rent, expenses, salaries,
    Ramu's advance, claims, repairs), so each count's "book says" is the book at that moment (book_balance,
    migration 055) and the drawer mostly matches it."""
    from datetime import datetime, time
    from zoneinfo import ZoneInfo

    from app import book

    ist = ZoneInfo("Asia/Kolkata")
    prop = conn.execute("SELECT id, operator_id FROM properties WHERE name = %s", (BOOK_PROPERTY,)).fetchone()
    if not prop:
        return
    owner = conn.execute("""SELECT user_id FROM role_grants WHERE operator_id = %s AND role = 'owner'
                            ORDER BY granted_at LIMIT 1""", (prop["operator_id"],)).fetchone()["user_id"]
    today = book.today_ist()
    for back, diff in ((5, 0), (4, 0), (3, -200), (2, 0), (1, 50)):
        d = today - timedelta(days=back)
        when = datetime.combine(d, time(21, 30), ist)
        expected = book.cash_expected(conn, prop["id"], d, upto_at=when)
        conn.execute("""INSERT INTO cash_counts (operator_id, property_id, counted_on, counted_paise, expected_paise,
                            note, created_by, created_at) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""",
                     (prop["operator_id"], prop["id"], d, max(0, expected + diff * 100), expected,
                      "Short by ₹200: change given for the tanker" if diff < 0 else None, owner, when))


METER_PROPERTY = "Orchid House"  # co-living, metered at ₹9 a unit (listing_content)


def seed_meter_readings(conn: psycopg.Connection) -> None:
    """Meter readings (docs/adr/0038) at Orchid House: one meter per room. Every room with current residents was read
    on the 1st of each of the last three months (a starting reading, then two periods split among its residents by
    days present, so each meter has a usual figure); every other room also on the 1st of this month, so their Pending
    rent shows electricity. The rest are left for the owner to enter. One resident of the first room has their own
    meter from last month."""
    prop = conn.execute("SELECT id, operator_id FROM properties WHERE name = %s", (METER_PROPERTY,)).fetchone()
    if not prop:
        return
    owner = conn.execute("""SELECT user_id FROM role_grants WHERE operator_id = %s AND role = 'owner'
                            ORDER BY granted_at LIMIT 1""", (prop["operator_id"],)).fetchone()["user_id"]
    this_month = now_ist().date().replace(day=1)
    months = [this_month]
    for _ in range(3):
        months.insert(0, (months[0] - timedelta(days=1)).replace(day=1))
    rooms = conn.execute(
        """SELECT r.id, max(s.id::text) FILTER (WHERE s.move_in_date < %s) AS a_stay FROM rooms r
           JOIN beds b ON b.room_id = r.id JOIN stays s ON s.bed_id = b.id AND s.move_out_date IS NULL
           WHERE r.property_id = %s GROUP BY r.id, r.label ORDER BY r.label""", (months[2], prop["id"])).fetchall()
    for n, r in enumerate(rooms):
        if n == 0 and r["a_stay"]:
            conn.execute("INSERT INTO meter_readings (stay_id, read_on, reading, created_by) VALUES (%s, %s, 800, %s)",
                         (r["a_stay"], months[2], owner))
        reading = 3000 + 211 * n
        for k, month in enumerate(months):
            if k == 3 and n % 2:
                break  # this month left for the owner
            conn.execute("INSERT INTO meter_readings (room_id, read_on, reading, created_by) VALUES (%s, %s, %s, %s)",
                         (r["id"], month, reading, owner))
            reading += 90 + 7 * n + 5 * k


# Staff (docs/adr/0032 §2) at Ashoka Men's PG: a cook, a cleaner, the demo warden and a security guard, with last
# month's and this month's salary paid on the 1st, an advance to the cleaner partly held back from this month's
# salary, one approved expense claim (in the book) and one waiting for the owner. Fictional names and amounts.
STAFF = [  # name, job, monthly salary (rupees), joined (days ago), linked demo phone or None
    ("Lakshmi Devi", "cook", 9000, 400, None),
    ("Ramu", "cleaner", 6000, 210, "+919000019992"),
    ("Demo Warden", "warden", 8000, 300, "+919000019998"),
    ("Venkatesh", "security", 7000, 120, None),
]


def seed_staff(conn: psycopg.Connection, with_photos: bool = False) -> None:
    from datetime import datetime, time
    from zoneinfo import ZoneInfo

    from app import book

    ist = ZoneInfo("Asia/Kolkata")
    now = datetime.now(ist) - timedelta(minutes=5)
    today = book.today_ist()
    prop = conn.execute("SELECT id, operator_id FROM properties WHERE name = %s", (BOOK_PROPERTY,)).fetchone()
    if not prop:
        return
    op, pid = prop["operator_id"], prop["id"]
    owner = conn.execute("""SELECT user_id FROM role_grants WHERE operator_id = %s AND role = 'owner'
                            ORDER BY granted_at LIMIT 1""", (op,)).fetchone()["user_id"]
    cats = {c["key"]: c["id"] for c in conn.execute(
        "SELECT key, id FROM book_categories WHERE operator_id IS NULL").fetchall()}

    def at(d, hour: int) -> datetime:
        return min(datetime.combine(d, time(hour, 15), ist), now)

    def pay(member: dict, d, kind: str, paise: int, recovered: int = 0, method: str = "cash", note=None) -> None:
        conn.execute(
            """INSERT INTO book_entries (operator_id, property_id, direction, amount_paise, method, category_id,
                   entry_date, vendor, note, staff_member_id, staff_kind, recovered_paise, created_by, created_at)
               VALUES (%s, %s, 'out', %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
            (op, pid, paise, method, cats["salaries"], d, member["name"], note, member["id"], kind, recovered, owner,
             at(d, 10)))

    this_month = today.replace(day=1)
    last_month = (this_month - timedelta(days=1)).replace(day=1)
    members = {}
    for name, job, rupees, days, phone in STAFF:
        user = conn.execute("SELECT id FROM users WHERE phone = %s", (phone,)).fetchone() if phone else None
        members[job] = conn.execute(
            """INSERT INTO staff_members (operator_id, property_id, name, job, salary_paise, joined_on, user_id,
                                          created_by, created_at)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id, name, salary_paise""",
            (op, pid, name, job, rupees * 100, today - timedelta(days=days), user["id"] if user else None, owner,
             at(today - timedelta(days=days), 9))).fetchone()
    advance_on = last_month + timedelta(days=19)
    for job, m in members.items():
        method = "cash" if job == "cleaner" else "bank"  # Ramu is paid in cash; the others to their bank
        pay(m, last_month, "salary", m["salary_paise"], method=method)
        if job == "cleaner":
            pay(m, advance_on, "advance", 200000, note="For his daughter's school fees")
            pay(m, this_month, "salary", m["salary_paise"] - 100000, recovered=100000, method=method)
        else:
            pay(m, this_month, "salary", m["salary_paise"], method=method)

    # Expense claims from the demo warden: one approved (in the book), one waiting for the owner.
    warden = conn.execute("SELECT id FROM users WHERE phone = '+919000019998'").fetchone()
    if not warden:
        return
    approved_on = today - timedelta(days=6)
    claim = conn.execute(
        """INSERT INTO expense_claims (operator_id, property_id, submitted_by, amount_paise, category_id, spent_on,
                                       vendor, note, created_at)
           VALUES (%s, %s, %s, 45000, %s, %s, 'Sri Lakshmi Stores', 'Bulbs for the corridor', %s) RETURNING id""",
        (op, pid, warden["id"], cats["repairs"], approved_on, at(approved_on, 18))).fetchone()
    conn.execute("UPDATE expense_claims SET status = 'approved', decided_by = %s, decided_at = %s WHERE id = %s",
                 (owner, at(approved_on + timedelta(days=1), 9), claim["id"]))
    conn.execute(
        """INSERT INTO book_entries (operator_id, property_id, direction, amount_paise, method, category_id,
               entry_date, vendor, note, claim_id, created_by, created_at)
           VALUES (%s, %s, 'out', 45000, 'cash', %s, %s, 'Sri Lakshmi Stores', 'Bulbs for the corridor', %s, %s, %s)""",
        (op, pid, cats["repairs"], approved_on, claim["id"], owner, at(approved_on + timedelta(days=1), 9)))
    spent = today - timedelta(days=1)
    # The waiting claim has its receipt photo (daily-ops follow-ups 2026-12-08), through the real upload path
    # (claim_photo: private, EXIF stripped and re-encoded by app/photos.py). The receipt is drawn here: fictional.
    receipt = None
    if with_photos:
        receipt = upload_private(conn, acting_as(conn, warden["id"]), "claim_photo", "image/jpeg",
                                 demo_receipt("Vijaya Dairy", spent, [("Milk 500 ml x 16", 640)]), pid)
    conn.execute(
        """INSERT INTO expense_claims (operator_id, property_id, submitted_by, amount_paise, category_id, spent_on,
                                       vendor, note, receipt_upload_id, created_at)
           VALUES (%s, %s, %s, 64000, %s, %s, 'Vijaya Dairy', 'Milk packets: the milkman did not come', %s, %s)""",
        (op, pid, warden["id"], cats["groceries"], spent, receipt, at(spent, 8)))
    # And one waiting at the owner's other place, so the all-properties claims view has more than one property.
    other = conn.execute("SELECT id FROM properties WHERE name = 'Sri Sai Ladies Hostel'").fetchone()
    if other:
        conn.execute(
            """INSERT INTO expense_claims (operator_id, property_id, submitted_by, amount_paise, category_id,
                                           spent_on, vendor, note, created_at)
               VALUES (%s, %s, %s, 35000, %s, %s, 'Balaji Traders', 'Phenyl and brooms', %s)""",
            (op, other["id"], warden["id"], cats["cleaning"], today - timedelta(days=2),
             at(today - timedelta(days=2), 17)))


def demo_receipt(shop: str, on, lines: list[tuple[str, int]]) -> bytes:
    """A plain shop bill as a JPEG (demo data; it still goes through the upload pipeline like a phone photo)."""
    from io import BytesIO

    from PIL import Image, ImageDraw

    img = Image.new("RGB", (600, 800), "white")
    d = ImageDraw.Draw(img)
    y = 40
    for text in (shop, "Cash bill", on.strftime("%d/%m/%Y"), "-" * 40):
        d.text((40, y), text, fill="black")
        y += 40
    for item, rupees in lines:
        d.text((40, y), item, fill="black")
        d.text((440, y), f"Rs {rupees}", fill="black")
        y += 40
    d.text((40, y + 20), "-" * 40, fill="black")
    d.text((40, y + 60), "Total", fill="black")
    d.text((440, y + 60), f"Rs {sum(r for _, r in lines)}", fill="black")
    d.text((40, 720), "DEMO RECEIPT", fill="black")
    out = BytesIO()
    img.save(out, "JPEG", quality=85)
    return out.getvalue()


def refresh_demo(conn: psycopg.Connection) -> int:
    """Rewrite the descriptions of the seeded demo listings (fictional address) from listing_content().

    For a box that was seeded by an older version: the plain seed is a no-op once data exists, and --reset would
    also wipe the real QA accounts. Only rows that are seed demo listings change; everything else stays."""
    changed = 0
    for i, (oi, name, kind, policy, locality, city, _lat, _lng, food, _base) in enumerate(PROPERTIES):
        content = listing_content(i, name, kind, food, OPERATORS[oi]["owner"], policy, locality, city)
        description = content["description"]
        changed += conn.execute(
            """UPDATE properties SET description = %s
               WHERE name = %s AND locality = %s AND city = %s AND address LIKE %s""",
            (description, name, locality, city, "%(fictional)")).rowcount
    conn.commit()
    return changed


def confirm_demo(conn: psycopg.Connection) -> int:
    """Confirm the beds of the seeded demo listings (fictional address), as their owner would, so QA search shows
    "Available"/"Full" and "Beds updated today" instead of drifting into "Availability may be out of date".

    Run daily on QA (infra.yml, with qa-health). The one listing that is stale on purpose (STALE) stays stale, so
    the warning still shows where it should; real listings are never touched."""
    changed = conn.execute(
        """INSERT INTO vacancy_confirmations (property_id, via, confirmed_by)
           SELECT p.id, 'web',
                  (SELECT g.user_id FROM role_grants g
                    WHERE g.operator_id = p.operator_id AND g.role = 'owner' AND g.revoked_at IS NULL
                    ORDER BY g.granted_at LIMIT 1)
             FROM properties p
            WHERE p.address LIKE %s AND p.name <> %s""",
        ("%(fictional)", STALE)).rowcount
    conn.commit()
    return changed


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--reset", action="store_true", help="wipe all app data first")
    ap.add_argument("--no-photos", action="store_true", help="skip photo upload (no object storage)")
    ap.add_argument("--refresh-demo", action="store_true",
                    help="rewrite the demo listings' descriptions; touches nothing else (no accounts, no photos)")
    ap.add_argument("--confirm-demo", action="store_true",
                    help="confirm the demo listings' beds (daily on QA); touches nothing else")
    a = ap.parse_args()

    require_startup_settings("seed")
    if settings.app_env == "production":
        sys.exit("Refusing to seed: APP_ENV=production.")

    with_photos = not a.no_photos
    if with_photos:
        if not PHOTOS_DIR.is_dir():
            sys.exit(f"Photos not found at {PHOTOS_DIR} (set SEED_PHOTOS_DIR or pass --no-photos).")
        for attempt in range(30):  # MinIO may still be starting when the stack comes up
            try:
                storage.ensure_bucket()
                break
            except Exception:  # noqa: BLE001
                if attempt == 29:
                    raise
                time.sleep(1)

    if a.confirm_demo:
        with psycopg.connect(settings.database_url, row_factory=dict_row) as conn:
            print(f"seed: {confirm_demo(conn)} demo listings' beds confirmed.")
        return

    if a.refresh_demo:
        with psycopg.connect(settings.database_url, row_factory=dict_row) as conn:
            print(f"seed: {refresh_demo(conn)} demo listing descriptions refreshed.")
        return

    with psycopg.connect(settings.database_url, row_factory=dict_row) as conn:
        if a.reset:
            reset(conn)
        sync_templates(conn)  # notification templates (placeholder provider IDs; see catalog.py)
        seed_pricing(conn)  # plans, categories and the launch rules (idempotent)
        conn.commit()
        if not a.reset and conn.execute("SELECT 1 FROM operators LIMIT 1").fetchone():
            print("seed: data already present, nothing to do (use --reset to start over)")
            return
        logins = seed(conn, with_photos)

    print(f"seed: {len(OPERATORS)} operators, {len(PROPERTIES)} properties, rooms, beds, residents and stays created.")
    print("Log in with email + password: the password is SEED_DEMO_PASSWORD (locally the last line of")
    print(".local/test-passwords.txt)" + ("" if demo_password_hash() else
                                         "; it was not set, so use \"Forgot password?\" (links appear in Mailpit, "
                                         "http://localhost:8125)") + ". Demo accounts:")
    for line in logins:
        print("  " + line)
    print("With TOTP_REQUIRED=true the admin console asks the Demo Admin to enrol TOTP on first login.")


if __name__ == "__main__":
    main()
