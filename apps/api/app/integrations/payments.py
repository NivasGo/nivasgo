"""Payment gateways with split settlement (docs/adr/0019).

PAYMENTS_PROVIDER selects the adapter for NEW orders: simulated (default; a dev checkout page),
razorpay (Route), cashfree (Easy Split) or none (online payment off; owners record payments by hand). Existing
orders keep the provider they were created with.

NivasGo never holds tenant money. Since ADR 0034 §3 (PR 6) an order carries no transfer: once a payment is captured,
the owner's linked account (Razorpay acc_…, Cashfree vendor id) gets the amount minus the fee the gateway actually
charged on it (payment_fee), minus the platform fee (off by default), through `transfer`. A processed refund or a
lost chargeback is owed by the owner: the worker takes it back from that transfer (`reverse_transfer`, looked up by
its reference with `find_reversal` after a lost outcome) or deducts it from the owner's next transfers.

A booking amount's transfer is held until move-in (ADR 0034 addendum D6): `transfer(hold=True)`, with no end date
at the gateway (only NivasGo's worker releases it, with `release_transfer`). An adapter with `release_always` (Cashfree:
every vendor split is deferred by the dashboard setting) also needs `release_transfer` for an unheld transfer.
Refunded before release, the refund call itself takes the held transfer back (`transfer_paise`: Razorpay reverse_all,
Cashfree refund_splits), so the refund never comes out of NivasGo's balance. Otherwise `transfer_paise` is 0: the
refund is paid from NivasGo's gateway balance and then owed by the owner.

Amounts are integer paise everywhere in NivasGo. Cashfree's API takes rupees; conversion happens
only here, with Decimal, never float. Webhooks are verified on the raw body before anything is
parsed. Adapters raise PaymentProviderError(code) on failure; callers degrade (409/503 with a code)
and the failure is recorded in integration_events. Request/response shapes were written against the
providers' public API references (2026-12); items marked VERIFY in docs/runbooks/go-live-config.md
need a sandbox run with real keys before launch.
"""
import base64
import hashlib
import hmac
import json
import logging
import secrets
from dataclasses import dataclass, field
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Literal, Protocol
from zoneinfo import ZoneInfo

import httpx2
import psycopg

from app.config import settings
from app.integrations import health

log = logging.getLogger(__name__)
TIMEOUT = 10.0
IST = ZoneInfo("Asia/Kolkata")

UpdateStatus = Literal["paid", "failed", "pending", "refund_processed", "refund_failed", "dispute", "ignored"]
DisputeStatus = Literal["open", "won", "lost", "closed"]
Method = Literal["upi", "card", "netbanking", "wallet", "other"]


class PaymentProviderError(Exception):
    """A gateway call failed. `code` is short and safe to log (http_401, timeout, not_configured)."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


@dataclass
class OrderRequest:
    reference: str              # ng_<24 hex>: our order id at the gateway (receipt / order_id)
    amount_paise: int
    transfer_paise: int         # unused since PR 6 (the transfer is made after capture); kept for the record
    account_id: str             # linked account (Razorpay acc_…) or vendor id (Cashfree)
    purpose: str
    description: str
    customer_id: str            # opaque id, never a phone or name
    customer_phone: str | None  # Cashfree requires it; Razorpay does not get it
    return_url: str


@dataclass
class Checkout:
    """What the browser needs to open the gateway's checkout. No secrets."""
    provider: str
    provider_order_id: str
    data: dict = field(default_factory=dict)


@dataclass
class PaymentUpdate:
    """A webhook or status lookup, normalised across gateways."""
    event_id: str
    event_type: str
    status: UpdateStatus
    reference: str | None = None
    provider_order_id: str | None = None
    provider_payment_id: str | None = None
    amount_paise: int | None = None
    method: Method | None = None
    failure_code: str | None = None
    provider_refund_id: str | None = None
    fee_paise: int | None = None             # the gateway's fee on the payment, GST included, when it says
    provider_dispute_id: str | None = None   # chargebacks (status "dispute")
    dispute_status: DisputeStatus | None = None
    dispute_reason: str | None = None
    respond_by: int | None = None            # unix seconds


@dataclass
class RefundResult:
    provider_refund_id: str
    status: Literal["processing", "processed"]


@dataclass
class GatewayRefund:
    """A refund as the gateway records it (reconciliation compares these with ours)."""
    provider_refund_id: str
    amount_paise: int
    status: Literal["processing", "processed", "failed"]
    refund_ref: str | None = None  # ours (rf_...), when the gateway echoes it


class PaymentProvider(Protocol):
    name: str

    def create_order(self, req: OrderRequest) -> Checkout: ...
    def verify_webhook(self, headers: dict[str, str], body: bytes) -> bool: ...
    def parse_webhook(self, headers: dict[str, str], body: bytes) -> PaymentUpdate: ...
    def fetch_status(self, reference: str, provider_order_id: str) -> list[PaymentUpdate]: ...
    def refund(self, *, reference: str, provider_order_id: str, provider_payment_id: str, amount_paise: int,
               transfer_paise: int, account_id: str, refund_ref: str, reason: str) -> RefundResult: ...
    def fetch_refunds(self, *, reference: str, provider_payment_id: str) -> list[GatewayRefund]: ...
    # After capture (PR 6): the fee charged (None until the gateway reports it), the transfer to the owner (idempotent
    # on transfer_ref: find_transfer looks for one already made), and taking money back from the owner.
    def payment_fee(self, *, reference: str, provider_payment_id: str) -> int | None: ...
    def transfer(self, *, reference: str, provider_payment_id: str, account_id: str, amount_paise: int,
                 transfer_ref: str, hold: bool = False) -> str: ...
    def release_transfer(self, *, reference: str, provider_transfer_id: str, account_id: str) -> None: ...
    def find_transfer(self, *, reference: str, provider_payment_id: str, transfer_ref: str) -> str | None: ...
    def reverse_transfer(self, *, provider_transfer_id: str, amount_paise: int, reversal_ref: str) -> str: ...
    def find_reversal(self, *, provider_transfer_id: str, reversal_ref: str) -> str | None: ...


def expected_fee(amount_paise: int) -> int:
    """The fee from the configured rates (payment fee + transfer fee, plus GST on both), integer paise, half up. Shown
    to owners before they switch Online payment on, and charged by the simulated gateway. Real transfers use the fee
    the gateway reports."""
    bps = settings.gateway_fee_bps + settings.gateway_transfer_fee_bps
    base = amount_paise * bps * (10_000 + settings.gateway_fee_gst_bps)
    return (base + 50_000_000) // 100_000_000


def _code(text: str | None) -> str | None:
    if not text:
        return None
    return "".join(c if c.isalnum() else "_" for c in text.lower())[:40] or None


def paise_to_rupees(paise: int) -> Decimal:
    return (Decimal(paise) / 100).quantize(Decimal("0.01"))


def rupees_to_paise(value: object) -> int:
    return int((Decimal(str(value)) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def _json_with_amounts(obj: dict) -> bytes:
    """JSON with Decimal amounts written as exact numbers (json.dumps cannot; floats are not allowed)."""
    marks: dict[str, str] = {}

    def enc(o):
        if isinstance(o, Decimal):
            key = f"__amount_{len(marks)}__"
            marks[key] = format(o, "f")
            return key
        raise TypeError(type(o).__name__)

    text = json.dumps(obj, default=enc, separators=(",", ":"))
    for key, num in marks.items():
        text = text.replace(f'"{key}"', num)
    return text.encode()


def _hmac_hex(secret: str, body: bytes) -> str:
    return hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()


# --- none ----------------------------------------------------------------------------------------

class NoPayments:
    """PAYMENTS_PROVIDER=none: online payment is off; owners record payments by hand."""
    name = "none"

    def create_order(self, req):
        raise PaymentProviderError("not_configured")

    def verify_webhook(self, headers, body):
        return False

    def parse_webhook(self, headers, body):
        raise PaymentProviderError("not_configured")

    def fetch_status(self, reference, provider_order_id):
        return []

    def refund(self, **kwargs):
        raise PaymentProviderError("not_configured")

    def fetch_refunds(self, **kwargs):
        raise PaymentProviderError("not_configured")


    def payment_fee(self, **kwargs):
        raise PaymentProviderError("not_configured")

    def transfer(self, **kwargs):
        raise PaymentProviderError("not_configured")

    def release_transfer(self, **kwargs):
        raise PaymentProviderError("not_configured")

    def find_transfer(self, **kwargs):
        raise PaymentProviderError("not_configured")

    def reverse_transfer(self, **kwargs):
        raise PaymentProviderError("not_configured")

    def find_reversal(self, **kwargs):
        raise PaymentProviderError("not_configured")


# --- simulated -----------------------------------------------------------------------------------

SIMULATED_SIGNATURE_HEADER = "x-simulated-signature"


class SimulatedPayments:
    """Development and tests. Checkout is a NivasGo page (/pay/simulated/<reference>) whose buttons
    make the API post a signed webhook to /webhooks/simulated, through the same code path as a real
    gateway. Refunds complete at once and, like a real gateway's, are remembered outside NivasGo's
    transactions (table simulated_gateway_refunds, own autocommit connection), so a rollback on our
    side leaves them for reconciliation to find. Refused in production (app/config.py)."""
    name = "simulated"

    def create_order(self, req):
        return Checkout(self.name, f"sim_order_{req.reference[3:]}",
                        {"url": f"{settings.web_base_url}/pay/simulated/{req.reference}"})

    @staticmethod
    def sign(body: bytes) -> str:
        return _hmac_hex(settings.payments_simulated_secret, body)

    def verify_webhook(self, headers, body):
        sig = headers.get(SIMULATED_SIGNATURE_HEADER, "")
        return bool(sig) and hmac.compare_digest(sig, self.sign(body))

    def parse_webhook(self, headers, body):
        d = json.loads(body)
        if str(d.get("type", "")).startswith("payment.dispute."):
            return PaymentUpdate(event_id=str(d["event_id"]), event_type=str(d["type"])[:60], status="dispute",
                                 reference=d.get("reference"), provider_payment_id=d.get("payment_id"),
                                 amount_paise=d.get("amount_paise"), provider_dispute_id=d.get("dispute_id"),
                                 dispute_status=d["type"].split(".")[-1].replace("created", "open"),
                                 dispute_reason=_code(d.get("reason_code")), respond_by=d.get("respond_by"))
        status = {"payment.captured": "paid", "payment.failed": "failed",
                  "refund.processed": "refund_processed"}.get(d.get("type"), "ignored")
        return PaymentUpdate(event_id=str(d["event_id"]), event_type=str(d.get("type"))[:60], status=status,
                             reference=d.get("reference"), provider_order_id=d.get("order_id"),
                             provider_payment_id=d.get("payment_id"), amount_paise=d.get("amount_paise"),
                             method=d.get("method") or "upi", failure_code=_code(d.get("failure_code")),
                             provider_refund_id=d.get("refund_id"), fee_paise=d.get("fee_paise"))

    def fetch_status(self, reference, provider_order_id):
        return []  # the simulated gateway keeps no state: unpaid orders simply expire


    def payment_fee(self, *, reference, provider_payment_id):
        return None  # the fee comes with the captured event (fee_paise), as on Razorpay

    def transfer(self, *, reference, provider_payment_id, account_id, amount_paise, transfer_ref, hold=False):
        tid = f"sim_trf_{hashlib.sha256(transfer_ref.encode()).hexdigest()[:16]}"  # same ref, same transfer
        with psycopg.connect(settings.database_url, autocommit=True) as gateway:  # outside NivasGo's transactions
            gateway.execute("""INSERT INTO simulated_gateway_transfers (provider_transfer_id, provider_payment_id,
                               transfer_ref, amount_paise, on_hold)
                           VALUES (%s, %s, %s, %s, %s) ON CONFLICT DO NOTHING""",
                            (tid, provider_payment_id, transfer_ref, amount_paise, hold))
        return tid

    def release_transfer(self, *, reference, provider_transfer_id, account_id):
        with psycopg.connect(settings.database_url, autocommit=True) as gateway:
            gateway.execute("""UPDATE simulated_gateway_transfers SET released_at = coalesce(released_at, now())
                               WHERE provider_transfer_id = %s""", (provider_transfer_id,))

    def find_transfer(self, *, reference, provider_payment_id, transfer_ref):
        return None

    def reverse_transfer(self, *, provider_transfer_id, amount_paise, reversal_ref):
        with psycopg.connect(settings.database_url, autocommit=True) as gateway:
            gateway.execute("""UPDATE simulated_gateway_transfers SET reversed_paise = reversed_paise + %s
                               WHERE provider_transfer_id = %s""", (amount_paise, provider_transfer_id))
        return f"sim_rvrsl_{hashlib.sha256(reversal_ref.encode()).hexdigest()[:16]}"

    def find_reversal(self, *, provider_transfer_id, reversal_ref):
        return None

    def refund(self, *, reference, provider_order_id, provider_payment_id, amount_paise, transfer_paise,
               account_id, refund_ref, reason):
        with psycopg.connect(settings.database_url, autocommit=True) as gateway:
            row = gateway.execute(  # idempotent on refund_ref, like Cashfree's refund_id
                """INSERT INTO simulated_gateway_refunds (provider_refund_id, provider_payment_id, refund_ref,
                       amount_paise) VALUES (%s, %s, %s, %s)
                   ON CONFLICT (refund_ref) DO UPDATE SET refund_ref = EXCLUDED.refund_ref
                   RETURNING provider_refund_id, (xmax = 0) AS fresh""",
                (f"sim_rfnd_{secrets.token_hex(8)}", provider_payment_id, refund_ref, amount_paise)).fetchone()
            if transfer_paise > 0 and row[1]:  # like Razorpay reverse_all: the held transfer is taken back first
                gateway.execute("""UPDATE simulated_gateway_transfers SET reversed_paise = reversed_paise + %s
                                   WHERE provider_payment_id = %s AND released_at IS NULL""",
                                (transfer_paise, provider_payment_id))
        return RefundResult(row[0], "processed")

    def fetch_refunds(self, *, reference, provider_payment_id):
        with psycopg.connect(settings.database_url, autocommit=True) as gateway:
            rows = gateway.execute("""SELECT provider_refund_id, amount_paise, refund_ref FROM simulated_gateway_refunds
                                      WHERE provider_payment_id = %s ORDER BY created_at""",
                                   (provider_payment_id,)).fetchall()
        return [GatewayRefund(r[0], r[1], "processed", r[2]) for r in rows]

    @staticmethod
    def event(kind: Literal["payment.captured", "payment.failed"], *, reference: str, order_id: str,
              amount_paise: int, method: str = "upi") -> bytes:
        payment_id = f"sim_pay_{secrets.token_hex(8)}"
        d = {"event_id": f"sim_evt_{secrets.token_hex(8)}", "type": kind, "reference": reference,
             "order_id": order_id, "payment_id": payment_id, "amount_paise": amount_paise, "method": method}
        if kind == "payment.failed":
            d["failure_code"] = "payment_declined"
        else:
            d["fee_paise"] = expected_fee(amount_paise)  # like Razorpay's payment.fee (GST included)
        return json.dumps(d, separators=(",", ":")).encode()

    @staticmethod
    def dispute_event(stage: Literal["created", "won", "lost", "closed"], *, reference: str, payment_id: str,
                      dispute_id: str, amount_paise: int) -> bytes:
        d = {"event_id": f"sim_evt_{secrets.token_hex(8)}", "type": f"payment.dispute.{stage}",
             "reference": reference, "payment_id": payment_id, "dispute_id": dispute_id,
             "amount_paise": amount_paise, "reason_code": "goods_not_received", "respond_by": 1893456000}
        return json.dumps(d, separators=(",", ":")).encode()


# --- Razorpay Route ------------------------------------------------------------------------------

RAZORPAY_METHODS: dict[str, Method] = {"upi": "upi", "card": "card", "emi": "card", "netbanking": "netbanking",
                                       "wallet": "wallet"}


class RazorpayRoute:
    """Orders API; after capture, Route "transfers from payments" to the operator's linked account (VERIFY in test
    mode: POST /payments/{id}/transfers, GET /payments/{id}/transfers, POST /transfers/{id}/reversals; the payment
    entity's `fee` includes `tax`). Held transfers: on_hold at creation with no on_hold_until (held until we
    release it, so a hold is kept while a chargeback is open), PATCH /transfers/{id} {"on_hold": false} to release;
    a full refund with reverse_all takes a held transfer back before refunding (refused on partial refunds).
    Webhook: X-Razorpay-Signature = hex HMAC-SHA256(raw body, webhook secret); the event id header
    X-Razorpay-Event-Id makes deliveries idempotent."""
    name = "razorpay"
    BASE = "https://api.razorpay.com/v1"

    def __init__(self, key_id: str, key_secret: str, webhook_secret: str):
        self.key_id, self.key_secret, self.webhook_secret = key_id, key_secret, webhook_secret

    def _call(self, method: str, path: str, payload: dict | None = None) -> dict:
        r = httpx2.request(method, f"{self.BASE}{path}", auth=(self.key_id, self.key_secret), json=payload,
                           timeout=TIMEOUT)
        r.raise_for_status()
        return r.json()

    def create_order(self, req):
        order = self._call("POST", "/orders", {
            "amount": req.amount_paise, "currency": "INR", "receipt": req.reference,
            "notes": {"reference": req.reference, "purpose": req.purpose},
        })
        return Checkout(self.name, order["id"], {"key_id": self.key_id, "order_id": order["id"],
                                                 "amount_paise": req.amount_paise, "currency": "INR",
                                                 "description": req.description})

    def verify_webhook(self, headers, body):
        sig = headers.get("x-razorpay-signature", "")
        return bool(sig and self.webhook_secret) and hmac.compare_digest(sig, _hmac_hex(self.webhook_secret, body))

    def verify_checkout(self, order_id: str, payment_id: str, signature: str) -> bool:
        """Checkout handler signature (fast path for the success screen; the webhook stays authoritative)."""
        expected = _hmac_hex(self.key_secret, f"{order_id}|{payment_id}".encode())
        return hmac.compare_digest(signature, expected)

    @staticmethod
    def _from_payment(p: dict, event_id: str, event_type: str) -> PaymentUpdate:
        status = {"captured": "paid", "failed": "failed"}.get(p.get("status", ""), "pending")
        notes = p.get("notes") if isinstance(p.get("notes"), dict) else {}  # Razorpay sends [] when empty
        fee = p.get("fee")
        return PaymentUpdate(event_id=event_id, event_type=event_type, status=status, reference=notes.get("reference"),
                             provider_order_id=p.get("order_id"), provider_payment_id=p.get("id"),
                             amount_paise=p.get("amount"), method=RAZORPAY_METHODS.get(p.get("method", ""), "other"),
                             failure_code=_code(p.get("error_reason") or p.get("error_code")),
                             fee_paise=int(fee) if fee is not None and status == "paid" else None)

    def parse_webhook(self, headers, body):
        d = json.loads(body)
        event = str(d.get("event", ""))
        event_id = headers.get("x-razorpay-event-id") or hashlib.sha256(body).hexdigest()
        payload = d.get("payload") or {}
        if event in ("payment.captured", "payment.failed", "order.paid"):
            u = self._from_payment((payload.get("payment") or {}).get("entity") or {}, event_id, event)
            if event == "payment.failed":
                u.status = "failed"
            return u
        if event.startswith("payment.dispute."):
            dp = (payload.get("dispute") or {}).get("entity") or {}
            pay_e = (payload.get("payment") or {}).get("entity") or {}
            notes = pay_e.get("notes") if isinstance(pay_e.get("notes"), dict) else {}
            stage = event.rsplit(".", 1)[-1]
            status = {"won": "won", "lost": "lost", "closed": "closed"}.get(stage, "open")
            return PaymentUpdate(event_id=event_id, event_type=event[:60], status="dispute",
                                 reference=notes.get("reference"), provider_order_id=pay_e.get("order_id"),
                                 provider_payment_id=dp.get("payment_id") or pay_e.get("id"),
                                 amount_paise=dp.get("amount"), provider_dispute_id=dp.get("id"),
                                 dispute_status=status, dispute_reason=_code(dp.get("reason_code")),
                                 respond_by=dp.get("respond_by"))
        if event in ("refund.processed", "refund.failed"):
            rf = (payload.get("refund") or {}).get("entity") or {}
            return PaymentUpdate(event_id=event_id, event_type=event,
                                 status="refund_processed" if event == "refund.processed" else "refund_failed",
                                 provider_payment_id=rf.get("payment_id"), provider_refund_id=rf.get("id"),
                                 amount_paise=rf.get("amount"))
        return PaymentUpdate(event_id=event_id, event_type=event[:60], status="ignored")

    def fetch_status(self, reference, provider_order_id):
        items = self._call("GET", f"/orders/{provider_order_id}/payments").get("items", [])
        return [self._from_payment(p, f"poll:{p.get('id')}:{p.get('status')}", "poll") for p in items]

    def refund(self, *, reference, provider_order_id, provider_payment_id, amount_paise, transfer_paise,
               account_id, refund_ref, reason):
        r = self._call("POST", f"/payments/{provider_payment_id}/refund", {
            "amount": amount_paise, "speed": "normal", "receipt": refund_ref,
            "notes": {"reference": reference, "reason": reason[:200]},
            # A held transfer (a booking amount before move-in) comes back in the same call, before the refund.
            **({"reverse_all": 1} if transfer_paise > 0 else {}),
        })
        return RefundResult(r["id"], "processed" if r.get("status") == "processed" else "processing")

    def fetch_refunds(self, *, reference, provider_payment_id):
        items = self._call("GET", f"/payments/{provider_payment_id}/refunds").get("items", [])
        status = {"processed": "processed", "failed": "failed"}
        return [GatewayRefund(str(r["id"]), int(r["amount"]), status.get(str(r.get("status")), "processing"),
                              r.get("receipt"))
                for r in items]


    def payment_fee(self, *, reference, provider_payment_id):
        p = self._call("GET", f"/payments/{provider_payment_id}")
        return int(p["fee"]) if p.get("status") == "captured" and p.get("fee") is not None else None

    def transfer(self, *, reference, provider_payment_id, account_id, amount_paise, transfer_ref, hold=False):
        r = self._call("POST", f"/payments/{provider_payment_id}/transfers", {"transfers": [{
            "account": account_id, "amount": amount_paise, "currency": "INR", "on_hold": hold,
            "notes": {"reference": reference, "transfer_ref": transfer_ref}}]})
        return str((r.get("items") or [r])[0]["id"])

    def release_transfer(self, *, reference, provider_transfer_id, account_id):
        self._call("PATCH", f"/transfers/{provider_transfer_id}", {"on_hold": False})  # repeating it is harmless

    def find_transfer(self, *, reference, provider_payment_id, transfer_ref):
        for t in self._call("GET", f"/payments/{provider_payment_id}/transfers").get("items", []):
            notes = t.get("notes") if isinstance(t.get("notes"), dict) else {}
            if notes.get("transfer_ref") == transfer_ref:
                return str(t["id"])
        return None

    def reverse_transfer(self, *, provider_transfer_id, amount_paise, reversal_ref):
        r = self._call("POST", f"/transfers/{provider_transfer_id}/reversals",
                       {"amount": amount_paise, "notes": {"reversal_ref": reversal_ref}})
        return str(r["id"])

    def find_reversal(self, *, provider_transfer_id, reversal_ref):  # VERIFY: GET /transfers/{id}/reversals
        for r in self._call("GET", f"/transfers/{provider_transfer_id}/reversals").get("items", []):
            notes = r.get("notes") if isinstance(r.get("notes"), dict) else {}
            if notes.get("reversal_ref") == reversal_ref:
                return str(r["id"])
        return None


# --- Cashfree Easy Split -------------------------------------------------------------------------

CASHFREE_METHODS: dict[str, Method] = {"upi": "upi", "credit_card": "card", "debit_card": "card",
                                       "prepaid_card": "card", "net_banking": "netbanking", "wallet": "wallet",
                                       "app": "wallet"}


class CashfreeSplit:
    """PG Orders API (x-api-version 2023-08-01); after capture, Easy Split "split after payment" to the operator's
    vendor id; no reversal API, so owed amounts are deducted from later splits (VERIFY in sandbox:
    POST /easy-split/orders/{id}/split,
    the fee from GET /orders/{id}/settlements as service_charge + service_tax, dispute webhooks).
    Webhook: x-webhook-signature = base64 HMAC-SHA256(x-webhook-timestamp + raw body, secret key)."""
    name = "cashfree"
    release_always = True  # every split waits for release_transfer (the settlement-eligibility date)
    VERSION = "2023-08-01"

    def __init__(self, app_id: str, secret_key: str, env: str):
        self.app_id, self.secret_key = app_id, secret_key
        self.mode = "production" if env == "production" else "sandbox"
        self.base = "https://api.cashfree.com/pg" if self.mode == "production" else "https://sandbox.cashfree.com/pg"

    def _call(self, method: str, path: str, payload: dict | None = None):
        r = httpx2.request(method, f"{self.base}{path}", timeout=TIMEOUT,
                           content=_json_with_amounts(payload) if payload is not None else None,
                           headers={"x-client-id": self.app_id, "x-client-secret": self.secret_key,
                                    "x-api-version": self.VERSION, "content-type": "application/json"})
        r.raise_for_status()
        return r.json()

    def create_order(self, req):
        if not req.customer_phone:
            raise PaymentProviderError("customer_phone_required")
        order = self._call("POST", "/orders", {
            "order_id": req.reference, "order_amount": paise_to_rupees(req.amount_paise), "order_currency": "INR",
            "customer_details": {"customer_id": req.customer_id, "customer_phone": req.customer_phone[-10:]},
            "order_meta": {"return_url": req.return_url},
            "order_note": req.description[:200],
        })
        return Checkout(self.name, str(order.get("cf_order_id") or req.reference),
                        {"payment_session_id": order["payment_session_id"], "mode": self.mode})

    def verify_webhook(self, headers, body):
        ts, sig = headers.get("x-webhook-timestamp", ""), headers.get("x-webhook-signature", "")
        if not (ts and sig and self.secret_key):
            return False
        expected = base64.b64encode(hmac.new(self.secret_key.encode(), ts.encode() + body, hashlib.sha256)
                                    .digest()).decode()
        return hmac.compare_digest(sig, expected)

    @staticmethod
    def _from_payment(order_id: str | None, p: dict, event_id: str, event_type: str) -> PaymentUpdate:
        st = str(p.get("payment_status", "")).upper()
        status = "paid" if st == "SUCCESS" else "failed" if st in ("FAILED", "USER_DROPPED", "CANCELLED") \
            else "pending"
        amount = p.get("payment_amount")
        err = p.get("error_details") or {}
        return PaymentUpdate(event_id=event_id, event_type=event_type, status=status, reference=order_id,
                             provider_payment_id=str(p["cf_payment_id"]) if p.get("cf_payment_id") else None,
                             amount_paise=rupees_to_paise(amount) if amount is not None else None,
                             method=CASHFREE_METHODS.get(str(p.get("payment_group", "")), "other"),
                             failure_code=_code(err.get("error_code") or err.get("error_reason")))

    def parse_webhook(self, headers, body):
        d = json.loads(body)
        kind = str(d.get("type", ""))
        data = d.get("data") or {}
        if kind in ("PAYMENT_SUCCESS_WEBHOOK", "PAYMENT_FAILED_WEBHOOK", "PAYMENT_USER_DROPPED_WEBHOOK"):
            p = data.get("payment") or {}
            return self._from_payment((data.get("order") or {}).get("order_id"), p,
                                      f"{kind}:{p.get('cf_payment_id')}", kind)
        if kind.startswith("DISPUTE_"):
            dp = data.get("dispute") or {}
            od = data.get("order_details") or {}
            st = str(dp.get("dispute_status", "")).upper()
            status = "won" if "WON" in st else "lost" if "LOST" in st else "closed" if "CLOSED" in st else "open"
            amount = dp.get("dispute_amount")
            return PaymentUpdate(event_id=f"{kind}:{dp.get('dispute_id')}:{st}", event_type=kind[:60],
                                 status="dispute", reference=od.get("order_id"),
                                 provider_payment_id=str(od["cf_payment_id"]) if od.get("cf_payment_id") else None,
                                 amount_paise=rupees_to_paise(amount) if amount is not None else None,
                                 provider_dispute_id=str(dp.get("dispute_id")), dispute_status=status,
                                 dispute_reason=_code(dp.get("reason_code")))
        if kind == "REFUND_STATUS_WEBHOOK":
            rf = data.get("refund") or {}
            st = str(rf.get("refund_status", "")).upper()
            if st not in ("SUCCESS", "CANCELLED", "FAILED"):
                return PaymentUpdate(event_id=f"{kind}:{rf.get('cf_refund_id')}:{st}", event_type=kind,
                                     status="ignored")
            return PaymentUpdate(event_id=f"{kind}:{rf.get('cf_refund_id')}:{st}", event_type=kind,
                                 status="refund_processed" if st == "SUCCESS" else "refund_failed",
                                 reference=rf.get("order_id"), provider_refund_id=str(rf.get("cf_refund_id")),
                                 amount_paise=rupees_to_paise(rf["refund_amount"]) if rf.get("refund_amount")
                                 is not None else None)
        return PaymentUpdate(event_id=hashlib.sha256(body).hexdigest(), event_type=kind[:60], status="ignored")

    def fetch_status(self, reference, provider_order_id):
        items = self._call("GET", f"/orders/{reference}/payments") or []
        return [self._from_payment(reference, p, f"poll:{p.get('cf_payment_id')}:{p.get('payment_status')}", "poll")
                for p in items]

    def refund(self, *, reference, provider_order_id, provider_payment_id, amount_paise, transfer_paise,
               account_id, refund_ref, reason):
        r = self._call("POST", f"/orders/{reference}/refunds", {
            "refund_amount": paise_to_rupees(amount_paise), "refund_id": refund_ref, "refund_note": reason[:100],
            # A held split (a booking amount before move-in) is taken back from the vendor's held share.
            **({"refund_splits": [{"vendor_id": account_id, "amount": paise_to_rupees(transfer_paise)}]}
               if transfer_paise > 0 else {}),
        })
        done = str(r.get("refund_status", "")).upper() == "SUCCESS"
        return RefundResult(str(r.get("cf_refund_id") or refund_ref), "processed" if done else "processing")

    def fetch_refunds(self, *, reference, provider_payment_id):
        items = self._call("GET", f"/orders/{reference}/refunds") or []
        status = {"SUCCESS": "processed", "CANCELLED": "failed", "FAILED": "failed"}  # as the webhook
        return [GatewayRefund(str(r.get("cf_refund_id") or r.get("refund_id")), rupees_to_paise(r["refund_amount"]),
                              status.get(str(r.get("refund_status", "")).upper(), "processing"), r.get("refund_id"))
                for r in items]

    def payment_fee(self, *, reference, provider_payment_id):
        rows = self._call("GET", f"/orders/{reference}/settlements") or {}
        rows = rows if isinstance(rows, list) else [rows]
        for st in rows:
            if st.get("service_charge") is not None:
                return rupees_to_paise(st["service_charge"]) + rupees_to_paise(st.get("service_tax") or 0)
        return None  # not settled yet: the transfer waits

    def transfer(self, *, reference, provider_payment_id, account_id, amount_paise, transfer_ref, hold=False):
        self._call("POST", f"/easy-split/orders/{reference}/split", {
            "split": [{"vendor_id": account_id, "amount": paise_to_rupees(amount_paise)}]})
        # Every vendor split is deferred by the dashboard's "Defer by days" (go-live config: 40; Cashfree's cap is 45),
        # so a held split simply stays deferred; any split is made eligible by release_transfer (release_always), which
        # the worker retries until it succeeds. Never here: a failure after the split must not fail the transfer.
        return transfer_ref  # one split per order: the order is the key

    def release_transfer(self, *, reference, provider_transfer_id, account_id):
        self._eligible(reference, account_id, datetime.now(IST))

    def _eligible(self, reference: str, vendor_id: str, when: datetime) -> None:
        """Easy Split v2: PUT /api/v2/easy-split/orders/{order}/settlement-eligibility/vendors/{vendor} (VERIFY)."""
        host = "https://api.cashfree.com" if self.mode == "production" else "https://test.cashfree.com"
        r = httpx2.request("PUT", f"{host}/api/v2/easy-split/orders/{reference}/settlement-eligibility/vendors/"
                           f"{vendor_id}", timeout=TIMEOUT,
                           json={"settlementEligibilityDateUpdate": when.astimezone(IST).strftime("%Y-%m-%d %H:%M:%S")},
                           headers={"X-Client-Id": self.app_id, "X-Client-Secret": self.secret_key})
        r.raise_for_status()

    def find_transfer(self, *, reference, provider_payment_id, transfer_ref):
        return None

    def reverse_transfer(self, *, provider_transfer_id, amount_paise, reversal_ref):
        raise PaymentProviderError("not_supported")  # owed amounts come from the next splits instead

    def find_reversal(self, *, provider_transfer_id, reversal_ref):
        raise PaymentProviderError("not_supported")


# --- selection -----------------------------------------------------------------------------------

def provider(name: str | None = None) -> PaymentProvider:
    """The adapter for `name` (an order's provider), or for new orders (PAYMENTS_PROVIDER)."""
    name = name or settings.payments_provider
    if name == "razorpay":
        if not (settings.razorpay_key_id and settings.razorpay_key_secret):
            health.record("payments", name, False, "not_configured")
            return NoPayments()
        return RazorpayRoute(settings.razorpay_key_id, settings.razorpay_key_secret,
                             settings.razorpay_webhook_secret)
    if name == "cashfree":
        if not (settings.cashfree_app_id and settings.cashfree_secret_key):
            health.record("payments", name, False, "not_configured")
            return NoPayments()
        return CashfreeSplit(settings.cashfree_app_id, settings.cashfree_secret_key, settings.cashfree_env)
    if name == "simulated" and not settings.is_production:
        return SimulatedPayments()
    return NoPayments()


def call(adapter: PaymentProvider, what: str, fn):
    """Runs one gateway call: success/failure goes to integration_events; errors become PaymentProviderError."""
    try:
        result = fn()
    except PaymentProviderError as e:
        health.record("payments", adapter.name, False, e.code)
        raise
    except Exception as e:  # network, HTTP or response-shape errors
        code = health.code_for(e)
        health.record("payments", adapter.name, False, code)
        log.warning("payments %s %s failed: %s", adapter.name, what, code)
        raise PaymentProviderError(code) from e
    if adapter.name != "simulated":
        health.record("payments", adapter.name, True)
    return result
