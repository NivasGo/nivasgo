# syntax=docker/dockerfile:1
# NivasGo API image (linux/amd64 and linux/arm64). Same image runs the API, the outbox worker, migrations and the
# seed. Multi-stage: uv and the build cache stay in the first stage; the runtime image has only the venv and the
# app, and runs as a non-root user.
FROM python:3.15-slim AS build
COPY --from=ghcr.io/astral-sh/uv:0.13.10 /uv /uvx /bin/
ENV UV_PROJECT_ENVIRONMENT=/opt/venv \
    UV_PYTHON_DOWNLOADS=never \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy
WORKDIR /srv
# Production builds skip dev tools; docker-compose (dev) passes UV_SYNC_ARGS="" to include pytest/ruff.
ARG UV_SYNC_ARGS="--no-dev"
COPY pyproject.toml uv.lock .python-version ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --no-install-project $UV_SYNC_ARGS

FROM python:3.15-slim AS runtime
ENV PATH=/opt/venv/bin:$PATH \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1
# PDFs (receipts, registers) are rendered with WeasyPrint: Pango + HarfBuzz shape Telugu and Devanagari correctly;
# Noto fonts (fonts-noto-core) cover English, Telugu and Devanagari (Hindi).
RUN apt-get update \
 && apt-get install -y --no-install-recommends libpango-1.0-0 libpangoft2-1.0-0 libharfbuzz-subset0 fonts-noto-core \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --uid 1000 app
COPY --from=build /opt/venv /opt/venv
WORKDIR /srv
COPY --chown=app:app . .
USER app
EXPOSE 8000
# The API only. Migrations run as their own one-off step with MIGRATION_DATABASE_URL (the schema owner),
# before the new API starts: the API's own database user may not change the schema (docs/adr/0025).
# Local dev (infra/docker-compose.yml) still runs `python -m app.migrate` first, as one superuser.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"]
