from contextlib import asynccontextmanager
from typing import Literal

import psycopg
from fastapi import APIRouter, FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from pydantic import BaseModel

from app.db import close_pool, open_pool
from app.routers import compliance, ledger, properties, public, stays, whatsapp

API_VERSION = "0.1.0"


@asynccontextmanager
async def lifespan(_: FastAPI):
    open_pool()
    yield
    close_pool()


def operation_id(route: APIRoute) -> str:
    """OpenAPI operationId = the Python function name (e.g. `moveIn` in the generated client).
    Function names must therefore be unique across routers; tests/test_health.py enforces it."""
    return route.name


app = FastAPI(
    title="NivasGo API",
    version=API_VERSION,
    description="Owner OS (beds, stays, money, compliance) + live-availability public search.",
    lifespan=lifespan,
    generate_unique_id_function=operation_id,
)

# Everything is versioned under /v1, except provider webhooks whose URLs are registered externally.
v1 = APIRouter(prefix="/v1")
for r in (properties.router, stays.router, ledger.router, compliance.router, public.router):
    v1.include_router(r)

# Database constraints are the last line of defence; translate them into clean HTTP errors.
PG_ERRORS = {
    "23P01": (409, "Conflicts with an existing stay for this bed"),   # exclusion violation
    "23505": (409, "Duplicate record"),                               # unique violation
    "23514": (422, "Violates a data rule"),                           # check violation
    "23503": (422, "Referenced record does not exist"),               # FK violation
    "23001": (409, "This record cannot be changed"),                  # restrict (append-only)
}


@app.exception_handler(psycopg.errors.IntegrityError)
async def integrity_error(_: Request, exc: psycopg.errors.IntegrityError):
    status, message = PG_ERRORS.get(exc.sqlstate or "", (400, "Invalid request"))
    constraint = getattr(exc.diag, "constraint_name", None)
    return JSONResponse(status_code=status, content={"detail": message, "constraint": constraint})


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
app.include_router(whatsapp.router)
