# 0012 — Local object storage: MinIO (Chainguard build) for dev only; R2 everywhere else

**Status:** Accepted (2026-11-30). The R2 part is superseded by [0030](0030-data-residency.md): staging and
production use AWS S3 in ap-south-1. MinIO for dev and CI is unchanged.

## Context

Files (listing photos now; documents and CCTV photos later) live in Cloudflare R2, which speaks the
S3 API. Developers and CI need a local S3-compatible store. The plan was to pin the last official
MinIO image, but MinIO stopped publishing community images: on 2026-11-30, `minio/minio` no longer
exists on Docker Hub and the `quay.io/minio/minio` release tags are gone, so there is no official
image to pin.

## Decision

- **Local dev and CI only:** `cgr.dev/chainguard/minio` (Chainguard's build of upstream MinIO,
  `RELEASE.2026-11-23T00-10-37Z`), pinned by digest
  `sha256:fdbc0d5b977a24ad86a8525f49c6bec64fe869742f92b9009957e67f80729ae4`
  in `infra/docker-compose.yml` and `.github/workflows/ci.yml`. It runs as root locally (dev
  credentials only) because the image's non-root user cannot write a fresh named volume.
- **Staging/production:** Cloudflare R2. Nothing in the code is MinIO-specific: `app/storage.py`
  uses boto3 against `S3_ENDPOINT_URL` with path-style addressing and SigV4. R2 needs only env
  changes (`S3_ENDPOINT_URL`, `S3_REGION=auto`, keys, bucket; `S3_AUTO_CREATE_BUCKET=false`).
- Presigned URLs are signed against `S3_PUBLIC_ENDPOINT_URL` (what browsers and phones reach),
  while the API talks to storage on `S3_ENDPOINT_URL` (internal).
- A smoke test uploads through a presigned PUT and reads back through a presigned GET; CI runs it
  and fails the job if storage tests are skipped.

Alternatives considered: `bitnamilegacy/minio` (frozen in Aug 2025, unmaintained), SeaweedFS or
Garage (different software with different S3 edge cases). Swapping is a one-line change in compose.

## Consequences

- Chainguard's free tier publishes only `latest`; we pin a digest and update it deliberately.
- If S3 behaviour differs between MinIO and R2 (for example CORS or checksum headers), staging
  will show it; add the case to the storage smoke test.
