"""Owner pricing (docs/adr/0031): what an owner pays for a plan, and why.

The price of a plan for an owner on a day is the plan's list price, changed by the pricing rules that match:

- **Who**: state, city, locality, size category (by beds), place type or specific owners. Each list left
  empty matches anyone. An area (state, city, locality) matches only when **every** one of the owner's
  properties is inside it (Srini, 2026-12-05): a Hyderabad offer doesn't reach an owner who also has places in
  Vijayawada. A place type matches when one of their properties is of that type.
- **Which plans** the rule changes (never Free).
- **When**: a date window and/or the first N days or months after the owner joined.
- **Limits**: the first N owners (counted once, when a rule first prices a bill for them); a promo code.
- **Winner**: the most specific matching rule: specific owners > locality > city > state, then a size
  category, then a place type, then a promo code; `priority` breaks ties, then the older rule.
  Other matching rules are skipped unless marked **stackable**, which apply after the winner.

`price()` is pure (facts + rules in, a priced result with every step explained out), so the admin "Price
check", the "What changes" preview, the owner's page and the bill all use the same code.
"""
from __future__ import annotations

import calendar
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Literal
from uuid import UUID
from zoneinfo import ZoneInfo

import psycopg

from app.config import settings

IST = ZoneInfo("Asia/Kolkata")
Cycle = Literal["monthly", "annual"]
ANNUAL_MONTHS = 10  # annual = 10 x monthly for set_price / amount_off rules (as the plans are priced)
# What a plan can include (migration 045's CHECK), in the order screens list them; words: billing.feature.<key>.
PLAN_FEATURES = ("listing", "requests", "bed_map", "rent_reminders", "compliance", "online_rent", "reports",
                 "priority_support")
PlanFeature = Literal["listing", "requests", "bed_map", "rent_reminders", "compliance", "online_rent", "reports",
                      "priority_support"]


def today_ist() -> date:
    return datetime.now(IST).date()


def add_months(d: date, months: int) -> date:
    y, m = divmod(d.month - 1 + months, 12)
    year, month = d.year + y, m + 1
    return date(year, month, min(d.day, calendar.monthrange(year, month)[1]))


# --- facts about an owner -------------------------------------------------------------------------------------

@dataclass(frozen=True)
class Place:
    """Where one of the owner's properties is."""
    state: str | None
    city_slug: str | None
    locality_id: UUID | None


@dataclass(frozen=True)
class OwnerFacts:
    operator_id: UUID | None        # None: a hypothetical owner (admin Price check)
    joined_on: date
    beds: int
    band: str
    band_overridden: bool
    states: frozenset[str] = frozenset()
    city_slugs: frozenset[str] = frozenset()
    locality_ids: frozenset[UUID] = frozenset()
    property_types: frozenset[str] = frozenset()
    places: tuple[Place, ...] = ()  # one per property; empty: read the area sets as one place each

    def area_values(self, attr: str) -> list:
        """Per property: its state, city or locality (for the all-places area rule)."""
        if self.places:
            return [getattr(p, attr) for p in self.places]
        return list({"state": self.states, "city_slug": self.city_slugs, "locality_id": self.locality_ids}[attr])


def band_for(beds: int, bands: Sequence[dict]) -> str:
    for b in bands:
        if beds >= b["min_beds"] and (b["max_beds"] is None or beds <= b["max_beds"]):
            return b["key"]
    return bands[-1]["key"]


def load_bands(conn: psycopg.Connection) -> list[dict]:
    return conn.execute("SELECT key, min_beds, max_beds FROM billing_bands ORDER BY sort").fetchall()


def owner_facts(conn: psycopg.Connection, operator_id: UUID, bands: Sequence[dict] | None = None) -> OwnerFacts:
    row = conn.execute(
        """SELECT o.id, (o.created_at AT TIME ZONE 'Asia/Kolkata')::date AS joined_on, ob.band_override,
                  coalesce(array_agg(DISTINCT c.state) FILTER (WHERE c.state IS NOT NULL), '{}') AS states,
                  coalesce(array_agg(DISTINCT l.city_slug) FILTER (WHERE l.city_slug IS NOT NULL), '{}') AS cities,
                  coalesce(array_agg(DISTINCT p.locality_id) FILTER (WHERE p.locality_id IS NOT NULL), '{}')
                      AS localities,
                  coalesce(array_agg(DISTINCT p.kind) FILTER (WHERE p.kind IS NOT NULL), '{}') AS kinds,
                  (SELECT count(*) FROM beds b JOIN rooms r ON r.id = b.room_id JOIN properties p2
                       ON p2.id = r.property_id WHERE p2.operator_id = o.id AND b.active) AS beds
           FROM operators o
           LEFT JOIN operator_billing ob ON ob.operator_id = o.id
           LEFT JOIN properties p ON p.operator_id = o.id
           LEFT JOIN localities l ON l.id = p.locality_id
           LEFT JOIN cities c ON c.slug = l.city_slug
           WHERE o.id = %s
           GROUP BY o.id, ob.band_override""", (operator_id,)).fetchone()
    bands = bands or load_bands(conn)
    beds = int(row["beds"])
    places = conn.execute(
        """SELECT c.state, l.city_slug, p.locality_id FROM properties p
           JOIN localities l ON l.id = p.locality_id JOIN cities c ON c.slug = l.city_slug
           WHERE p.operator_id = %s ORDER BY p.created_at, p.id""", (operator_id,)).fetchall()
    return OwnerFacts(
        operator_id=row["id"], joined_on=row["joined_on"], beds=beds,
        band=row["band_override"] or band_for(beds, bands), band_overridden=row["band_override"] is not None,
        states=frozenset(row["states"]), city_slugs=frozenset(row["cities"]),
        locality_ids=frozenset(row["localities"]), property_types=frozenset(row["kinds"]),
        places=tuple(Place(p["state"], p["city_slug"], p["locality_id"]) for p in places))


def _area(facts: OwnerFacts, attr: str, wanted: Sequence, code: str) -> str | None:
    """An area rule needs every property inside it: none inside -> `code`; some -> not all of them."""
    if not wanted:
        return None
    inside = [v in set(wanted) for v in facts.area_values(attr)]
    if not any(inside):
        return code
    if not all(inside):
        return "skip.not_all_places_in_area"
    return None


# --- matching -------------------------------------------------------------------------------------------------

@dataclass
class Step:
    """One line of the explanation (admin Price check, preview)."""
    code: str                       # e.g. 'base', 'match', 'skip.city', 'winner', 'stack', 'not_stackable'
    rule_id: UUID | None = None
    rule_name: str | None = None
    detail: dict = field(default_factory=dict)


@dataclass
class Priced:
    plan_key: str
    cycle: Cycle
    list_paise: int
    price_paise: int
    applied: list[dict]             # the rules that made the price, in the order applied
    steps: list[Step]
    free_until: date | None = None  # last day of a free period that a time-limited rule gives

    @property
    def discount_paise(self) -> int:
        return self.list_paise - self.price_paise

    @property
    def rule_ids(self) -> list[UUID]:
        return [r["id"] for r in self.applied]


def _months_after(joined: date, n: int) -> date:
    return add_months(joined, n)


def why_not(rule: dict, facts: OwnerFacts, plan_key: str, on: date, promo: str | None,
            redeemed_by: frozenset[UUID] | set[UUID], redemptions: int) -> str | None:
    """None when the rule matches; otherwise the first reason it doesn't (a Step code)."""
    if plan_key not in rule["plan_keys"]:
        return "skip.plan"
    if rule["operator_ids"] and facts.operator_id not in set(rule["operator_ids"]):
        return "skip.owner"
    for attr, key, code in (("state", "states", "skip.state"), ("city_slug", "city_slugs", "skip.city"),
                            ("locality_id", "locality_ids", "skip.locality")):
        reason = _area(facts, attr, rule[key], code)
        if reason:
            return reason
    if rule["bands"] and facts.band not in rule["bands"]:
        return "skip.band"
    if rule["property_types"] and not facts.property_types & set(rule["property_types"]):
        return "skip.type"
    if rule["starts_on"] and on < rule["starts_on"]:
        return "skip.not_started"
    if rule["ends_on"] and on > rule["ends_on"]:
        return "skip.ended"
    if rule["first_days"] and on >= facts.joined_on + timedelta(days=rule["first_days"]):
        return "skip.joining_window"
    if rule["first_months"] and on >= _months_after(facts.joined_on, rule["first_months"]):
        return "skip.joining_window"
    if rule["promo_code"] and (promo or "").upper() != rule["promo_code"]:
        return "skip.promo"
    if rule["max_owners"] and facts.operator_id not in redeemed_by and redemptions >= rule["max_owners"]:
        return "skip.limit_reached"
    return None


def specificity(rule: dict) -> tuple:
    """Bigger is more specific. Ties: priority, then the older rule."""
    geo = 3 if rule["locality_ids"] else 2 if rule["city_slugs"] else 1 if rule["states"] else 0
    created = rule.get("created_at")
    age = -created.timestamp() if isinstance(created, datetime) else 0.0
    return (bool(rule["operator_ids"]), geo, bool(rule["bands"]), bool(rule["property_types"]),
            bool(rule["promo_code"]), rule["priority"], age)


def _apply(rule: dict, price: int, cycle: Cycle) -> int:
    v = rule["value"]
    scale = ANNUAL_MONTHS if cycle == "annual" else 1
    match rule["effect"]:
        case "free":
            return 0
        case "set_price":
            return v * scale
        case "amount_off":
            return max(0, price - v * scale)
        case "percent_off":
            return max(0, price - (price * v + 50) // 100)  # paise, half up
    raise ValueError(rule["effect"])


def _free_until(rule: dict, facts: OwnerFacts) -> date | None:
    """The last free day a time-limited rule gives (None if it has no end)."""
    ends = []
    if rule["ends_on"]:
        ends.append(rule["ends_on"])
    if rule["first_days"]:
        ends.append(facts.joined_on + timedelta(days=rule["first_days"] - 1))
    if rule["first_months"]:
        ends.append(_months_after(facts.joined_on, rule["first_months"]) - timedelta(days=1))
    return min(ends) if ends else None


def price(facts: OwnerFacts, plan: dict, cycle: Cycle, on: date, rules: Iterable[dict], *,
          promo: str | None = None, redemptions: dict[UUID, tuple[int, frozenset[UUID]]] | None = None,
          list_override: int | None = None) -> Priced:
    """The price of `plan` on `cycle` for this owner on day `on` (IST), before GST.

    `redemptions`: rule id -> (owners counted so far, those owners), for "first N owners".
    `list_override`: price as if the plan still cost this (a price locked until 30 days' notice)."""
    list_paise = list_override if list_override is not None else (
        plan["annual_paise"] if cycle == "annual" else plan["monthly_paise"])
    steps = [Step("base", detail={"plan": plan["key"], "cycle": cycle, "list_paise": list_paise,
                                  "band": facts.band, "beds": facts.beds, "band_overridden": facts.band_overridden})]
    if plan["key"] == "free":
        return Priced(plan["key"], cycle, 0, 0, [], steps + [Step("final", detail={"price_paise": 0})])
    redemptions = redemptions or {}
    matching: list[dict] = []
    for r in rules:
        count, who = redemptions.get(r["id"], (0, frozenset()))
        reason = why_not(r, facts, plan["key"], on, promo, who, count)
        steps.append(Step(reason or "match", r["id"], r["name"]))
        if reason is None:
            matching.append(r)
    matching.sort(key=specificity, reverse=True)
    applied: list[dict] = []
    amount = list_paise
    if matching:
        winner, rest = matching[0], matching[1:]
        amount = _apply(winner, amount, cycle)
        applied.append(winner)
        steps.append(Step("winner", winner["id"], winner["name"], {"price_paise": amount}))
        for r in rest:
            if r["stackable"]:
                amount = _apply(r, amount, cycle)
                applied.append(r)
                steps.append(Step("stack", r["id"], r["name"], {"price_paise": amount}))
            else:
                steps.append(Step("not_stackable", r["id"], r["name"]))
    free_until = None
    if amount == 0 and applied:
        ends = [_free_until(r, facts) for r in applied if _apply(r, list_paise, cycle) == 0]
        known = [e for e in ends if e is not None]
        free_until = min(known) if known and len(known) == len(ends) else None
    steps.append(Step("final", detail={"price_paise": amount}))
    return Priced(plan["key"], cycle, list_paise, amount, applied, steps, free_until)


# --- loading rules and counts -----------------------------------------------------------------------------

RULE_COLUMNS = """id, name, status, states, city_slugs, locality_ids, bands, property_types, operator_ids, plan_keys,
    effect, value, starts_on, ends_on, first_days, first_months, max_owners, promo_code, stackable, priority, note,
    created_by, created_at, updated_at, activated_by, activated_at, ended_by, ended_at"""


def active_rules(conn: psycopg.Connection) -> list[dict]:
    return conn.execute(f"SELECT {RULE_COLUMNS} FROM pricing_rules WHERE status = 'active'").fetchall()


def redemption_counts(conn: psycopg.Connection) -> dict[UUID, tuple[int, frozenset[UUID]]]:
    rows = conn.execute("SELECT rule_id, array_agg(operator_id) AS who FROM pricing_rule_redemptions GROUP BY rule_id")
    return {r["rule_id"]: (len(r["who"]), frozenset(r["who"])) for r in rows.fetchall()}


def plans(conn: psycopg.Connection) -> list[dict]:
    return conn.execute("SELECT * FROM billing_plans ORDER BY sort").fetchall()


def plan(conn: psycopg.Connection, key: str) -> dict | None:
    return conn.execute("SELECT * FROM billing_plans WHERE key = %s", (key,)).fetchone()


def price_for(conn: psycopg.Connection, operator_id: UUID, plan_key: str, cycle: Cycle, on: date | None = None,
              promo: str | None = None) -> Priced:
    p = plan(conn, plan_key)
    if p is None:
        raise KeyError(plan_key)
    return price(owner_facts(conn, operator_id), p, cycle, on or today_ist(), active_rules(conn), promo=promo,
                 redemptions=redemption_counts(conn))


# --- GST (18% exclusive) ----------------------------------------------------------------------------------

def gst(taxable_paise: int, owner_state: str | None) -> dict:
    """CGST + SGST when the owner is in NivasGo's state, IGST otherwise. Integer paise, half up."""
    bps = settings.subscription_gst_bps
    same = (owner_state or settings.nivasgo_gst_state).lower() == settings.nivasgo_gst_state.lower()
    if same:
        half = (taxable_paise * bps // 2 + 5_000) // 10_000
        return {"cgst_paise": half, "sgst_paise": half, "igst_paise": 0}
    return {"cgst_paise": 0, "sgst_paise": 0, "igst_paise": (taxable_paise * bps + 5_000) // 10_000}


def with_gst(price_paise: int, owner_state: str | None) -> int:
    return price_paise + sum(gst(price_paise, owner_state).values())
