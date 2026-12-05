# Postgres 16 + PostGIS for the staging box (multi-arch: the box is arm64, CI is amd64). The official image
# already carries the PostgreSQL apt repository; PostGIS comes from it. Same major versions as local dev
# (infra/docker-compose.yml: postgis/postgis:16-3.7, which is amd64 only). No init script: migrations create
# the extensions.
FROM postgres:16.16-bookworm
RUN apt-get update \
 && apt-get install -y --no-install-recommends "postgresql-${PG_MAJOR}-postgis-3" \
 && rm -rf /var/lib/apt/lists/*
