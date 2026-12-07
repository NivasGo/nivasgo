"""Owner plans over time (docs/adr/0031): choosing a plan, bills, paying, and the daily billing job.

- **Upgrade** (a higher plan, or monthly -> annual): starts today, with a credit for the unused part of the
  period already paid. **Downgrade** (a lower plan, Free, or annual -> monthly): from the next bill date.
- **Price lock**: a period's price is fixed when it starts. A higher price at renewal (the plan's list price
  went up, or an admin ended a rule the owner had) applies only after 30 days' notice by email and in the
  app; until then the owner keeps the old basis. A free or discount period ending on its own published
  date is not an increase: owners get reminders 7 and 1 days before it ends.
- **Unpaid**: 7 days' grace, then Free. Listings stay, tenant data is never locked, read access stays.
- **Payment**: UPI AutoPay or card through the gateway. Only the simulated gateway can take a subscription
  payment today (local and QA); a real provider answers `payments_unavailable` until its subscription
  adapter exists (go-live config lists it).

Money is integer paise; amounts are before GST unless a name says `total`.
"""
from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta
from uuid import UUID

import psycopg

from app import pricing
from app.auth import audit
from app.config import settings
from app.errors import ApiError
from app.notifications.service import notify
from app.pricing import Cycle, add_months, today_ist

NOTICE_DAYS = 30

# GST state codes (first two digits of a GSTIN) for the states we serve; others fall back to the properties.
GST_STATE_CODES = {"36": "Telangana", "37": "Andhra Pradesh", "29": "Karnataka", "33": "Tamil Nadu",
                   "27": "Maharashtra"}


def period_end(start: date, cycle: Cycle) -> date:
    return add_months(start, 12 if cycle == "annual" else 1)


def billing_row(conn: psycopg.Connection, operator_id: UUID, *, lock: bool = False) -> dict:
    conn.execute("INSERT INTO operator_billing (operator_id) VALUES (%s) ON CONFLICT DO NOTHING", (operator_id,))
    return conn.execute("SELECT * FROM operator_billing WHERE operator_id = %s" + (" FOR UPDATE" if lock else ""),
                        (operator_id,)).fetchone()


def owner_state(conn: psycopg.Connection, operator_id: UUID) -> str | None:
    """Place of supply: the GSTIN's state if the owner has one, else the state most of their properties are in."""
    op = conn.execute("SELECT gstin FROM operators WHERE id = %s", (operator_id,)).fetchone()
    if op and op["gstin"] and op["gstin"][:2] in GST_STATE_CODES:
        return GST_STATE_CODES[op["gstin"][:2]]
    row = conn.execute(
        """SELECT c.state FROM properties p JOIN localities l ON l.id = p.locality_id
               JOIN cities c ON c.slug = l.city_slug
           WHERE p.operator_id = %s GROUP BY c.state ORDER BY count(*) DESC, c.state LIMIT 1""",
        (operator_id,)).fetchone()
    return row["state"] if row else None


def _owner_contact(conn: psycopg.Connection, operator_id: UUID) -> dict | None:
    """The owner (the grant holder) to tell: their language, verified email and user id."""
    return conn.execute(
        """SELECT u.id, u.language, u.email, u.email_verified_at FROM role_grants g JOIN users u ON u.id = g.user_id
           WHERE g.operator_id = %s AND g.role = 'owner' AND g.revoked_at IS NULL AND u.active
           ORDER BY g.granted_at LIMIT 1""", (operator_id,)).fetchone()


def _tell(conn: psycopg.Connection, operator_id: UUID, kind: str, about: str, event: str, variables: dict,
          localized: dict[str, dict] | None = None) -> bool:
    """Each notice once per (owner, kind, what it is about). Email (verified) and the app. `localized` adds
    variables in the owner's language ({"en": {...}, "te": {...}})."""
    sent = conn.execute(
        "INSERT INTO billing_notices (operator_id, kind, about) VALUES (%s,%s,%s) ON CONFLICT DO NOTHING RETURNING 1",
        (operator_id, kind, about)).fetchone()
    if not sent:
        return False
    who = _owner_contact(conn, operator_id)
    if not who:
        return True
    language = who["language"] if who["language"] in ("en", "te") else "en"
    link = f"{settings.web_base_url}/owner/billing"
    variables = {**variables, **(localized or {}).get(language, {})}
    if who["email"] and who["email_verified_at"]:
        notify(conn, event_key=event, channels=["email_ses"], language=language, variables={**variables, "link": link},
               to_email=who["email"], user_id=who["id"], dedupe_key=f"{event}:{kind}:{operator_id}:{about}:email")
    notify(conn, event_key=event, channels=["push_expo"], language=language, variables={"link": link},
           user_id=who["id"], dedupe_key=f"{event}:{kind}:{operator_id}:{about}:push")
    return True


def rupees(paise: int) -> str:
    """₹1,38,500 / ₹199 (Indian grouping) for message text."""
    whole, part = divmod(paise, 100)
    s = str(whole)
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        s = ",".join(groups) + "," + tail
    return f"₹{s}" + (f".{part:02d}" if part else "")


def day_text(d: date) -> str:
    return f"{d.strftime('%a')}, {d.day} {d.strftime('%b')}"


# --- invoices -----------------------------------------------------------------------------------------------

def _next_number(conn: psycopg.Connection, on: date) -> str:
    fy = conn.execute("SELECT right(financial_year(%s::date), 5) AS fy", (on,)).fetchone()["fy"]  # '26-27'
    n = conn.execute(
        """INSERT INTO subscription_invoice_counters (fy, last_number) VALUES (%s, 1)
           ON CONFLICT (fy) DO UPDATE SET last_number = subscription_invoice_counters.last_number + 1
           RETURNING last_number""", (fy,)).fetchone()["last_number"]
    return f"NGS/{fy}/{n:06d}"


def issue_invoice(conn: psycopg.Connection, operator_id: UUID, plan_key: str, cycle: Cycle, start: date,
                  end: date, list_paise: int, price_paise: int, rule_ids: list[UUID]) -> dict:
    state = owner_state(conn, operator_id)
    tax = pricing.gst(price_paise, state)
    op = conn.execute("SELECT legal_name, gstin FROM operators WHERE id = %s", (operator_id,)).fetchone()
    return conn.execute(
        """INSERT INTO subscription_invoices (number, operator_id, plan_key, cycle, period_start, period_end,
               list_paise, discount_paise, taxable_paise, cgst_paise, sgst_paise, igst_paise, total_paise, rule_ids,
               seller_gstin, sac_code, buyer_legal_name, buyer_gstin, place_of_supply, due_on)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *""",
        (_next_number(conn, start), operator_id, plan_key, cycle, start, end, list_paise, list_paise - price_paise,
         price_paise, tax["cgst_paise"], tax["sgst_paise"], tax["igst_paise"], price_paise + sum(tax.values()),
         rule_ids, settings.nivasgo_gstin or None, settings.subscription_sac, op["legal_name"], op["gstin"],
         state or settings.nivasgo_gst_state, start)).fetchone()


def _redeem(conn: psycopg.Connection, operator_id: UUID, rule_ids: list[UUID]) -> None:
    for rid in rule_ids:
        conn.execute("""INSERT INTO pricing_rule_redemptions (rule_id, operator_id) VALUES (%s,%s)
                        ON CONFLICT DO NOTHING""",
                     (rid, operator_id))


def simulated_payments() -> bool:
    return settings.payments_provider == "simulated" and not settings.is_production


def mark_paid(conn: psycopg.Connection, invoice: dict, via: str, provider: str, provider_payment_id: str) -> bool:
    """Idempotent: a repeated payment id changes nothing. Ends a grace period."""
    if conn.execute("SELECT 1 FROM subscription_invoices WHERE provider_payment_id = %s",
                    (provider_payment_id,)).fetchone():
        return False
    row = conn.execute(
        """UPDATE subscription_invoices SET status = 'paid', paid_at = now(), paid_via = %s, provider = %s,
               provider_payment_id = %s WHERE id = %s AND status = 'due' RETURNING *""",
        (via, provider, provider_payment_id, invoice["id"])).fetchone()
    if not row:
        return False
    conn.execute("""UPDATE operator_billing SET status = 'active', grace_until = NULL, updated_at = now()
                    WHERE operator_id = %s AND status = 'grace'""", (row["operator_id"],))
    audit(conn, None, "billing.invoice_paid", "subscription_invoice", str(row["id"]),
          {"number": row["number"], "total_paise": row["total_paise"], "via": via})
    _tell(conn, row["operator_id"], "paid", row["number"], "billing.paid",
          {"number": row["number"], "amount": rupees(row["total_paise"])})
    return True


def _charge_autopay(conn: psycopg.Connection, invoice: dict, method: str) -> bool:
    """AutoPay at renewal. Simulated gateway: succeeds at once. Real providers: not yet (the bill stays due)."""
    if not simulated_payments():
        return False
    return mark_paid(conn, invoice, method, "simulated", f"sim_{uuid.uuid4().hex[:20]}")


# --- choosing a plan ----------------------------------------------------------------------------------------

def _rank(plan_row: dict, cycle: str) -> tuple[int, int]:
    return (plan_row["sort"], 1 if cycle == "annual" else 0)


def quote(conn: psycopg.Connection, operator_id: UUID, plan_key: str, cycle: Cycle, promo: str | None = None,
          on: date | None = None) -> pricing.Priced:
    return pricing.price_for(conn, operator_id, plan_key, cycle, on, promo)


def unused_credit(b: dict, on: date) -> int:
    """The unused part of the period already priced (whole days), in paise."""
    if b["plan_key"] == "free" or not b["period_start"] or not b["locked_price_paise"]:
        return 0
    total = (b["period_end"] - b["period_start"]).days
    left = max(0, (b["period_end"] - on).days)
    return b["locked_price_paise"] * left // total if total else 0


def choose_plan(conn: psycopg.Connection, operator_id: UUID, plan_key: str, cycle: Cycle, promo: str | None,
                actor_id: UUID) -> dict:
    """The owner picks a plan. Returns {"change": "now"|"next_bill"|"cancelled_change"|"same", "invoice": ...}."""
    new_plan = pricing.plan(conn, plan_key)
    if not new_plan or not new_plan["active"]:
        raise ApiError(404, "plan_not_found")
    b = billing_row(conn, operator_id, lock=True)
    if conn.execute("SELECT 1 FROM subscription_invoices WHERE operator_id = %s AND status = 'due'",
                    (operator_id,)).fetchone():
        raise ApiError(409, "billing_invoice_due")
    cur = pricing.plan(conn, b["plan_key"])
    on = today_ist()
    if (plan_key, cycle) == (b["plan_key"], b["cycle"]):
        if b["pending_plan_key"]:  # choosing the current plan again cancels a downgrade
            conn.execute("""UPDATE operator_billing SET pending_plan_key = NULL, pending_cycle = NULL,
                                updated_at = now()
                            WHERE operator_id = %s""", (operator_id,))
            audit(conn, actor_id, "billing.change_cancelled", "operator", str(operator_id), {})
            return {"change": "cancelled_change", "invoice": None}
        return {"change": "same", "invoice": None}
    upgrade = b["plan_key"] == "free" or _rank(new_plan, cycle) > _rank(cur, b["cycle"])
    if plan_key == "free" or not upgrade:
        if b["plan_key"] == "free":
            return {"change": "same", "invoice": None}
        conn.execute("""UPDATE operator_billing SET pending_plan_key = %s, pending_cycle = %s, updated_at = now()
                        WHERE operator_id = %s""", (plan_key, cycle, operator_id))
        audit(conn, actor_id, "billing.downgrade_scheduled", "operator", str(operator_id),
              {"from": b["plan_key"], "to": plan_key, "cycle": cycle, "on": b["period_end"].isoformat()})
        return {"change": "next_bill", "invoice": None}
    # Upgrade: starts today, credit for the unused part of the current period.
    q = quote(conn, operator_id, plan_key, cycle, promo, on)
    credit = min(unused_credit(b, on), q.price_paise)
    charge = q.price_paise - credit
    end = period_end(on, cycle)
    invoice = None
    if charge > 0:
        invoice = issue_invoice(conn, operator_id, plan_key, cycle, on, end, q.list_paise, charge, q.rule_ids)
    _redeem(conn, operator_id, q.rule_ids)
    conn.execute(
        """UPDATE operator_billing SET plan_key = %s, cycle = %s, period_start = %s, period_end = %s,
               locked_price_paise = %s, locked_rule_ids = %s, pending_plan_key = NULL, pending_cycle = NULL,
               promo_code = %s, increase_notice_at = NULL, increase_notice_paise = NULL, updated_at = now()
           WHERE operator_id = %s""",
        (plan_key, cycle, on, end, q.price_paise, q.rule_ids, (promo or "").upper() or None, operator_id))
    audit(conn, actor_id, "billing.plan_changed", "operator", str(operator_id),
          {"from": b["plan_key"], "to": plan_key, "cycle": cycle, "price_paise": q.price_paise,
           "credit_paise": credit, "rules": [str(r) for r in q.rule_ids]})
    if invoice and b["autopay"] != "off":
        _charge_autopay(conn, invoice, b["autopay"])
        invoice = conn.execute("SELECT * FROM subscription_invoices WHERE id = %s", (invoice["id"],)).fetchone()
    return {"change": "now", "invoice": invoice}


def set_autopay(conn: psycopg.Connection, operator_id: UUID, method: str, actor_id: UUID) -> None:
    if method != "off" and not simulated_payments():
        raise ApiError(503, "payments_unavailable")
    billing_row(conn, operator_id)
    conn.execute("UPDATE operator_billing SET autopay = %s, updated_at = now() WHERE operator_id = %s",
                 (method, operator_id))
    audit(conn, actor_id, "billing.autopay", "operator", str(operator_id), {"method": method})


# --- the daily job ------------------------------------------------------------------------------------------

def _renewal_price(conn: psycopg.Connection, b: dict, on: date, rules: list[dict], redemptions: dict,
                   bands: list[dict]) -> tuple[pricing.Priced, bool]:
    """The next period's price and whether it is an increase that needs 30 days' notice."""
    plan_key = b["pending_plan_key"] or b["plan_key"]
    cycle = b["pending_cycle"] or b["cycle"]
    p = pricing.plan(conn, plan_key)
    facts = pricing.owner_facts(conn, b["operator_id"], bands)
    q = pricing.price(facts, p, cycle, on, rules, promo=b["promo_code"], redemptions=redemptions)
    if b["pending_plan_key"] or q.price_paise <= (b["locked_price_paise"] or 0):
        return q, False  # the owner chose the change, or it costs the same or less
    # Was it an increase someone decided (list price up, or a rule the owner had was ended by an admin)?
    locked_list = (p["annual_paise"] if cycle == "annual" else p["monthly_paise"])
    lost = [r for r in b["locked_rule_ids"] if r not in q.rule_ids]
    ended_by_admin = conn.execute(
        "SELECT id FROM pricing_rules WHERE id = ANY(%s) AND status = 'ended'", (lost,)).fetchall() if lost else []
    prev_list = conn.execute(
        """SELECT list_paise FROM subscription_invoices WHERE operator_id = %s AND plan_key = %s AND cycle = %s
           ORDER BY issued_at DESC LIMIT 1""", (b["operator_id"], plan_key, cycle)).fetchone()
    list_rose = prev_list is not None and locked_list > prev_list["list_paise"]
    return q, bool(ended_by_admin) or list_rose


def _old_basis(conn: psycopg.Connection, b: dict, on: date, rules: list[dict], redemptions: dict,
               bands: list[dict]) -> pricing.Priced:
    """The renewal price as if nothing had been decided since the lock: the last list price and the rules the
    owner had (even if an admin ended them), still subject to their own dates."""
    p = pricing.plan(conn, b["plan_key"])
    prev = conn.execute(
        """SELECT list_paise FROM subscription_invoices WHERE operator_id = %s AND plan_key = %s AND cycle = %s
           ORDER BY issued_at DESC LIMIT 1""", (b["operator_id"], b["plan_key"], b["cycle"])).fetchone()
    kept = conn.execute(f"SELECT {pricing.RULE_COLUMNS} FROM pricing_rules WHERE id = ANY(%s)",
                        (b["locked_rule_ids"],)).fetchall()
    as_active = [r | {"status": "active"} for r in kept]
    facts = pricing.owner_facts(conn, b["operator_id"], bands)
    others = [r for r in rules if r["id"] not in b["locked_rule_ids"]]
    return pricing.price(facts, p, b["cycle"], on, others + as_active,
                         promo=b["promo_code"], redemptions=redemptions,
                         list_override=prev["list_paise"] if prev else None)


def renew(conn: psycopg.Connection, b: dict, on: date, rules: list[dict], redemptions: dict,
          bands: list[dict]) -> str:
    """One owner's renewal on `on` (their period_end). Returns what happened."""
    op = b["operator_id"]
    if b["pending_plan_key"] == "free":
        conn.execute("""UPDATE operator_billing SET plan_key = 'free', cycle = 'monthly', period_start = NULL,
                            period_end = NULL, locked_price_paise = NULL, locked_rule_ids = '{}',
                            pending_plan_key = NULL,
                            pending_cycle = NULL, increase_notice_at = NULL, increase_notice_paise = NULL,
                            updated_at = now() WHERE operator_id = %s""", (op,))
        audit(conn, None, "billing.moved_to_free", "operator", str(op), {"why": "downgrade"})
        return "free"
    q, needs_notice = _renewal_price(conn, b, on, rules, redemptions, bands)
    if needs_notice:
        noticed = b["increase_notice_at"]
        if noticed is None or noticed.astimezone(pricing.IST).date() > on - timedelta(days=NOTICE_DAYS):
            q = _old_basis(conn, b, on, rules, redemptions, bands)  # not 30 days yet: keep the old basis
            send_increase_notice(conn, b, on, rules, redemptions, bands)
    plan_key, cycle = q.plan_key, q.cycle
    end = period_end(on, cycle)
    invoice = None
    if q.price_paise > 0:
        invoice = issue_invoice(conn, op, plan_key, cycle, on, end, q.list_paise, q.price_paise, q.rule_ids)
    _redeem(conn, op, q.rule_ids)
    kept_notice = needs_notice and q.price_paise < (b["increase_notice_paise"] or 0)
    conn.execute(
        """UPDATE operator_billing SET plan_key = %s, cycle = %s, period_start = %s, period_end = %s,
               locked_price_paise = %s, locked_rule_ids = %s, pending_plan_key = NULL, pending_cycle = NULL,
               increase_notice_at = CASE WHEN %s THEN increase_notice_at END,
               increase_notice_paise = CASE WHEN %s THEN increase_notice_paise END, updated_at = now()
           WHERE operator_id = %s""",
        (plan_key, cycle, on, end, q.price_paise, q.rule_ids, kept_notice, kept_notice, op))
    if invoice is None:
        return "renewed_free"
    if b["autopay"] != "off" and _charge_autopay(conn, invoice, b["autopay"]):
        return "renewed_paid"
    grace = on + timedelta(days=settings.subscription_grace_days)
    conn.execute("UPDATE operator_billing SET status = 'grace', grace_until = %s WHERE operator_id = %s", (grace, op))
    _tell(conn, op, "invoice_due", invoice["number"], "billing.invoice_due",
          {"number": invoice["number"], "amount": rupees(invoice["total_paise"]), "date": day_text(grace)})
    return "renewed_due"


def send_increase_notice(conn: psycopg.Connection, b: dict, on: date, rules: list[dict], redemptions: dict,
                         bands: list[dict]) -> bool:
    """30 days' notice of a higher price. The new price applies at the first bill at least 30 days from now."""
    q, needs = _renewal_price(conn, b, on, rules, redemptions, bands)
    if not needs:
        return False
    applies = b["period_end"]
    while applies < on + timedelta(days=NOTICE_DAYS):
        applies = period_end(applies, b["cycle"])
    plan_row = pricing.plan(conn, b["plan_key"])
    if not _tell(conn, b["operator_id"], "price_increase", applies.isoformat(), "billing.price_increase",
                 {"plan": plan_row["name_en"], "old": rupees(b["locked_price_paise"] or 0),
                  "new": rupees(q.price_paise), "date": day_text(applies)}):
        return False
    conn.execute("""UPDATE operator_billing SET increase_notice_at = now(), increase_notice_paise = %s
                    WHERE operator_id = %s""", (q.price_paise, b["operator_id"]))
    return True


def run_daily(conn: psycopg.Connection, on: date | None = None) -> dict[str, int]:
    """Renewals due, unpaid bills past their grace, free periods ending (7 and 1 days), price increase notices.
    Idempotent per day: renewals move period_end on, notices are sent once."""
    on = on or today_ist()
    counts: dict[str, int] = {}
    rules = pricing.active_rules(conn)
    redemptions = pricing.redemption_counts(conn)
    bands = pricing.load_bands(conn)

    def count(k: str) -> None:
        counts[k] = counts.get(k, 0) + 1

    # 1. Grace over and still unpaid: Free. Listings stay; nothing is locked.
    for b in conn.execute("""SELECT * FROM operator_billing WHERE status = 'grace' AND grace_until < %s
                             FOR UPDATE""", (on,)).fetchall():
        for inv in conn.execute("SELECT * FROM subscription_invoices WHERE operator_id = %s AND status = 'due'",
                                (b["operator_id"],)).fetchall():
            conn.execute("""UPDATE subscription_invoices SET status = 'void', voided_at = now(), void_reason = %s
                            WHERE id = %s""", ("Not paid within the grace period; moved to Free", inv["id"]))
        conn.execute("""UPDATE operator_billing SET plan_key = 'free', cycle = 'monthly', period_start = NULL,
                            period_end = NULL, locked_price_paise = NULL, locked_rule_ids = '{}', status = 'active',
                            grace_until = NULL, pending_plan_key = NULL, pending_cycle = NULL,
                            increase_notice_at = NULL, increase_notice_paise = NULL, updated_at = now()
                        WHERE operator_id = %s""", (b["operator_id"],))
        audit(conn, None, "billing.moved_to_free", "operator", str(b["operator_id"]), {"why": "unpaid"})
        plan_row = pricing.plan(conn, b["plan_key"])
        _tell(conn, b["operator_id"], "moved_to_free", on.isoformat(), "billing.moved_to_free",
              {"plan": plan_row["name_en"]})
        count("moved_to_free")

    # 2. Renewals due (a missed day catches up: period_end <= today).
    for b in conn.execute("""SELECT * FROM operator_billing WHERE plan_key <> 'free' AND status = 'active'
                             AND period_end <= %s FOR UPDATE""", (on,)).fetchall():
        count(renew(conn, b, b["period_end"], rules, redemptions, bands))

    # 3. Free periods ending in 7 and 1 days; 4. increases 30+ days ahead.
    for b in conn.execute("SELECT * FROM operator_billing WHERE plan_key <> 'free' AND status = 'active'").fetchall():
        facts = pricing.owner_facts(conn, b["operator_id"], bands)
        now_q = pricing.price(facts, pricing.plan(conn, b["plan_key"]), b["cycle"], on, rules,
                              promo=b["promo_code"], redemptions=redemptions)
        if now_q.price_paise == 0 and now_q.free_until:
            days = (now_q.free_until - on).days
            if days in (7, 1):
                after = pricing.price(facts, pricing.plan(conn, b["plan_key"]), b["cycle"],
                                      now_q.free_until + timedelta(days=1), rules, promo=b["promo_code"],
                                      redemptions=redemptions)
                plan_row = pricing.plan(conn, b["plan_key"])
                if _tell(conn, b["operator_id"], f"free_ending_{days}", now_q.free_until.isoformat(),
                         "billing.free_ending",
                         {"plan": plan_row["name_en"], "date": day_text(now_q.free_until),
                          "amount": rupees(pricing.with_gst(after.price_paise, owner_state(conn, b["operator_id"])))}):
                    count(f"free_ending_{days}")
        if b["increase_notice_at"] is None and send_increase_notice(conn, b, b["period_end"], rules, redemptions,
                                                                    bands):
            count("increase_notice")

    # 5. Plan limits (docs/adr/0031 §11): notices start and clear; told when one starts and 7 days before its end.
    from app import plan_limits  # plan_limits imports this module

    for k, n in plan_limits.run_daily(conn, on).items():
        counts[k] = counts.get(k, 0) + n
    return counts


# --- what the owner sees ------------------------------------------------------------------------------------

def summary(conn: psycopg.Connection, operator_id: UUID) -> dict:
    b = billing_row(conn, operator_id)
    on = today_ist()
    state = owner_state(conn, operator_id)
    facts = pricing.owner_facts(conn, operator_id)
    rules = pricing.active_rules(conn)
    redemptions = pricing.redemption_counts(conn)
    options = []
    for p in pricing.plans(conn):
        if not p["active"]:
            continue
        for cycle in ("monthly", "annual"):
            if p["key"] == "free" and cycle == "annual":
                continue
            q = pricing.price(facts, p, cycle, on, rules, promo=b["promo_code"], redemptions=redemptions)
            options.append({"plan_key": p["key"], "name_en": p["name_en"], "name_te": p["name_te"], "cycle": cycle,
                            "list_paise": q.list_paise, "price_paise": q.price_paise,
                            "total_paise": pricing.with_gst(q.price_paise, state), "free_until": q.free_until,
                            "current": (p["key"], cycle) == (b["plan_key"], b["cycle"]),
                            "features": [f for f in pricing.PLAN_FEATURES if f in p["features"]],
                            "max_properties": p["max_properties"], "max_beds": p["max_beds"],
                            "max_team": p["max_team"]})
    current = next(o for o in options if o["current"]) if b["plan_key"] != "free" else next(
        o for o in options if o["plan_key"] == "free")
    free_until = None
    if b["plan_key"] != "free" and (b["locked_price_paise"] or 0) == 0:
        free_until = pricing.price(facts, pricing.plan(conn, b["plan_key"]), b["cycle"], on, rules,
                                   promo=b["promo_code"], redemptions=redemptions).free_until
    next_bill = None
    if b["plan_key"] != "free" and b["period_end"]:
        nxt, _ = _renewal_price(conn, b, b["period_end"], rules, redemptions, pricing.load_bands(conn))
        next_bill = {"on": b["period_end"], "plan_key": nxt.plan_key, "cycle": nxt.cycle,
                     "price_paise": nxt.price_paise, "total_paise": pricing.with_gst(nxt.price_paise, state)}
    invoices = conn.execute(
        """SELECT * FROM subscription_invoices WHERE operator_id = %s ORDER BY issued_at DESC LIMIT 24""",
        (operator_id,)).fetchall()
    return {"plan_key": b["plan_key"], "cycle": b["cycle"], "status": b["status"], "grace_until": b["grace_until"],
            "period_start": b["period_start"], "period_end": b["period_end"],
            "price_paise": b["locked_price_paise"] or 0,
            "total_paise": pricing.with_gst(b["locked_price_paise"] or 0, state),
            "current": current, "free_until": free_until, "next_bill": next_bill,
            "pending_plan_key": b["pending_plan_key"], "pending_cycle": b["pending_cycle"],
            "increase": ({"from": b["period_end"], "price_paise": b["increase_notice_paise"]}
                         if b["increase_notice_at"] else None),
            "autopay": b["autopay"], "online_available": simulated_payments(), "beds": facts.beds,
            "band": facts.band, "options": options, "invoices": invoices}


def as_of(d: datetime | date | None) -> date | None:
    return d.date() if isinstance(d, datetime) else d
