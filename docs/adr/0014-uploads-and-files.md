# 0014 — Presigned uploads, two buckets, photo pipeline, private file access, retention

**Status:** Accepted (2026-12-01)

## Context

Owners upload listing photos, compliance documents, CCTV photos and resident ID documents; tenants
will upload review photos. Listing photos must be fast and public; everything else is private and some
of it is sensitive (IDs). Phone photos carry GPS coordinates. Storage is Cloudflare R2 (ADR 0012),
which supports presigned PUT but not presigned POST policies.

## Decision

**Buckets:** `private` (raw uploads, documents, ID images, CCTV, unapproved photos; never public) and
`media` (approved WebP photos only; public behind the CDN at `MEDIA_PUBLIC_BASE_URL`). A photo is
copied to `media` only when a moderator approves it; pending and rejected photos never get a public
URL. Rejected photos and their raw files are deleted. A DB CHECK keeps `media_key` NULL unless approved.

**Flow:** `POST /v1/uploads {purpose, content_type, size_bytes, target}` checks role and target per
purpose and returns a presigned PUT with Content-Type and Content-Length signed (so the client must
upload exactly what it declared). Object keys are random ids: no names, phones or other personal
data. `POST /v1/uploads/{id}/complete` re-checks the stored size and the real type from magic bytes,
then: photos -> EXIF/GPS stripped, orientation applied, resized to 1600 px, WebP -> `photos` row
(status pending); CCTV photos and photographed documents -> stripped and re-encoded, kept private;
PDFs -> kept as uploaded. The raw original is deleted after processing.

| Purpose        | Who           | Types           | Max   |
| -------------- | ------------- | --------------- | ----- |
| listing_photo  | owner, warden | JPEG, PNG, WebP | 15 MB |
| review_photo   | tenant        | JPEG, PNG, WebP | 10 MB |
| compliance_doc | owner         | PDF, JPEG, PNG  | 10 MB |
| cctv_photo     | owner, warden | JPEG, PNG       | 10 MB |
| id_document    | owner, warden | PDF, JPEG, PNG  | 5 MB  |

**ID documents** require `doc_kind`: passport, voter_id, driving_licence, pan or `aadhaar_masked`
(UIDAI masked Aadhaar). Full Aadhaar is refused (`aadhaar_not_masked`). The API cannot read the
image, so the UI states the rule and the uploader declares the kind.

**Private files** are read only via `GET /v1/files/{id}`: role and operator checked, every read written
to `audit_log`, presigned GET valid for at most 5 minutes. Platform reviewers may read compliance
documents and CCTV photos; nobody outside the operator reads ID documents (authority access will
come through approved requests).

**Demo photos** (`is_demo`): refused by a DB trigger when `nivasgo.environment = 'production'`, and
the API never serves them when `APP_ENV=production`.

**Retention** (pending legal review, both configurable): ID images deleted 90 days after the
resident's last move-out; resident register data (name, phone, address, masked ID, emergency
contact) anonymised 3 years after move-out (police rules may require the register to be kept; check
before lowering). Stays and the ledger keep their rows. Abandoned uploads expire after a day. Every
deletion/anonymisation is audit-logged.

## Consequences

- Files never pass through the API on upload; processing happens on `complete` (synchronous today;
  move to the worker if large photos make requests slow).
- Production needs: two S3 buckets in ap-south-1 (ADR 0030; previously R2), a CORS rule on the private
  bucket for browser PUTs, and CloudFront on the media bucket. Terraform creates them
  (`infra/terraform/modules/storage`).
- Compliance documents/CCTV checks created before this change keep their legacy URL column
  (constraint is NOT VALID); new rows must reference an upload.
