"""Owner pricing (docs/adr/0031): rule matching and priority, the admin API (drafts, activation, audit, who may
do what), the owner's Plan & billing (upgrade, downgrade, GST invoices, paying), the price lock with 30 days'
notice, free-period reminders, and 7 days' grace then Free."""
from datetime import date, datetime, timedelta
from uuid import uuid4

import pytest

from app import billing, pricing
from tests.conftest import make_user

H = "hyderabad"
V = "vijayawada"
BASIC = {"key": "basic", "monthly_paise": 19900, "annual_paise": 199000}


def facts(**over) -> pricing.OwnerFacts:
    base = dict(operator_id=uuid4(), joined_on=date(2026, 12, 1), beds=12, band="small", band_overridden=False,
                states=frozenset({"Telangana"}), city_slugs=frozenset({H}), locality_ids=frozenset(),
                property_types=frozenset({"pg"}))
    return pricing.OwnerFacts(**(base | over))


def rule(**over) -> dict:
    base = dict(id=uuid4(), name="r", status="active", states=[], city_slugs=[], locality_ids=[], bands=[],
                property_types=[], operator_ids=[], plan_keys=["basic", "standard", "pro"], effect="set_price",
                value=14900, starts_on=None, ends_on=None, first_days=None, first_months=None, max_owners=None,
                promo_code=None, stackable=False, priority=0, created_at=datetime(2026, 12, 1))
    return base | over


ON = date(2026, 12, 10)


# --- matching and priority (pure) -------------------------------------------------------------------------

def test_no_rules_is_the_list_price_and_annual_is_ten_months():
    assert pricing.price(facts(), BASIC, "monthly", ON, []).price_paise == 19900
    assert pricing.price(facts(), BASIC, "annual", ON, []).price_paise == 199000


def test_each_who_list_must_match_and_empty_matches_anyone():
    r = rule(city_slugs=[H], bands=["small"])
    assert pricing.price(facts(), BASIC, "monthly", ON, [r]).price_paise == 14900
    assert pricing.price(facts(band="medium"), BASIC, "monthly", ON, [r]).price_paise == 19900
    q = pricing.price(facts(city_slugs=frozenset({V}), states=frozenset({"Andhra Pradesh"})), BASIC, "monthly", ON, [r])
    assert q.price_paise == 19900 and any(s.code == "skip.city" for s in q.steps)
    assert pricing.price(facts(), BASIC, "monthly", ON, [rule(plan_keys=["pro"])]).price_paise == 19900


def test_the_most_specific_rule_wins_not_the_cheapest():
    city = rule(name="city", city_slugs=[H], effect="free")
    owner = facts()
    mine = rule(name="mine", operator_ids=[owner.operator_id], value=9900)
    q = pricing.price(owner, BASIC, "monthly", ON, [city, mine])
    assert q.price_paise == 9900 and [r["name"] for r in q.applied] == ["mine"]
    assert [s.code for s in q.steps if s.rule_name == "city"][-1] == "not_stackable"
    # locality > city > state; a size category adds to a city rule
    loc = uuid4()
    rules = [rule(name="state", states=["Telangana"], value=18000), rule(name="city", city_slugs=[H], value=17000),
             rule(name="city+band", city_slugs=[H], bands=["small"], value=16000),
             rule(name="locality", locality_ids=[loc], value=15000)]
    assert pricing.price(facts(locality_ids=frozenset({loc})), BASIC, "monthly", ON, rules).price_paise == 15000
    assert pricing.price(facts(), BASIC, "monthly", ON, rules).price_paise == 16000
    assert pricing.price(facts(band="large"), BASIC, "monthly", ON, rules).price_paise == 17000


def test_priority_breaks_ties_then_the_older_rule():
    a = rule(name="a", city_slugs=[H], value=15000, priority=0, created_at=datetime(2026, 1, 1))
    b = rule(name="b", city_slugs=[H], value=16000, priority=5, created_at=datetime(2026, 6, 1))
    assert pricing.price(facts(), BASIC, "monthly", ON, [a, b]).price_paise == 16000
    c = rule(name="c", city_slugs=[H], value=17000, priority=5, created_at=datetime(2026, 2, 1))
    assert pricing.price(facts(), BASIC, "monthly", ON, [b, c]).price_paise == 17000  # same priority: older


def test_stackable_rules_apply_after_the_winner():
    win = rule(name="hyd", city_slugs=[H], value=14900)
    pct = rule(name="10% promo", effect="percent_off", value=10, stackable=True, created_at=datetime(2026, 1, 1))
    off = rule(name="₹20 off", effect="amount_off", value=2000, stackable=True, created_at=datetime(2026, 6, 1))
    q = pricing.price(facts(), BASIC, "monthly", ON, [off, win, pct])
    assert [r["name"] for r in q.applied] == ["hyd", "10% promo", "₹20 off"]
    assert q.price_paise == 14900 - 1490 - 2000
    assert pricing.price(facts(), BASIC, "monthly", ON, [rule(effect="amount_off", value=50000)]).price_paise == 0


def test_dates_joining_window_promo_and_first_n_owners():
    q1 = rule(starts_on=date(2027, 1, 1), ends_on=date(2027, 3, 31))
    assert pricing.price(facts(), BASIC, "monthly", ON, [q1]).price_paise == 19900
    assert pricing.price(facts(), BASIC, "monthly", date(2027, 2, 1), [q1]).price_paise == 14900
    assert pricing.price(facts(), BASIC, "monthly", date(2027, 4, 1), [q1]).price_paise == 19900
    three = rule(effect="free", value=None, first_months=3)
    f = facts(joined_on=date(2026, 12, 5))
    q = pricing.price(f, BASIC, "monthly", ON, [three])
    assert q.price_paise == 0 and q.free_until == date(2027, 3, 4)
    assert pricing.price(f, BASIC, "monthly", date(2027, 3, 5), [three]).price_paise == 19900
    promo = rule(promo_code="LAUNCH50", effect="percent_off", value=50)
    assert pricing.price(facts(), BASIC, "monthly", ON, [promo]).price_paise == 19900
    assert pricing.price(facts(), BASIC, "monthly", ON, [promo], promo="launch50").price_paise == 9950
    first2 = rule(max_owners=2)
    owner = facts()
    full = {first2["id"]: (2, frozenset({uuid4(), uuid4()}))}
    assert pricing.price(owner, BASIC, "monthly", ON, [first2], redemptions=full).price_paise == 19900
    mine = {first2["id"]: (2, frozenset({owner.operator_id, uuid4()}))}
    assert pricing.price(owner, BASIC, "monthly", ON, [first2], redemptions=mine).price_paise == 14900


def test_free_plan_is_never_changed_and_gst_splits_by_state(monkeypatch):
    free = {"key": "free", "monthly_paise": 0, "annual_paise": 0}
    assert pricing.price(facts(), free, "monthly", ON, [rule()]).price_paise == 0
    assert pricing.gst(19900, "Telangana") == {"cgst_paise": 1791, "sgst_paise": 1791, "igst_paise": 0}
    assert pricing.gst(19900, "Andhra Pradesh") == {"cgst_paise": 0, "sgst_paise": 0, "igst_paise": 3582}


# --- API and the database ---------------------------------------------------------------------------------

def place(client, h, city="Hyderabad", locality="Gachibowli", rooms=((101, 2),)) -> dict:
    prop = client.post("/v1/properties", headers=h, json={
        "name": "Test PG", "gender_policy": "girls", "address": "Plot 1", "locality": locality, "city": city,
        "food_included": True}).json()
    for label, sharing in rooms:
        r = client.post(f"/v1/properties/{prop['id']}/rooms", headers=h, json={
            "label": str(label), "floor": 1, "sharing": sharing, "monthly_rent_paise": 900000})
        assert r.status_code == 201, r.text
    return prop


SEED = {
    "hyd_small": {"name": "Hyderabad Small ₹149", "city_slugs": [H], "bands": ["small"],
                  "plan_keys": ["basic"], "effect": "set_price", "value": 14900},
    "vja_free": {"name": "Vijayawada first 3 months free", "city_slugs": [V], "plan_keys": ["basic", "standard", "pro"],
                 "effect": "free", "first_months": 3},
    "medium_q1": {"name": "Medium ₹149, 2027 Q1", "bands": ["medium"], "plan_keys": ["basic"], "effect": "set_price",
                  "value": 14900, "starts_on": "2027-01-01", "ends_on": "2027-03-31"},
}


def make_rule(client, admin, body, activate=True) -> dict:
    r = client.post("/v1/admin/pricing/rules", headers=admin["h"], json=body)
    assert r.status_code == 201, r.text
    if activate:
        r = client.post(f"/v1/admin/pricing/rules/{r.json()['id']}/activate", headers=admin["h"])
        assert r.status_code == 200, r.text
    return r.json()


def my_plan(client, owner) -> dict:
    r = client.get("/v1/owner/plan", headers=owner["h"])
    assert r.status_code == 200, r.text
    return r.json()


def option(plan, key, cycle="monthly") -> dict:
    return next(o for o in plan["options"] if o["plan_key"] == key and o["cycle"] == cycle)


def test_a_draft_changes_nothing_until_activated_and_every_change_is_audited(client, db, world):
    place(client, world["owner"]["h"])
    admin = world["admin"]
    draft = make_rule(client, admin, SEED["hyd_small"], activate=False)
    assert draft["status"] == "draft" and draft["created_by_name"] == "Srini"
    assert option(my_plan(client, world["owner"]), "basic")["price_paise"] == 19900
    preview = client.get(f"/v1/admin/pricing/rules/{draft['id']}/preview", headers=admin["h"]).json()
    assert preview["owners_matching"] == 1 and preview["owners_affected"] == 0  # no one is on Basic yet
    active = client.post(f"/v1/admin/pricing/rules/{draft['id']}/activate", headers=admin["h"]).json()
    assert active["status"] == "active" and active["activated_by_name"] == "Srini"
    assert option(my_plan(client, world["owner"]), "basic")["price_paise"] == 14900
    # An active rule is only ended, never edited (API and database).
    assert client.put(f"/v1/admin/pricing/rules/{draft['id']}", headers=admin["h"],
                      json=SEED["hyd_small"] | {"value": 100}).status_code == 409
    with pytest.raises(Exception, match="only be ended"):
        db.execute("UPDATE pricing_rules SET value = 100 WHERE id = %s", (draft["id"],))
    ended = client.post(f"/v1/admin/pricing/rules/{draft['id']}/end", headers=admin["h"]).json()
    assert ended["status"] == "ended"
    actions = [r[0] for r in db.execute("SELECT action FROM audit_log WHERE action LIKE 'pricing.%' ORDER BY id")]
    assert actions == ["pricing.rule_create", "pricing.rule_activate", "pricing.rule_end"]


def test_finance_can_look_but_only_platform_admin_can_change(client, db, world):
    finance = make_user(db, "+919000200077", "Finance", [("finance", None)], mfa=True)
    assert client.get("/v1/admin/pricing/plans", headers=finance["h"]).status_code == 200
    assert client.get("/v1/admin/pricing/rules", headers=finance["h"]).status_code == 200
    assert client.post("/v1/admin/pricing/rules", headers=finance["h"], json=SEED["hyd_small"]).status_code == 403
    assert client.put("/v1/admin/pricing/plans/basic", headers=finance["h"],
                      json={"monthly_paise": 1, "annual_paise": 10}).status_code == 403
    assert client.get("/v1/admin/pricing/plans", headers=world["owner"]["h"]).status_code == 403
    assert client.get("/v1/owner/plan", headers=world["warden"]["h"]).status_code == 403  # owners only


def test_rule_validation_and_free_plan_stays_free(client, world):
    h = world["admin"]["h"]
    bad = [SEED["hyd_small"] | {"plan_keys": ["free"]}, SEED["hyd_small"] | {"city_slugs": ["atlantis"]},
           SEED["hyd_small"] | {"effect": "percent_off", "value": 150}, SEED["vja_free"] | {"value": 100},
           SEED["hyd_small"] | {"first_days": 10, "first_months": 1}]
    assert [client.post("/v1/admin/pricing/rules", headers=h, json=b).status_code for b in bad] == [422] * 5
    assert client.put("/v1/admin/pricing/plans/free", headers=h,
                      json={"monthly_paise": 100, "annual_paise": 1000}).status_code == 422


def test_seeded_rules_price_check_step_by_step(client, db, world):
    admin = world["admin"]
    for body in SEED.values():
        make_rule(client, admin, body)
    hyd = world["operator_id"]
    place(client, world["owner"]["h"])  # Hyderabad, 2 beds: Small
    vja_owner = world["other_owner"]
    place(client, vja_owner["h"], city="Vijayawada", locality="Benz Circle")
    other = db.execute("SELECT operator_id FROM role_grants WHERE user_id = %s", (vja_owner["id"],)).fetchone()[0]
    check = client.post("/v1/admin/pricing/check", headers=admin["h"],
                        json={"operator_id": str(hyd), "plan_key": "basic"}).json()
    assert check["price_paise"] == 14900 and check["owner"]["band"] == "small"
    assert check["gst_paise"] == 2682 and check["total_paise"] == 17582  # Telangana: CGST + SGST
    codes = {s["rule_name"]: s["code"] for s in check["steps"] if s["rule_name"]}
    assert codes == {"Hyderabad Small ₹149": "winner", "Vijayawada first 3 months free": "skip.city",
                     "Medium ₹149, 2027 Q1": "skip.band"}
    v = client.post("/v1/admin/pricing/check", headers=admin["h"],
                    json={"operator_id": str(other), "plan_key": "standard"}).json()
    assert v["price_paise"] == 0 and v["free_until"]
    later = client.post("/v1/admin/pricing/check", headers=admin["h"],
                        json={"operator_id": str(other), "plan_key": "standard",
                              "on": (date.today() + timedelta(days=120)).isoformat()}).json()
    assert later["price_paise"] == 39900 and later["gst_paise"] == 7182  # Andhra Pradesh: IGST


def test_owner_upgrades_gets_a_gst_invoice_pays_and_another_owner_gets_404(client, db, world):
    owner = world["owner"]
    place(client, owner["h"])
    r = client.post("/v1/owner/plan", headers=owner["h"], json={"plan_key": "basic"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["change"] == "now" and body["plan"]["plan_key"] == "basic"
    inv = body["invoice"]
    assert inv["number"].startswith("NGS/") and inv["total_paise"] == 19900 + 1791 * 2 and inv["status"] == "due"
    assert inv["cgst_paise"] == inv["sgst_paise"] == 1791 and inv["igst_paise"] == 0
    other = world["other_owner"]
    assert client.post(f"/v1/owner/plan/invoices/{inv['id']}/pay", headers=other["h"],
                       json={"method": "upi"}).status_code == 404
    assert client.get(f"/v1/owner/plan/invoices/{inv['id']}/invoice.pdf", headers=other["h"]).status_code == 404
    # A plan change waits until the bill is paid.
    assert client.post("/v1/owner/plan", headers=owner["h"], json={"plan_key": "pro"}).json()["code"] == \
        "billing_invoice_due"
    paid = client.post(f"/v1/owner/plan/invoices/{inv['id']}/pay", headers=owner["h"], json={"method": "upi"}).json()
    assert paid["invoices"][0]["status"] == "paid"
    assert client.post(f"/v1/owner/plan/invoices/{inv['id']}/pay", headers=owner["h"],
                       json={"method": "upi"}).json()["code"] == "invoice_not_due"
    pdf = client.get(f"/v1/owner/plan/invoices/{inv['id']}/invoice.pdf", headers=owner["h"])
    assert pdf.status_code == 200 and pdf.content[:4] == b"%PDF"
    # Downgrade: from the next bill; choosing Basic again cancels it.
    down = client.post("/v1/owner/plan", headers=owner["h"], json={"plan_key": "free"}).json()
    assert down["change"] == "next_bill" and down["plan"]["pending_plan_key"] == "free"
    again = client.post("/v1/owner/plan", headers=owner["h"], json={"plan_key": "basic"}).json()
    assert again["change"] == "cancelled_change" and again["plan"]["pending_plan_key"] is None
    assert db.execute("SELECT count(*) FROM audit_log WHERE action LIKE 'billing.%'").fetchone()[0] >= 4


def test_upgrade_mid_period_credits_the_unused_days(client, db, world):
    owner = world["owner"]
    place(client, owner["h"])
    client.post("/v1/owner/plan", headers=owner["h"], json={"plan_key": "basic"})
    db.execute("UPDATE subscription_invoices SET status = 'paid', paid_at = now(), paid_via = 'upi'")
    # Half the period used.
    db.execute("""UPDATE operator_billing SET period_start = current_date - 15, period_end = current_date + 15
                  WHERE operator_id = %s""", (world["operator_id"],))
    up = client.post("/v1/owner/plan", headers=owner["h"], json={"plan_key": "standard"}).json()
    assert up["change"] == "now"
    assert up["invoice"]["list_paise"] == 39900 and up["invoice"]["discount_paise"] == 19900 // 2


def test_promo_code_must_apply(client, world):
    owner = world["owner"]
    place(client, owner["h"])
    make_rule(client, world["admin"], {"name": "Launch", "plan_keys": ["pro"], "effect": "percent_off", "value": 50,
                                       "promo_code": "LAUNCH50"})
    assert client.post("/v1/owner/plan", headers=owner["h"],
                       json={"plan_key": "basic", "promo_code": "launch50"}).json()["code"] == "promo_invalid"
    r = client.post("/v1/owner/plan", headers=owner["h"], json={"plan_key": "pro", "promo_code": "launch50"}).json()
    assert r["invoice"]["taxable_paise"] == 39950


def test_unpaid_grace_7_days_then_free_listing_stays(client, db, world):
    owner = world["owner"]
    prop = place(client, owner["h"])
    op = world["operator_id"]
    client.post("/v1/owner/plan", headers=owner["h"], json={"plan_key": "basic"})
    db.execute("UPDATE subscription_invoices SET status = 'paid', paid_at = now(), paid_via = 'upi'")
    start = db.execute("SELECT period_end FROM operator_billing WHERE operator_id = %s", (op,)).fetchone()[0]
    _run(db, start)  # renewal: a new bill, unpaid -> grace
    b = db.execute("SELECT status, grace_until, plan_key FROM operator_billing WHERE operator_id = %s",
                   (op,)).fetchone()
    assert b == ("grace", start + timedelta(days=7), "basic")
    assert _notices(db, op) == ["invoice_due"]
    _run(db, start + timedelta(days=7))  # still in grace on day 7
    assert db.execute("SELECT plan_key FROM operator_billing WHERE operator_id = %s", (op,)).fetchone()[0] == "basic"
    _run(db, start + timedelta(days=8))
    assert db.execute("SELECT plan_key, status FROM operator_billing WHERE operator_id = %s",
                      (op,)).fetchone() == ("free", "active")
    last = db.execute("SELECT status FROM subscription_invoices ORDER BY issued_at DESC LIMIT 1").fetchone()[0]
    assert last == "void"
    assert db.execute("SELECT listed FROM properties WHERE id = %s", (prop["id"],)).fetchone()[0] is True
    assert "moved_to_free" in _notices(db, op)
    # Read access stays: the owner still sees their residents' page and their bills.
    assert client.get(f"/v1/properties/{prop['id']}/beds", headers=owner["h"]).status_code == 200
    assert len(my_plan(client, owner)["invoices"]) == 2


def _run(db, on: date) -> dict:
    import psycopg
    from psycopg.rows import dict_row

    from tests.conftest import TEST_DSN

    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        out = billing.run_daily(c, on)
        c.commit()
    return out


def _notices(db, op) -> list[str]:
    return [r[0] for r in db.execute("SELECT kind FROM billing_notices WHERE operator_id = %s"
                                     " AND kind NOT LIKE 'plan_limit%%' ORDER BY sent_at",  # test_plan_limits
                                     (op,))]


def test_price_increase_waits_30_days_notice(client, db, world):
    owner = world["owner"]
    place(client, owner["h"])
    op = world["operator_id"]
    client.post("/v1/owner/plan", headers=owner["h"], json={"plan_key": "basic"})
    db.execute("UPDATE subscription_invoices SET status = 'paid', paid_at = now(), paid_via = 'upi'")
    # The next bill is in 10 days: less than 30 days after any notice sent today.
    db.execute("""UPDATE operator_billing SET period_start = current_date - 20, period_end = current_date + 10
                  WHERE operator_id = %s""", (op,))
    renewal = db.execute("SELECT period_end FROM operator_billing WHERE operator_id = %s", (op,)).fetchone()[0]
    r = client.put("/v1/admin/pricing/plans/basic", headers=world["admin"]["h"],
                   json={"monthly_paise": 24900, "annual_paise": 249000})
    assert r.status_code == 200
    _run(db, date.today())  # the job notices the increase and tells the owner
    assert _notices(db, op) == ["price_increase"]
    plan = my_plan(client, owner)
    assert plan["increase"]["price_paise"] == 24900
    # The renewal is less than 30 days after the notice: the old price.
    _run(db, renewal)
    last = db.execute("SELECT list_paise, taxable_paise FROM subscription_invoices ORDER BY issued_at DESC LIMIT 1")
    assert last.fetchone() == (19900, 19900)
    # 30+ days after the notice: the new price.
    db.execute("UPDATE subscription_invoices SET status = 'paid', paid_at = now(), paid_via = 'upi' "
               "WHERE status = 'due'")
    db.execute("UPDATE operator_billing SET status = 'active', grace_until = NULL, "
               "increase_notice_at = now() - interval '31 days' WHERE operator_id = %s", (op,))
    nxt = db.execute("SELECT period_end FROM operator_billing WHERE operator_id = %s", (op,)).fetchone()[0]
    _run(db, nxt)
    last = db.execute("SELECT list_paise, taxable_paise FROM subscription_invoices ORDER BY issued_at DESC LIMIT 1")
    assert last.fetchone() == (24900, 24900)


def test_free_period_reminders_7_and_1_days_before_it_ends(client, db, world):
    owner = world["owner"]
    place(client, owner["h"], city="Vijayawada", locality="Benz Circle")
    op = world["operator_id"]
    make_rule(client, world["admin"], SEED["vja_free"])
    db.execute("UPDATE users SET email = 'owner@example.com', email_verified_at = now() WHERE id = %s", (owner["id"],))
    r = client.post("/v1/owner/plan", headers=owner["h"], json={"plan_key": "basic"}).json()
    assert r["invoice"] is None and r["plan"]["free_until"]  # nothing to pay during the free months
    free_until = date.fromisoformat(r["plan"]["free_until"])
    _run(db, free_until - timedelta(days=8))
    assert _notices(db, op) == []
    _run(db, free_until - timedelta(days=7))
    _run(db, free_until - timedelta(days=7))  # once only
    _run(db, free_until - timedelta(days=1))
    assert _notices(db, op) == ["free_ending_7", "free_ending_1"]
    owner_user = owner["id"]
    assert db.execute("SELECT count(*) FROM notifications_outbox WHERE event_key = 'billing.free_ending' "
                      "AND recipient_user_id = %s", (owner_user,)).fetchone()[0] >= 2


def test_size_categories_contiguous_and_per_owner_override(client, db, world):
    h = world["admin"]["h"]
    r = client.put("/v1/admin/pricing/bands", headers=h, json={"small_max": 30, "medium_max": 80})
    assert r.status_code == 200
    assert [(b["min_beds"], b["max_beds"]) for b in r.json()] == [(0, 30), (31, 80), (81, None)]
    assert client.put("/v1/admin/pricing/bands", headers=h, json={"small_max": 50, "medium_max": 40}).status_code == 422
    with pytest.raises(Exception, match="no gap or overlap"):
        db.execute("UPDATE billing_bands SET min_beds = 40 WHERE key = 'medium'")
    op = world["operator_id"]
    assert client.put(f"/v1/admin/pricing/owners/{op}/band", headers=h, json={"band": "large"}).status_code == 422
    r = client.put(f"/v1/admin/pricing/owners/{op}/band", headers=h,
                   json={"band": "large", "reason": "Three buildings under one name"})
    assert r.status_code == 200 and r.json()["band"] == "large"
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'pricing.band_override'").fetchone()[0] == 1
    owners = client.get("/v1/admin/pricing/owners", headers=h).json()
    assert "+91" not in str(owners)  # business names only, never phone numbers


def test_plan_features_and_limits_edited_by_admin_audited_and_shown_to_owners(client, db, world):
    admin, owner = world["admin"], world["owner"]
    plans = {p["key"]: p for p in client.get("/v1/admin/pricing/plans", headers=admin["h"]).json()}
    assert plans["free"]["features"] == ["listing", "requests", "bed_map"] and plans["free"]["max_team"] == 1
    assert plans["pro"]["max_properties"] is None and "priority_support" in plans["pro"]["features"]
    body = {"features": ["reports", "listing", "requests", "bed_map"], "max_properties": 2, "max_beds": None,
            "max_team": 1}
    finance = make_user(db, "+919000200078", "Finance", [("finance", None)], mfa=True)
    assert client.put("/v1/admin/pricing/plans/free/includes", headers=finance["h"], json=body).status_code == 403
    assert client.put("/v1/admin/pricing/plans/free/includes", headers=admin["h"],
                      json=body | {"features": ["teleport"]}).status_code == 422
    assert client.put("/v1/admin/pricing/plans/nope/includes", headers=admin["h"], json=body).status_code == 404
    r = client.put("/v1/admin/pricing/plans/free/includes", headers=admin["h"], json=body)
    assert r.status_code == 200, r.text
    # Stored and returned in screen order; Free's price is untouched.
    assert r.json()["features"] == ["listing", "requests", "bed_map", "reports"]
    assert r.json()["max_beds"] is None and r.json()["monthly_paise"] == 0
    row = db.execute("SELECT detail FROM audit_log WHERE action = 'pricing.plan_includes_update'").fetchone()[0]
    assert row["max_properties"] == [1, 2] and row["max_beds"] == [30, None]
    # The owner's Plan & billing shows each plan's features and limits.
    place(client, owner["h"])
    plan = my_plan(client, owner)
    free = option(plan, "free")
    assert free["features"] == ["listing", "requests", "bed_map", "reports"] and free["max_properties"] == 2
    assert option(plan, "pro", "annual")["max_team"] is None
    # The database refuses an unknown feature key.
    with pytest.raises(Exception, match="check"):
        db.execute("UPDATE billing_plans SET features = '{teleport}' WHERE key = 'basic'")


# --- area rules need every place inside the area; hypothetical owners in Price check ---------------------

def test_an_area_rule_needs_all_of_an_owners_places_inside_it():
    hyd, vja = uuid4(), uuid4()
    two = facts(states=frozenset({"Telangana", "Andhra Pradesh"}), city_slugs=frozenset({H, V}),
                locality_ids=frozenset({hyd, vja}),
                places=(pricing.Place("Telangana", H, hyd), pricing.Place("Andhra Pradesh", V, vja)))
    for r in (rule(name="city", city_slugs=[H]), rule(name="state", states=["Telangana"]),
              rule(name="locality", locality_ids=[hyd])):
        q = pricing.price(two, BASIC, "monthly", ON, [r])
        assert q.price_paise == 19900
        assert [s.code for s in q.steps if s.rule_name == r["name"]] == ["skip.not_all_places_in_area"]
    # Both cities named: every place is inside the area, so it applies.
    assert pricing.price(two, BASIC, "monthly", ON, [rule(city_slugs=[H, V])]).price_paise == 14900
    # Two places in the same city: applies. No place inside: the plain reason.
    one_city = facts(places=(pricing.Place("Telangana", H, hyd), pricing.Place("Telangana", H, uuid4())))
    assert pricing.price(one_city, BASIC, "monthly", ON, [rule(city_slugs=[H])]).price_paise == 14900
    q = pricing.price(one_city, BASIC, "monthly", ON, [rule(name="vja", city_slugs=[V])])
    assert [s.code for s in q.steps if s.rule_name == "vja"] == ["skip.city"]


def test_two_city_owner_price_check_preview_and_owner_page(client, db, world):
    admin, owner = world["admin"], world["owner"]
    hyd_rule = make_rule(client, admin, SEED["hyd_small"])
    place(client, owner["h"])  # Hyderabad
    op = str(world["operator_id"])
    check = client.post("/v1/admin/pricing/check", headers=admin["h"],
                        json={"operator_id": op, "plan_key": "basic"}).json()
    assert check["price_paise"] == 14900
    db.execute("UPDATE billing_plans SET max_properties = NULL WHERE key = 'free'")  # a second place on Free
    place(client, owner["h"], city="Vijayawada", locality="Benz Circle")  # now in two cities
    check = client.post("/v1/admin/pricing/check", headers=admin["h"],
                        json={"operator_id": op, "plan_key": "basic"}).json()
    assert check["price_paise"] == 19900 and sorted(check["owner"]["city_slugs"]) == [H, V]
    assert {s["rule_name"]: s["code"] for s in check["steps"] if s["rule_name"]} == {
        "Hyderabad Small ₹149": "skip.not_all_places_in_area"}
    assert option(my_plan(client, owner), "basic")["price_paise"] == 19900
    draft = make_rule(client, admin, SEED["vja_free"], activate=False)
    preview = client.get(f"/v1/admin/pricing/rules/{draft['id']}/preview", headers=admin["h"]).json()
    assert preview["owners_matching"] == 0
    assert client.get(f"/v1/admin/pricing/rules/{hyd_rule['id']}/preview",
                      headers=admin["h"]).json()["owners_matching"] == 0


def test_price_check_for_a_hypothetical_owner(client, db, world):
    admin = world["admin"]
    for body in SEED.values():
        make_rule(client, admin, body)
    benz = db.execute("SELECT id FROM localities WHERE city_slug = 'vijayawada' AND name = 'Benz Circle'").fetchone()[0]
    hypo = {"state": "Andhra Pradesh", "city_slug": V, "locality_id": str(benz), "band": "small",
            "property_type": "pg", "joined_on": "2027-01-10"}
    r = client.post("/v1/admin/pricing/check", headers=admin["h"],
                    json={"hypothetical": hypo, "plan_key": "standard", "on": "2027-02-01"})
    assert r.status_code == 200, r.text
    c = r.json()
    assert c["owner"]["hypothetical"] and c["owner"]["operator_id"] is None and c["owner"]["beds"] is None
    assert c["price_paise"] == 0 and c["free_until"] == "2027-04-09"
    codes = {s["rule_name"]: s["code"] for s in c["steps"] if s["rule_name"]}
    assert codes["Vijayawada first 3 months free"] == "winner" and codes["Hyderabad Small ₹149"] == "skip.plan"
    # After the joining window: list price, IGST (Andhra Pradesh).
    later = client.post("/v1/admin/pricing/check", headers=admin["h"],
                        json={"hypothetical": hypo, "plan_key": "standard", "on": "2027-05-01"}).json()
    assert later["price_paise"] == 39900 and later["gst_paise"] == 7182
    # A Medium owner in Hyderabad (state only) during 2027 Q1: the Medium rule wins; a city rule skips.
    med = client.post("/v1/admin/pricing/check", headers=admin["h"], json={
        "hypothetical": {"state": "Telangana", "band": "medium", "joined_on": "2026-12-01"},
        "plan_key": "basic", "on": "2027-02-01"}).json()
    assert med["price_paise"] == 14900
    assert {s["rule_name"]: s["code"] for s in med["steps"] if s["rule_name"]}["Hyderabad Small ₹149"] == "skip.city"
    # Places must fit together; one owner, real or hypothetical.
    bad = client.post("/v1/admin/pricing/check", headers=admin["h"],
                      json={"hypothetical": hypo | {"state": "Telangana"}, "plan_key": "basic"})
    assert bad.status_code == 422 and bad.json()["code"] == "price_check_place_mismatch"
    both = {"hypothetical": hypo, "operator_id": str(world["operator_id"]), "plan_key": "basic"}
    assert client.post("/v1/admin/pricing/check", headers=admin["h"], json=both).status_code == 422
    assert client.post("/v1/admin/pricing/check", headers=admin["h"], json={"plan_key": "basic"}).status_code == 422
    assert client.post("/v1/admin/pricing/check", headers=world["owner"]["h"],
                       json={"hypothetical": hypo, "plan_key": "basic"}).status_code == 403
