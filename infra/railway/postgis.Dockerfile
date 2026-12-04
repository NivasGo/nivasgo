# Postgres for Railway, with PostGIS (search distances and authority jurisdictions use geography types).
# Railway's own Postgres image (SSL certificates, its start-up script) plus the PostGIS package from the
# PostgreSQL apt repository the image already uses. No init script: migrations create the extensions
# (apps/api/db/migrations). Same major versions as local dev (infra/docker-compose.yml: postgis/postgis:16-3.7).
# Copied from BhojanGo's infra/railway/postgis.Dockerfile (docs/PLAYBOOK.md rule 35).
FROM ghcr.io/railwayapp-templates/postgres-ssl:16
RUN apt-get update \
 && apt-get install -y --no-install-recommends "postgresql-${PG_MAJOR}-postgis-3" \
 && apt-get upgrade -y --no-install-recommends \
 && rm -rf /var/lib/apt/lists/*
