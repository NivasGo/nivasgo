# Postgres 16 + PostGIS for the AWS boxes (multi-arch: arm64 boxes, amd64 CI and laptops; postgis/postgis is amd64 only).
# The official image already carries the PostgreSQL apt repository; PostGIS comes from it. Same major versions as
# local dev (infra/docker-compose.yml: postgis/postgis:16-3.7). No init script: migrations create
# the extensions.
FROM postgres:16.16-bookworm
RUN apt-get update \
 && apt-get install -y --no-install-recommends "postgresql-${PG_MAJOR}-postgis-3" \
 && rm -rf /var/lib/apt/lists/*
