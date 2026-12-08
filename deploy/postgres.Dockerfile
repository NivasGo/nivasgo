# Postgres 16 + PostGIS + WAL-G for the AWS boxes (multi-arch: arm64 boxes, amd64 CI and laptops; postgis/postgis is
# amd64 only). The official image already carries the PostgreSQL apt repository; PostGIS comes from it. Same major
# versions as local dev (infra/docker-compose.yml: postgis/postgis:16-3.7). No init script: migrations create
# the extensions. WAL-G (v3.0.10, pinned by checksum) archives WAL and takes base backups to S3 (docs/adr/0033);
# the backup service (deploy/backup/backup.sh) runs from this same image.
FROM postgres:16.16-bookworm
ARG TARGETARCH
ARG WALG_VERSION=v3.0.10
RUN apt-get update \
 && apt-get install -y --no-install-recommends "postgresql-${PG_MAJOR}-postgis-3" ca-certificates curl \
 && case "$TARGETARCH" in \
      amd64) walg=wal-g-pg-22.04-amd64; sum=ef16ca5fc079feab65c79cfdb75d80ce0d84622a3ab25b1fd2c8a3b9f1e0d9e5 ;; \
      arm64) walg=wal-g-pg-22.04-aarch64; sum=b137200f2adef0787ac5b460d0c2be56be0284811bbb42f5f8819daa82058223 ;; \
      *) echo "unsupported architecture $TARGETARCH"; exit 1 ;; \
    esac \
 && curl -fsSL -o /usr/local/bin/wal-g "https://github.com/wal-g/wal-g/releases/download/${WALG_VERSION}/${walg}" \
 && echo "${sum}  /usr/local/bin/wal-g" | sha256sum -c - \
 && chmod 0755 /usr/local/bin/wal-g \
 && apt-get purge -y --auto-remove curl \
 && rm -rf /var/lib/apt/lists/*
