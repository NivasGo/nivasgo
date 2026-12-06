import logging
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import APIRouter, FastAPI
from fastapi.routing import APIRoute
from pydantic import BaseModel

from app import errors, tracing
from app.config import require_startup_settings
from app.db import close_pool, open_pool
from app.logging_setup import configure_logging
from app.origin import OriginCheck
from app.routers import (
    admin,
    auth,
    authority,
    book,
    complaints,
    compliance,
    ledger,
    owner,
    payments,
    pricing,
    privacy,
    properties,
    public,
    requests,
    reviews,
    shortlist,
    staff,
    stays,
    support,
    tasks,
    uploads,
    users,
    waitlist,
    webhooks_ses,
    whatsapp,
)

API_VERSION = "0.7.0"
log = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_: FastAPI):
    configure_logging()
    require_startup_settings("api")
    open_pool()
    yield
    close_pool()


def operation_id(route: APIRoute) -> str:
    """OpenAPI operationId = the Python function name (e.g. `moveIn` in the generated client).
    Function names must therefore be unique across routers; tests/test_health.py enforces it."""
    return route.name


TAGS = [
    {"name": "system", "description": "Health and service info."},
    {"name": "auth", "description": "Phone OTP login, tokens, TOTP, sessions."},
    {"name": "users", "description": "The current user, roles and notification preferences."},
    {"name": "inventory", "description": "Properties, rooms, beds and derived availability."},
    {"name": "stays", "description": "Move-in, move-out and stay statements."},
    {"name": "money", "description": "Append-only ledger: payments, reversals, billing, pending rent."},
    {"name": "compliance", "description": "Compliance documents, CCTV checks, Safe Stay badge, register."},
    {"name": "uploads", "description": "Presigned uploads, photo pipeline, private file access."},
    {"name": "public", "description": "Unauthenticated search, listings, places and sitemap data. Never contains "
                                       "personal data, addresses or real coordinates."},
    {"name": "owner", "description": "Owner console: listing editing, bed map, residents (audited), notice, "
                                      "move-in consent codes, dashboard, reports, exports, onboarding."},
    {"name": "shortlist", "description": "The signed-in person's saved listings."},
    {"name": "bookings", "description": "Schedule visit and Request to book: tenant requests, owner replies, "
                                         "bed holds. Address and phones are shared only after acceptance."},
    {"name": "payments", "description": "Online payments through the gateway's split settlement: paying, "
     "pay links, receipts and invoices, platform fee (off by default)."},
    {"name": "reviews", "description": "Verified-stay reviews: writing, owner replies, moderation."},
    {"name": "privacy", "description": "Your data rights (DPDP Act): download your data, ask for erasure; "
                                        "reporting a problem with a booking."},
    {"name": "admin", "description": "Platform staff operations (TOTP required): verification, moderation, "
                                      "bookings and disputes, finance, templates, integrations, flags, users "
                                      "and data requests, audit log. Reads of personal data are logged."},
    {"name": "authority", "description": "Police and officials (TOTP required): read-only compliance for their "
                                         "jurisdiction, and resident data only through approved, time-boxed requests "
                                         "with a legal reference. Every view is logged (docs/adr/0023)."},
    {"name": "webhooks", "description": "Provider webhooks (WhatsApp, SES, payment gateways). "
                                        "Signature-verified, idempotent."},
]

app = FastAPI(
    title="NivasGo API",
    version=API_VERSION,
    description=(
        "Owner OS (beds, stays, money, compliance) + live-availability public search.\n\n"
        "Errors are `application/problem+json` (RFC 9457) with a stable `code` field."
    ),
    lifespan=lifespan,
    generate_unique_id_function=operation_id,
    openapi_tags=TAGS,
)
errors.install(app)
tracing.setup(app)  # OpenTelemetry, only when OTEL_EXPORTER_OTLP_ENDPOINT is set
app.add_middleware(OriginCheck)  # outermost: a request that did not come through Cloudflare stops here

# Everything is versioned under /v1, except provider webhooks whose URLs are registered externally.
v1 = APIRouter(prefix="/v1", responses=errors.PROBLEM_RESPONSES)
for r in (auth.router, users.router, properties.router, stays.router, ledger.router, compliance.router,
          uploads.router, public.router, shortlist.router,
          requests.router, owner.router, payments.router, reviews.router, privacy.router, admin.router,
          authority.router, authority.admin_router, authority.public_router, support.public_router,
          support.admin_router, waitlist.router, pricing.admin_router, pricing.owner_router,
          book.router, staff.router, tasks.router, complaints.router,
          complaints.me_router):
    v1.include_router(r)


class Health(BaseModel):
    status: Literal["ok"]
    version: str
    database: Literal["ok", "unavailable"]


@v1.get("/health", tags=["system"], response_model=Health)
def health() -> Health:
    """Liveness + database reachability. Public; contains no data."""
    try:
        with open_pool().connection(timeout=2) as conn:
            conn.execute("SELECT 1")
        database = "ok"
    except Exception:  # noqa: BLE001 - any failure means the DB is not usable
        database = "unavailable"
    return Health(status="ok", version=API_VERSION, database=database)


app.include_router(v1)
app.include_router(whatsapp.router, responses=errors.PROBLEM_RESPONSES)
app.include_router(webhooks_ses.router, responses=errors.PROBLEM_RESPONSES)
app.include_router(payments.webhooks, responses=errors.PROBLEM_RESPONSES)


def custom_openapi() -> dict:
    if app.openapi_schema is None:
        from fastapi.openapi.utils import get_openapi

        schema = get_openapi(title=app.title, version=app.version, description=app.description,
                             routes=app.routes, tags=app.openapi_tags)
        app.openapi_schema = errors.problem_openapi(schema)
    return app.openapi_schema


app.openapi = custom_openapi  # type: ignore[method-assign]
