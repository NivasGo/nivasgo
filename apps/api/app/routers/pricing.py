"""Owner pricing (docs/adr/0031): the admin screens (plans, size categories, rules, Price check, "What changes")
and the owner's Plan & billing.

Admin: `pricing.read` (platform_admin, finance) sees everything; only `pricing.manage` (platform_admin) changes
plans and categories and creates, activates or ends rules. Every change is written to audit_log.
Owner: `plan.read` / `plan.manage` act on the active operator only (X-Operator-Id).
"""
from __future__ import annotations

from datetime import date, datetime
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field, model_validator

from app import billing, datefmt, plan_limits, pricing
from app.auth import CurrentUser, active_operator, audit, require
from app.db import get_conn
from app.errors import ApiError
from app.languages import Language
from app.pagination import Page, PageParams, decode_cursor, make_page, page_params
from app.pdf import table_pdf
from app.pdf_text import label

admin_router = APIRouter(prefix="/admin/pricing", tags=["admin"])
owner_router = APIRouter(prefix="/owner/plan", tags=["owner"])

Cycle = Literal["monthly", "annual"]
PlanKey = Field(pattern=r"^[a-z][a-z_]{1,20}$")
Band = Literal["small", "medium", "large"]
Effect = Literal["set_price", "percent_off", "amount_off", "free"]
Promo = Field(default=None, pattern=r"^[A-Za-z0-9]{4,20}$")


# --- models -------------------------------------------------------------------------------------------------

class PlanIncludes(BaseModel):
    """What a plan includes (migration 045). Limits: None = no limit. Shown to owners, not enforced yet."""
    features: list[pricing.PlanFeature] = Field(description="Feature keys, in screen order (billing.feature.<key>)")
    max_properties: int | None
    max_beds: int | None
    max_team: int | None = Field(description="Warden and staff accounts")


class BillingPlan(PlanIncludes):
    key: str
    name_en: str
    name_te: str
    monthly_paise: int
    annual_paise: int
    active: bool
    sort: int
    owners: int = Field(description="Owners on this plan now")
    updated_at: datetime


class PlanUpdateIn(BaseModel):
    monthly_paise: int = Field(ge=0, le=10_000_000)
    annual_paise: int = Field(ge=0, le=100_000_000)
    active: bool = True


class PlanIncludesIn(BaseModel):
    features: list[pricing.PlanFeature] = Field(max_length=len(pricing.PLAN_FEATURES))
    max_properties: int | None = Field(ge=1, le=10_000, description="None: no limit")
    max_beds: int | None = Field(ge=1, le=1_000_000, description="None: no limit")
    max_team: int | None = Field(ge=0, le=10_000, description="Warden and staff accounts; None: no limit")


class BillingBand(BaseModel):
    key: Band
    min_beds: int
    max_beds: int | None
    owners: int = Field(description="Owners in this category now (overrides included)")


class BandsIn(BaseModel):
    small_max: int = Field(ge=1, le=10_000, description="Small: 0 to this many beds")
    medium_max: int = Field(ge=2, le=100_000, description="Medium: up to this many; Large: above")

    @model_validator(mode="after")
    def ordered(self) -> BandsIn:
        if self.medium_max <= self.small_max:
            raise ValueError("Medium must allow more beds than Small")
        return self


class PricingOwner(BaseModel):
    operator_id: UUID
    name: str
    beds: int
    band: Band
    band_override: Band | None
    band_override_reason: str | None
    plan_key: str
    cycle: Cycle
    joined_on: date
    cities: list[str]
    over_limit_since: date | None = Field(default=None, description="Over a plan limit since (notice start)")


class BandOverrideIn(BaseModel):
    band: Band | None = Field(description="None clears the override (back to the bed count)")
    reason: str | None = Field(default=None, min_length=5, max_length=300)

    @model_validator(mode="after")
    def reason_with_band(self) -> BandOverrideIn:
        if (self.band is None) != (self.reason is None):
            raise ValueError("A reason goes with an override, and only then")
        return self


class RuleIn(BaseModel):
    name: str = Field(min_length=3, max_length=80)
    states: list[str] = Field(default=[], max_length=10)
    city_slugs: list[str] = Field(default=[], max_length=20)
    locality_ids: list[UUID] = Field(default=[], max_length=50)
    bands: list[Band] = Field(default=[], max_length=3)
    property_types: list[str] = Field(default=[], max_length=10)
    operator_ids: list[UUID] = Field(default=[], max_length=200)
    plan_keys: list[str] = Field(min_length=1, max_length=10)
    effect: Effect
    value: int | None = Field(default=None, ge=0, le=10_000_000,
                              description="set_price / amount_off: paise per month; percent_off: 1-100; free: none")
    starts_on: date | None = None
    ends_on: date | None = None
    first_days: int | None = Field(default=None, ge=1, le=730)
    first_months: int | None = Field(default=None, ge=1, le=24)
    max_owners: int | None = Field(default=None, ge=1, le=1_000_000)
    promo_code: str | None = Promo
    stackable: bool = False
    priority: int = Field(default=0, ge=-100, le=100)
    note: str | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def consistent(self) -> RuleIn:
        if "free" in self.plan_keys:
            raise ValueError("A rule never changes the Free plan")
        if (self.effect == "free") != (self.value is None):
            raise ValueError("'free' takes no value; the other effects need one")
        if self.effect == "percent_off" and not 1 <= (self.value or 0) <= 100:
            raise ValueError("Percent off is 1 to 100")
        if self.starts_on and self.ends_on and self.ends_on < self.starts_on:
            raise ValueError("The window ends before it starts")
        if self.first_days and self.first_months:
            raise ValueError("First N days or first N months, not both")
        if self.promo_code:
            self.promo_code = self.promo_code.upper()
        return self


class PricingRule(BaseModel):
    id: UUID
    name: str
    status: Literal["draft", "active", "ended"]
    states: list[str]
    city_slugs: list[str]
    locality_ids: list[UUID]
    bands: list[str]
    property_types: list[str]
    operator_ids: list[UUID]
    plan_keys: list[str]
    effect: Effect
    value: int | None
    starts_on: date | None
    ends_on: date | None
    first_days: int | None
    first_months: int | None
    max_owners: int | None
    promo_code: str | None
    stackable: bool
    priority: int
    note: str | None
    owners_counted: int = Field(description="Owners a bill has used this rule for (first-N limit)")
    created_by_name: str | None
    created_at: datetime
    activated_by_name: str | None
    activated_at: datetime | None
    ended_by_name: str | None
    ended_at: datetime | None


class CheckStep(BaseModel):
    code: str = Field(description="base | match | winner | stack | not_stackable | final | skip.<why>")
    rule_id: UUID | None
    rule_name: str | None
    price_paise: int | None = None


class OwnerFactsOut(BaseModel):
    operator_id: UUID | None = Field(description="None for a hypothetical owner")
    name: str | None
    hypothetical: bool = False
    joined_on: date
    beds: int | None = Field(description="None for a hypothetical owner (its size category is given)")
    band: Band
    band_overridden: bool
    states: list[str]
    city_slugs: list[str]
    localities: list[str]
    property_types: list[str]


class HypotheticalOwner(BaseModel):
    """An owner who doesn't exist, with one place: what would they pay?"""
    state: str = Field(min_length=2, max_length=60)
    city_slug: str | None = Field(default=None, max_length=60)
    locality_id: UUID | None = None
    band: Band
    property_type: str | None = Field(default=None, max_length=40)
    joined_on: date

    @model_validator(mode="after")
    def locality_needs_city(self) -> HypotheticalOwner:
        if self.locality_id and not self.city_slug:
            raise ValueError("A locality needs its city")
        return self


class PriceCheckRequest(BaseModel):
    operator_id: UUID | None = Field(default=None, description="A real owner, as of today's facts")
    hypothetical: HypotheticalOwner | None = Field(default=None, description="Or an owner who doesn't exist")
    plan_key: str = PlanKey
    cycle: Cycle = "monthly"
    on: date | None = Field(default=None, description="Default: today (IST)")
    promo_code: str | None = Promo
    with_draft_id: UUID | None = Field(default=None, description="Also consider this draft rule, as if active")

    @model_validator(mode="after")
    def one_owner(self) -> PriceCheckRequest:
        if (self.operator_id is None) == (self.hypothetical is None):
            raise ValueError("Give a real owner or a hypothetical one, not both")
        return self


class PriceCheck(BaseModel):
    owner: OwnerFactsOut
    plan_key: str
    cycle: Cycle
    on: date
    list_paise: int
    price_paise: int
    gst_paise: int
    total_paise: int
    free_until: date | None
    steps: list[CheckStep]


class PreviewOwner(BaseModel):
    operator_id: UUID
    name: str
    plan_key: str
    cycle: Cycle
    before_paise: int
    after_paise: int


class RulePreview(BaseModel):
    rule_id: UUID
    on: date
    owners_matching: int = Field(description="Owners the rule's 'who' matches, on any plan")
    owners_affected: int = Field(description="Owners on a plan the rule changes whose price changes")
    monthly_before_paise: int = Field(description="Monthly revenue from those owners now (annual / 12), before GST")
    monthly_after_paise: int
    monthly_change_paise: int
    sample: list[PreviewOwner] = Field(description="Up to 50 affected owners, biggest change first")


class PlanOption(PlanIncludes):
    plan_key: str
    name_en: str
    name_te: str
    cycle: Cycle
    list_paise: int
    price_paise: int
    total_paise: int = Field(description="With GST")
    free_until: date | None
    current: bool


class NextBill(BaseModel):
    on: date
    plan_key: str
    cycle: Cycle
    price_paise: int
    total_paise: int


class PriceIncrease(BaseModel):
    from_: date = Field(alias="from")
    price_paise: int | None

    model_config = {"populate_by_name": True}


class SubscriptionInvoice(BaseModel):
    id: UUID
    number: str
    plan_key: str
    cycle: Cycle
    period_start: date
    period_end: date
    list_paise: int
    discount_paise: int
    taxable_paise: int
    cgst_paise: int
    sgst_paise: int
    igst_paise: int
    total_paise: int
    issued_at: datetime
    due_on: date
    status: Literal["due", "paid", "void"]
    paid_at: datetime | None
    void_reason: str | None


class PlanLimitState(BaseModel):
    """One plan limit for the owner (docs/adr/0031 §11). Only additions beyond it are ever refused."""

    limit: Literal["properties", "beds", "team"]
    allowed: int | None = Field(description="The plan's limit; null = no limit")
    have: int
    over: bool = Field(description="More than the plan allows (from before enforcement, or after a plan change)")
    notice_started_on: date | None
    blocked_from: date | None = Field(description="From this day additions beyond the limit are refused")
    blocked: bool = Field(description="Over, and the 30 days' notice has ended: additions are refused")


class PlanLimits(BaseModel):
    plan_key: str
    plan_name_en: str
    plan_name_te: str
    limits: list[PlanLimitState]


class MyPlan(BaseModel):
    plan_key: str
    cycle: Cycle
    status: Literal["active", "grace"]
    grace_until: date | None
    period_start: date | None
    period_end: date | None
    price_paise: int
    total_paise: int
    free_until: date | None
    next_bill: NextBill | None
    pending_plan_key: str | None
    pending_cycle: Cycle | None
    increase: PriceIncrease | None
    autopay: Literal["off", "upi_autopay", "card"]
    online_available: bool = Field(description="False until a real subscription gateway is set up")
    beds: int
    band: Band
    options: list[PlanOption]
    invoices: list[SubscriptionInvoice]
    limits: list[PlanLimitState] = Field(description="Each limit: allowed, what you have, and any notice")


class PlanChoiceIn(BaseModel):
    plan_key: str = PlanKey
    cycle: Cycle = "monthly"
    promo_code: str | None = Promo


class PlanChange(BaseModel):
    change: Literal["now", "next_bill", "cancelled_change", "same"]
    invoice: SubscriptionInvoice | None
    plan: MyPlan


class AutopayIn(BaseModel):
    method: Literal["off", "upi_autopay", "card"]


class PayIn(BaseModel):
    method: Literal["upi", "card", "netbanking"]


# --- helpers ------------------------------------------------------------------------------------------------

def _rule_row(conn: psycopg.Connection, rule_id: UUID) -> dict:
    row = conn.execute(
        f"""SELECT {pricing.RULE_COLUMNS},
                   (SELECT count(*) FROM pricing_rule_redemptions x WHERE x.rule_id = r.id) AS owners_counted,
                   (SELECT name FROM users WHERE id = r.created_by) AS created_by_name,
                   (SELECT name FROM users WHERE id = r.activated_by) AS activated_by_name,
                   (SELECT name FROM users WHERE id = r.ended_by) AS ended_by_name
            FROM pricing_rules r WHERE id = %s""", (rule_id,)).fetchone()
    if row is None:
        raise ApiError(404, "pricing_rule_not_found")
    return row


def _check_refs(conn: psycopg.Connection, body: RuleIn) -> None:
    """Names in a rule must exist (a typo would silently match nobody)."""
    known = {r["key"] for r in pricing.plans(conn)}
    if not set(body.plan_keys) <= known:
        raise ApiError(422, "validation_failed", "Unknown plan")
    if body.city_slugs and conn.execute("SELECT count(*) AS n FROM cities WHERE slug = ANY(%s)",
                                        (body.city_slugs,)).fetchone()["n"] != len(set(body.city_slugs)):
        raise ApiError(422, "validation_failed", "Unknown city")
    if body.states and conn.execute("SELECT count(DISTINCT state) AS n FROM cities WHERE state = ANY(%s)",
                                    (body.states,)).fetchone()["n"] != len(set(body.states)):
        raise ApiError(422, "validation_failed", "Unknown state")
    if body.locality_ids and conn.execute("SELECT count(*) AS n FROM localities WHERE id = ANY(%s)",
                                          (body.locality_ids,)).fetchone()["n"] != len(set(body.locality_ids)):
        raise ApiError(422, "validation_failed", "Unknown locality")
    if body.property_types and conn.execute("SELECT count(*) AS n FROM property_types WHERE key = ANY(%s)",
                                            (body.property_types,)).fetchone()["n"] != len(set(body.property_types)):
        raise ApiError(422, "validation_failed", "Unknown place type")
    if body.operator_ids and conn.execute("SELECT count(*) AS n FROM operators WHERE id = ANY(%s)",
                                          (body.operator_ids,)).fetchone()["n"] != len(set(body.operator_ids)):
        raise ApiError(422, "operator_not_found")
    if body.promo_code and conn.execute(
            "SELECT 1 FROM pricing_rules WHERE promo_code = %s AND status <> 'ended'", (body.promo_code,)).fetchone():
        raise ApiError(409, "validation_failed", "That promo code is already in use")


def _hypothetical_facts(conn: psycopg.Connection, h: HypotheticalOwner) -> pricing.OwnerFacts:
    """A made-up owner with one place; the state, city, locality and type must exist and fit together."""
    if not conn.execute("SELECT 1 FROM cities WHERE state = %s", (h.state,)).fetchone():
        raise ApiError(422, "price_check_place_mismatch")
    if h.city_slug and not conn.execute("SELECT 1 FROM cities WHERE slug = %s AND state = %s",
                                        (h.city_slug, h.state)).fetchone():
        raise ApiError(422, "price_check_place_mismatch")
    if h.locality_id and not conn.execute("SELECT 1 FROM localities WHERE id = %s AND city_slug = %s",
                                          (h.locality_id, h.city_slug)).fetchone():
        raise ApiError(422, "price_check_place_mismatch")
    if h.property_type and not conn.execute("SELECT 1 FROM property_types WHERE key = %s",
                                            (h.property_type,)).fetchone():
        raise ApiError(422, "validation_failed", "Unknown place type")
    return pricing.OwnerFacts(
        operator_id=None, joined_on=h.joined_on, beds=0, band=h.band, band_overridden=False,
        states=frozenset({h.state}), city_slugs=frozenset({h.city_slug} - {None}),
        locality_ids=frozenset({h.locality_id} - {None}),
        property_types=frozenset({h.property_type} - {None}),
        places=(pricing.Place(h.state, h.city_slug, h.locality_id),))


def _facts_out(conn: psycopg.Connection, facts: pricing.OwnerFacts) -> OwnerFactsOut:
    name = None if facts.operator_id is None else conn.execute(
        "SELECT name FROM operators WHERE id = %s", (facts.operator_id,)).fetchone()["name"]
    locs = conn.execute("SELECT name FROM localities WHERE id = ANY(%s) ORDER BY name",
                        (list(facts.locality_ids),)).fetchall()
    return OwnerFactsOut(operator_id=facts.operator_id, name=name, hypothetical=facts.operator_id is None,
                         joined_on=facts.joined_on, beds=None if facts.operator_id is None else facts.beds,
                         band=facts.band, band_overridden=facts.band_overridden, states=sorted(facts.states),
                         city_slugs=sorted(facts.city_slugs), localities=[r["name"] for r in locs],
                         property_types=sorted(facts.property_types))


def _steps(q: pricing.Priced) -> list[CheckStep]:
    """The base step carries the list price; winner, stack and final the price after them."""
    return [CheckStep(code=s.code, rule_id=s.rule_id, rule_name=s.rule_name,
                      price_paise=s.detail.get("price_paise", s.detail.get("list_paise"))) for s in q.steps]


def _ordered_features(features: list[str]) -> list[str]:
    return [f for f in pricing.PLAN_FEATURES if f in set(features)]


def _monthly(paise: int, cycle: str) -> int:
    return paise // 12 if cycle == "annual" else paise


# --- admin: plans -------------------------------------------------------------------------------------------

@admin_router.get("/plans", response_model=list[BillingPlan])
def list_billing_plans(user: CurrentUser = Depends(require("pricing.read")),
                       conn: psycopg.Connection = Depends(get_conn, scope="function")):
    rows = conn.execute(
        """SELECT p.*, (SELECT count(*) FROM operator_billing b WHERE b.plan_key = p.key) AS owners
           FROM billing_plans p ORDER BY sort""").fetchall()
    return [r | {"features": _ordered_features(r["features"])} for r in rows]


@admin_router.put("/plans/{plan_key}", response_model=BillingPlan)
def update_billing_plan(plan_key: str, body: PlanUpdateIn, user: CurrentUser = Depends(require("pricing.manage")),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """A list price change. Owners on the plan keep their price until their bill at least 30 days after the
    notice the daily job sends them (docs/adr/0031)."""
    old = pricing.plan(conn, plan_key)
    if old is None:
        raise ApiError(404, "plan_not_found")
    if plan_key == "free" and (body.monthly_paise or body.annual_paise or not body.active):
        raise ApiError(422, "validation_failed", "Free stays free and available")
    conn.execute("""UPDATE billing_plans SET monthly_paise = %s, annual_paise = %s, active = %s, updated_at = now(),
                        updated_by = %s WHERE key = %s""",
                 (body.monthly_paise, body.annual_paise, body.active, user.id, plan_key))
    audit(conn, user.id, "pricing.plan_update", "billing_plan", plan_key,
          {"monthly_paise": [old["monthly_paise"], body.monthly_paise],
           "annual_paise": [old["annual_paise"], body.annual_paise], "active": [old["active"], body.active]})
    return next(p for p in list_billing_plans(user, conn) if p["key"] == plan_key)


@admin_router.put("/plans/{plan_key}/includes", response_model=BillingPlan)
def update_plan_includes(plan_key: str, body: PlanIncludesIn, user: CurrentUser = Depends(require("pricing.manage")),
                         conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The features and limits a plan includes, as owners see them on Plan & billing. Limits are shown, not
    enforced yet. Free may change here too (its price may not)."""
    old = pricing.plan(conn, plan_key)
    if old is None:
        raise ApiError(404, "plan_not_found")
    features = _ordered_features(body.features)
    conn.execute("""UPDATE billing_plans SET features = %s, max_properties = %s, max_beds = %s, max_team = %s,
                        updated_at = now(), updated_by = %s WHERE key = %s""",
                 (features, body.max_properties, body.max_beds, body.max_team, user.id, plan_key))
    audit(conn, user.id, "pricing.plan_includes_update", "billing_plan", plan_key,
          {"features": [_ordered_features(old["features"]), features],
           "max_properties": [old["max_properties"], body.max_properties],
           "max_beds": [old["max_beds"], body.max_beds], "max_team": [old["max_team"], body.max_team]})
    return next(p for p in list_billing_plans(user, conn) if p["key"] == plan_key)


# --- admin: size categories ---------------------------------------------------------------------------------

def _owner_rows(conn: psycopg.Connection, q: str | None, after: list | None, limit: int) -> list[dict]:
    return conn.execute(
        """SELECT o.id AS operator_id, o.name, (o.created_at AT TIME ZONE 'Asia/Kolkata')::date AS joined_on,
                  b.band_override, b.band_override_reason, b.plan_key, b.cycle,
                  (SELECT count(*) FROM beds bd JOIN rooms r ON r.id = bd.room_id
                   JOIN properties p ON p.id = r.property_id
                   WHERE p.operator_id = o.id AND bd.active) AS beds,
                  coalesce((SELECT array_agg(DISTINCT c.name ORDER BY c.name) FROM properties p
                            JOIN localities l ON l.id = p.locality_id JOIN cities c ON c.slug = l.city_slug
                            WHERE p.operator_id = o.id), '{}') AS cities,
                  (SELECT min(n.started_on) FROM plan_limit_notices n
                   WHERE n.operator_id = o.id AND n.cleared_at IS NULL) AS over_limit_since
           FROM operators o JOIN operator_billing b ON b.operator_id = o.id
           WHERE (%(q)s::text IS NULL OR o.name ILIKE '%%' || %(q)s || '%%')
             AND (%(a_name)s::text IS NULL OR (o.name, o.id) > (%(a_name)s, %(a_id)s::uuid))
           ORDER BY o.name, o.id LIMIT %(n)s""",
        {"q": q, "a_name": after[0] if after else None, "a_id": after[1] if after else None, "n": limit}).fetchall()


@admin_router.get("/bands", response_model=list[BillingBand])
def list_billing_bands(user: CurrentUser = Depends(require("pricing.read")),
                       conn: psycopg.Connection = Depends(get_conn, scope="function")):
    bands = pricing.load_bands(conn)
    counts = {b["key"]: 0 for b in bands}
    for r in _owner_rows(conn, None, None, 100_000):
        counts[r["band_override"] or pricing.band_for(r["beds"], bands)] += 1
    return [{**b, "owners": counts[b["key"]]} for b in bands]


@admin_router.put("/bands", response_model=list[BillingBand])
def update_billing_bands(body: BandsIn, user: CurrentUser = Depends(require("pricing.manage")),
                         conn: psycopg.Connection = Depends(get_conn, scope="function")):
    old = pricing.load_bands(conn)
    conn.execute("""UPDATE billing_bands SET min_beds = v.min_beds, max_beds = v.max_beds, updated_at = now(),
                        updated_by = %s
                    FROM (VALUES ('small', 0, %s::int), ('medium', %s::int + 1, %s::int),
                                 ('large', %s::int + 1, NULL::int))
                         AS v(key, min_beds, max_beds) WHERE billing_bands.key = v.key""",
                 (user.id, body.small_max, body.small_max, body.medium_max, body.medium_max))
    audit(conn, user.id, "pricing.bands_update", "billing_bands", None,
          {"before": {b["key"]: [b["min_beds"], b["max_beds"]] for b in old},
           "after": {"small_max": body.small_max, "medium_max": body.medium_max}})
    return list_billing_bands(user, conn)


@admin_router.get("/owners", response_model=Page[PricingOwner])
def list_pricing_owners(q: str | None = Query(default=None, min_length=2, max_length=60),
                        page: PageParams = Depends(page_params), user: CurrentUser = Depends(require("pricing.read")),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Owners (business names only, no phone) with their beds, category and plan."""
    after = decode_cursor(page.cursor, scope="pricing_owners")
    rows = _owner_rows(conn, q, after, page.limit + 1)
    bands = pricing.load_bands(conn)
    for r in rows:
        r["band"] = r["band_override"] or pricing.band_for(r["beds"], bands)
    return make_page(rows, page.limit, scope="pricing_owners", key=lambda r: [r["name"], str(r["operator_id"])])


@admin_router.put("/owners/{operator_id}/band", response_model=PricingOwner)
def set_owner_band(operator_id: UUID, body: BandOverrideIn, user: CurrentUser = Depends(require("pricing.manage")),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    if not conn.execute("SELECT 1 FROM operators WHERE id = %s", (operator_id,)).fetchone():
        raise ApiError(404, "operator_not_found")
    billing.billing_row(conn, operator_id)
    conn.execute("""UPDATE operator_billing SET band_override = %s, band_override_reason = %s, updated_at = now()
                    WHERE operator_id = %s""", (body.band, body.reason, operator_id))
    audit(conn, user.id, "pricing.band_override", "operator", str(operator_id),
          {"band": body.band, "reason": body.reason})
    row = next(r for r in _owner_rows(conn, None, None, 100_000) if r["operator_id"] == operator_id)
    row["band"] = row["band_override"] or pricing.band_for(row["beds"], pricing.load_bands(conn))
    return row


# --- admin: rules -------------------------------------------------------------------------------------------

@admin_router.get("/rules", response_model=Page[PricingRule])
def list_pricing_rules(status: Literal["draft", "active", "ended"] | None = None,
                       page: PageParams = Depends(page_params), user: CurrentUser = Depends(require("pricing.read")),
                       conn: psycopg.Connection = Depends(get_conn, scope="function")):
    after = decode_cursor(page.cursor, scope="pricing_rules")
    ids = conn.execute(
        """SELECT id, created_at FROM pricing_rules WHERE (%(s)s::text IS NULL OR status = %(s)s)
             AND (%(a)s::timestamptz IS NULL OR (created_at, id) < (%(a)s, %(ai)s::uuid))
           ORDER BY created_at DESC, id DESC LIMIT %(n)s""",
        {"s": status, "a": after[0] if after else None, "ai": after[1] if after else None,
         "n": page.limit + 1}).fetchall()
    rows = [_rule_row(conn, r["id"]) for r in ids]
    return make_page(rows, page.limit, scope="pricing_rules",
                     key=lambda r: [r["created_at"].isoformat(), str(r["id"])])


@admin_router.post("/rules", response_model=PricingRule, status_code=201)
def create_pricing_rule(body: RuleIn, user: CurrentUser = Depends(require("pricing.manage")),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """A new rule is a draft: it changes no price until it is activated."""
    _check_refs(conn, body)
    row = conn.execute(
        """INSERT INTO pricing_rules (name, states, city_slugs, locality_ids, bands, property_types, operator_ids,
               plan_keys, effect, value, starts_on, ends_on, first_days, first_months, max_owners, promo_code,
               stackable, priority, note, created_by)
           VALUES (%(name)s, %(states)s, %(city_slugs)s, %(locality_ids)s, %(bands)s, %(property_types)s,
               %(operator_ids)s, %(plan_keys)s, %(effect)s, %(value)s, %(starts_on)s, %(ends_on)s, %(first_days)s,
               %(first_months)s, %(max_owners)s, %(promo_code)s, %(stackable)s, %(priority)s, %(note)s, %(by)s)
           RETURNING id""", body.model_dump() | {"by": user.id}).fetchone()
    audit(conn, user.id, "pricing.rule_create", "pricing_rule", str(row["id"]), body.model_dump(mode="json"))
    return _rule_row(conn, row["id"])


@admin_router.get("/rules/{rule_id}", response_model=PricingRule)
def get_pricing_rule(rule_id: UUID, user: CurrentUser = Depends(require("pricing.read")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    return _rule_row(conn, rule_id)


@admin_router.put("/rules/{rule_id}", response_model=PricingRule)
def update_pricing_rule(rule_id: UUID, body: RuleIn, user: CurrentUser = Depends(require("pricing.manage")),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Drafts only (the database refuses changes to an active or ended rule)."""
    if _rule_row(conn, rule_id)["status"] != "draft":
        raise ApiError(409, "pricing_rule_not_draft")
    conn.execute("UPDATE pricing_rules SET promo_code = NULL WHERE id = %s", (rule_id,))  # its own code may stay
    _check_refs(conn, body)
    conn.execute(
        """UPDATE pricing_rules SET name = %(name)s, states = %(states)s, city_slugs = %(city_slugs)s,
               locality_ids = %(locality_ids)s, bands = %(bands)s, property_types = %(property_types)s,
               operator_ids = %(operator_ids)s, plan_keys = %(plan_keys)s, effect = %(effect)s, value = %(value)s,
               starts_on = %(starts_on)s, ends_on = %(ends_on)s, first_days = %(first_days)s,
               first_months = %(first_months)s, max_owners = %(max_owners)s, promo_code = %(promo_code)s,
               stackable = %(stackable)s, priority = %(priority)s, note = %(note)s, updated_at = now()
           WHERE id = %(id)s""", body.model_dump() | {"id": rule_id})
    audit(conn, user.id, "pricing.rule_update", "pricing_rule", str(rule_id), body.model_dump(mode="json"))
    return _rule_row(conn, rule_id)


@admin_router.post("/rules/{rule_id}/activate", response_model=PricingRule)
def activate_pricing_rule(rule_id: UUID, user: CurrentUser = Depends(require("pricing.manage")),
                          conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """From now on bills and quotes use it. A price that goes up because of it still waits 30 days' notice."""
    rule = _rule_row(conn, rule_id)
    if rule["status"] != "draft":
        raise ApiError(409, "pricing_rule_not_draft")
    impact = _preview(conn, rule)
    conn.execute("""UPDATE pricing_rules SET status = 'active', activated_by = %s, activated_at = now(),
                        updated_at = now() WHERE id = %s""", (user.id, rule_id))
    audit(conn, user.id, "pricing.rule_activate", "pricing_rule", str(rule_id),
          {"name": rule["name"], "owners_affected": impact.owners_affected,
           "monthly_change_paise": impact.monthly_change_paise})
    return _rule_row(conn, rule_id)


@admin_router.post("/rules/{rule_id}/end", response_model=PricingRule)
def end_pricing_rule(rule_id: UUID, user: CurrentUser = Depends(require("pricing.manage")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Stops new bills using it. Owners whose price goes up because of it get 30 days' notice first."""
    rule = _rule_row(conn, rule_id)
    if rule["status"] != "active":
        raise ApiError(409, "pricing_rule_not_active")
    conn.execute("""UPDATE pricing_rules SET status = 'ended', ended_by = %s, ended_at = now(), updated_at = now()
                    WHERE id = %s""", (user.id, rule_id))
    audit(conn, user.id, "pricing.rule_end", "pricing_rule", str(rule_id), {"name": rule["name"]})
    return _rule_row(conn, rule_id)


def _preview(conn: psycopg.Connection, rule: dict, on: date | None = None) -> RulePreview:
    """What changes for owners on a plan the rule changes: today's price with the active rules, with and
    without this one (a draft is added as if active; an active or ended rule is compared with it removed)."""
    on = on or pricing.today_ist()
    others = [r for r in pricing.active_rules(conn) if r["id"] != rule["id"]]
    with_it = others + [rule | {"status": "active"}]
    redemptions = pricing.redemption_counts(conn)
    bands = pricing.load_bands(conn)
    plans = {p["key"]: p for p in pricing.plans(conn)}
    matching = affected = before_total = after_total = 0
    sample: list[PreviewOwner] = []
    owners = conn.execute("""SELECT b.operator_id, b.plan_key, b.cycle, b.promo_code, o.name FROM operator_billing b
                             JOIN operators o ON o.id = b.operator_id""").fetchall()
    for o in owners:
        facts = pricing.owner_facts(conn, o["operator_id"], bands)
        any_plan = next(iter(rule["plan_keys"]))
        reason = pricing.why_not(rule, facts, any_plan, on, rule["promo_code"], frozenset(), 0)
        if reason in (None, "skip.limit_reached", "skip.promo", "skip.not_started", "skip.ended",
                      "skip.joining_window"):
            matching += 1  # 'who' matches (dates and limits aside)
        if o["plan_key"] not in rule["plan_keys"]:
            continue
        p = plans[o["plan_key"]]
        before = pricing.price(facts, p, o["cycle"], on, others, promo=o["promo_code"], redemptions=redemptions)
        after = pricing.price(facts, p, o["cycle"], on, with_it, promo=o["promo_code"], redemptions=redemptions)
        if before.price_paise == after.price_paise:
            continue
        affected += 1
        before_total += _monthly(before.price_paise, o["cycle"])
        after_total += _monthly(after.price_paise, o["cycle"])
        sample.append(PreviewOwner(operator_id=o["operator_id"], name=o["name"], plan_key=o["plan_key"],
                                   cycle=o["cycle"], before_paise=before.price_paise, after_paise=after.price_paise))
    sample.sort(key=lambda s: abs(s.after_paise - s.before_paise), reverse=True)
    return RulePreview(rule_id=rule["id"], on=on, owners_matching=matching, owners_affected=affected,
                       monthly_before_paise=before_total, monthly_after_paise=after_total,
                       monthly_change_paise=after_total - before_total, sample=sample[:50])


@admin_router.get("/rules/{rule_id}/preview", response_model=RulePreview)
def preview_pricing_rule(rule_id: UUID, on: date | None = None, user: CurrentUser = Depends(require("pricing.read")),
                         conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """"What changes": owners affected and the monthly revenue impact (before GST)."""
    return _preview(conn, _rule_row(conn, rule_id), on)


@admin_router.post("/check", response_model=PriceCheck)
def price_check(body: PriceCheckRequest, user: CurrentUser = Depends(require("pricing.read")),
                conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Price check, step by step: the owner's facts, every active rule and why it does or doesn't apply, the
    winner, stackable rules, the price and GST. For a real owner (today's facts) or a hypothetical one (state,
    city, locality, size category, place type, join date)."""
    if body.operator_id and not conn.execute("SELECT 1 FROM operators WHERE id = %s", (body.operator_id,)).fetchone():
        raise ApiError(404, "operator_not_found")
    p = pricing.plan(conn, body.plan_key)
    if p is None:
        raise ApiError(404, "plan_not_found")
    rules = pricing.active_rules(conn)
    if body.with_draft_id:
        draft = _rule_row(conn, body.with_draft_id)
        rules = [r for r in rules if r["id"] != draft["id"]] + [draft | {"status": "active"}]
    on = body.on or pricing.today_ist()
    if body.hypothetical:
        facts = _hypothetical_facts(conn, body.hypothetical)
        state = body.hypothetical.state
    else:
        facts = pricing.owner_facts(conn, body.operator_id)
        state = billing.owner_state(conn, body.operator_id)
    q = pricing.price(facts, p, body.cycle, on, rules, promo=body.promo_code,
                      redemptions=pricing.redemption_counts(conn))
    total = pricing.with_gst(q.price_paise, state)
    return PriceCheck(owner=_facts_out(conn, facts), plan_key=p["key"], cycle=body.cycle, on=on,
                      list_paise=q.list_paise, price_paise=q.price_paise, gst_paise=total - q.price_paise,
                      total_paise=total, free_until=q.free_until, steps=_steps(q))


# --- owner: Plan & billing ----------------------------------------------------------------------------------

def _my_plan(conn: psycopg.Connection, operator_id: UUID) -> dict:
    return {**billing.summary(conn, operator_id), "limits": plan_limits.sync(conn, operator_id)}


@owner_router.get("", response_model=MyPlan)
def get_my_plan(user: CurrentUser = Depends(require("plan.read")),
                conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Plan, price (and with GST), free-period end, next bill, GST invoices, and every plan's price for you."""
    return _my_plan(conn, active_operator(user))


@owner_router.get("/limits", response_model=PlanLimits)
def get_my_plan_limits(user: CurrentUser = Depends(require("plan.read")),
                       conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Each plan limit: what the plan allows, what you have, and (when over) the 30 days' notice. Only additions
    beyond a limit are ever refused (docs/adr/0031 §11)."""
    op = active_operator(user)
    limits = plan_limits.sync(conn, op)
    plan = pricing.plan(conn, plan_limits.plan_limits(conn, op)[0])
    return {"plan_key": plan["key"], "plan_name_en": plan["name_en"], "plan_name_te": plan["name_te"],
            "limits": limits}


@owner_router.post("", response_model=PlanChange)
def choose_my_plan(body: PlanChoiceIn, user: CurrentUser = Depends(require("plan.manage")),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Upgrade: from today, with a credit for the unused days already paid. Downgrade: from the next bill."""
    op = active_operator(user)
    promo = body.promo_code.upper() if body.promo_code else None
    if promo:
        q = billing.quote(conn, op, body.plan_key, body.cycle, promo)
        if not any(r["promo_code"] == promo for r in q.applied):
            raise ApiError(422, "promo_invalid")
    result = billing.choose_plan(conn, op, body.plan_key, body.cycle, promo, user.id)
    return {**result, "plan": _my_plan(conn, op)}


@owner_router.put("/autopay", response_model=MyPlan)
def set_my_autopay(body: AutopayIn, user: CurrentUser = Depends(require("plan.manage")),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """UPI AutoPay or card through the gateway, charged on each bill date."""
    op = active_operator(user)
    billing.set_autopay(conn, op, body.method, user.id)
    return _my_plan(conn, op)


def _my_invoice(conn: psycopg.Connection, operator_id: UUID, invoice_id: UUID) -> dict:
    row = conn.execute("SELECT * FROM subscription_invoices WHERE id = %s AND operator_id = %s",
                       (invoice_id, operator_id)).fetchone()
    if row is None:  # another owner's bill is a 404, like a missing one
        raise ApiError(404, "invoice_not_found")
    return row


@owner_router.post("/invoices/{invoice_id}/pay", response_model=MyPlan)
def pay_my_invoice(invoice_id: UUID, body: PayIn, user: CurrentUser = Depends(require("plan.manage")),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Pay a due bill. Local and QA: the simulated gateway, paid at once. A real gateway's subscription
    payment page is not wired yet: payments_unavailable."""
    op = active_operator(user)
    inv = _my_invoice(conn, op, invoice_id)
    if inv["status"] != "due":
        raise ApiError(409, "invoice_not_due")
    if not billing.simulated_payments():
        raise ApiError(503, "payments_unavailable")
    import uuid as _uuid

    billing.mark_paid(conn, inv, body.method, "simulated", f"sim_{_uuid.uuid4().hex[:20]}")
    audit(conn, user.id, "billing.invoice_pay", "subscription_invoice", str(invoice_id), {"method": body.method})
    return _my_plan(conn, op)


def invoice_pdf(conn: psycopg.Connection, inv: dict, language: str) -> bytes:
    from app.config import settings

    op = conn.execute("SELECT name FROM operators WHERE id = %s", (inv["operator_id"],)).fetchone()
    plan_row = pricing.plan(conn, inv["plan_key"])
    plan_name = plan_row["name_te"] if language == "te" else plan_row["name_en"]
    r = billing.rupees
    lbl = lambda name: label(name, language)  # noqa: E731
    day = lambda d: datefmt.full_day(d, language)  # noqa: E731
    cycle = lbl({"monthly": "PLAN_INV_MONTHLY", "annual": "PLAN_INV_ANNUAL"}[inv["cycle"]])
    rows = [[lbl("PLAN_INV_LINE").format(plan=plan_name, cycle=cycle, start=day(inv["period_start"]),
                                         end=day(inv["period_end"])), inv["sac_code"], r(inv["list_paise"])]]
    if inv["discount_paise"]:
        rows.append([lbl("PLAN_INV_DISCOUNT"), "", "-" + r(inv["discount_paise"])])
    rows.append([lbl("PLAN_INV_TAXABLE"), "", r(inv["taxable_paise"])])
    if inv["igst_paise"]:
        rows.append(["IGST 18%", "", r(inv["igst_paise"])])
    else:
        rows += [["CGST 9%", "", r(inv["cgst_paise"])], ["SGST 9%", "", r(inv["sgst_paise"])]]
    status = lbl({"due": "PLAN_INV_DUE", "paid": "PLAN_INV_PAID", "void": "PLAN_INV_VOID"}[inv["status"]])
    subtitle = (f"{inv['number']} · {day(inv['issued_at'])} · {status}\n"
                f"{lbl('PLAN_INV_FROM')}: {settings.nivasgo_legal_name}, GSTIN "
                f"{inv['seller_gstin'] or lbl('PLAN_INV_APPLIED')} · "
                f"{lbl('PLAN_INV_TO')}: {inv['buyer_legal_name'] or op['name']}"
                + (f", GSTIN {inv['buyer_gstin']}" if inv["buyer_gstin"] else "")
                + f" · {lbl('PLAN_INV_PLACE')}: {inv['place_of_supply']}")
    return table_pdf(title=lbl("PLAN_INV_TITLE"), subtitle=subtitle,
                     columns=[(lbl("PLAN_INV_DESC"), False), ("SAC", False), (lbl("PLAN_INV_AMOUNT"), True)],
                     rows=rows, total=[lbl("TOTAL"), "", r(inv["total_paise"])], footer=f"NivasGo · {inv['number']}",
                     language=language)


@owner_router.get("/invoices/{invoice_id}/invoice.pdf", response_class=Response,
                  responses={200: {"description": "GST tax invoice, PDF",
                                   "content": {"application/pdf": {"schema": {"type": "string", "format": "binary"}}}}})
def my_invoice_pdf(invoice_id: UUID, language: Language = "en",
                   user: CurrentUser = Depends(require("plan.read")),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    inv = _my_invoice(conn, active_operator(user), invoice_id)
    return Response(invoice_pdf(conn, inv, language), media_type="application/pdf", headers={
        "Content-Disposition": f'attachment; filename="{inv["number"].replace("/", "-")}.pdf"',
        "Cache-Control": "no-store"})
