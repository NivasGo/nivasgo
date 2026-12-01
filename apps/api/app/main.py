from contextlib import asynccontextmanager

import psycopg
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from app.db import close_pool, open_pool
from app.routers import compliance, ledger, properties, public, stays, whatsapp


@asynccontextmanager
async def lifespan(_: FastAPI):
    open_pool()
    yield
    close_pool()


app = FastAPI(
    title="Nivas — PG & Hostel Operating Platform",
    version="0.1.0",
    description="Owner OS (beds, stays, money, compliance) + live-vacancy public search.",
    lifespan=lifespan,
)
for r in (properties.router, stays.router, ledger.router, compliance.router, public.router,
          whatsapp.router):
    app.include_router(r)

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


@app.get("/health")
def health():
    return {"ok": True}
