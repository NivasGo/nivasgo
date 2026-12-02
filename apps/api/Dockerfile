# NivasGo API image. Same image runs the API, the outbox worker, migrations and the seed.
FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:0.13.10 /uv /uvx /bin/

ENV UV_PROJECT_ENVIRONMENT=/opt/venv \
    UV_PYTHON_DOWNLOADS=never \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    PATH=/opt/venv/bin:$PATH \
    PYTHONUNBUFFERED=1

# PDFs (receipts, registers) are rendered with WeasyPrint: Pango + HarfBuzz shape Telugu correctly;
# Noto fonts cover English and Telugu.
RUN apt-get update  && apt-get install -y --no-install-recommends libpango-1.0-0 libpangoft2-1.0-0 libharfbuzz-subset0       fonts-noto-core  && rm -rf /var/lib/apt/lists/*

WORKDIR /srv
# Production builds skip dev tools; docker-compose (dev) passes UV_SYNC_ARGS="" to include pytest/ruff.
ARG UV_SYNC_ARGS="--no-dev"
COPY pyproject.toml uv.lock .python-version ./
RUN uv sync --locked --no-install-project $UV_SYNC_ARGS

COPY . .
RUN useradd --create-home app && chown -R app /srv
USER app
EXPOSE 8000
# The API only. Migrations run as their own one-off task with MIGRATION_DATABASE_URL (the schema owner),
# before the new API tasks start: the API's own database user may not change the schema (docs/adr/0025).
# Local dev (docker-compose) still runs `python -m app.migrate` first, as one superuser.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"]
