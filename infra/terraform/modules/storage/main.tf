# Cloudflare R2 buckets (ADR 0014): private (everything) and media (approved WebP photos, public via CDN).
#
# R2 has NO object versioning. Protection against accidental or malicious deletion of private files is a
# bucket lock (retention rule) instead: locked objects cannot be deleted or overwritten until they are
# private_lock_days old. A versioned AWS S3 copy would be the paid alternative (README).
#
# The R2 API token (S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY) is created by hand in the dashboard and put
# into Secrets Manager out of band; creating it here would put the secret into Terraform state.

resource "cloudflare_r2_bucket" "private" {
  account_id = var.account_id
  name       = "nivasgo-private${var.bucket_suffix}"
  location   = var.location_hint
}

resource "cloudflare_r2_bucket" "media" {
  account_id = var.account_id
  name       = "nivasgo-media${var.bucket_suffix}"
  location   = var.location_hint
}

# Abandoned multipart uploads hold storage; clear them after a day. Retention deletes are done by the app
# (app/retention.py) so each one is audit-logged. The one delete-by-age rule is quarantine/: files the
# malware scan caught (already audit-logged when quarantined, never served), kept 30 days for analysis.
resource "cloudflare_r2_bucket_lifecycle" "private" {
  account_id  = var.account_id
  bucket_name = cloudflare_r2_bucket.private.name
  rules = [
    {
      id         = "abort-incomplete-multipart-1d"
      enabled    = true
      conditions = { prefix = "" }
      abort_multipart_uploads_transition = {
        condition = { type = "Age", max_age = 86400 }
      }
    },
    {
      id                        = "quarantine-delete-30d"
      enabled                   = true
      conditions                = { prefix = "quarantine/" }
      delete_objects_transition = { condition = { type = "Age", max_age = 2592000 } }
    },
  ]
}

resource "cloudflare_r2_bucket_lifecycle" "media" {
  account_id  = var.account_id
  bucket_name = cloudflare_r2_bucket.media.name
  rules = [
    {
      id         = "abort-incomplete-multipart-1d"
      enabled    = true
      conditions = { prefix = "" }
      abort_multipart_uploads_transition = {
        condition = { type = "Age", max_age = 86400 }
      }
    },
  ]
}

# Bucket lock on the private bucket. No lock on media: a rejected or deleted photo must leave the
# public CDN immediately.
resource "cloudflare_r2_bucket_lock" "private" {
  account_id  = var.account_id
  bucket_name = cloudflare_r2_bucket.private.name
  rules = [
    for p in var.private_lock_prefixes : {
      id      = "retain-${var.private_lock_days}d-${p == "" ? "all" : trimsuffix(p, "/")}"
      enabled = true
      prefix  = p
      condition = {
        type            = "Age"
        max_age_seconds = var.private_lock_days * 86400
      }
    }
  ]
}

# Browsers upload straight to the private bucket with presigned PUTs (POST /v1/uploads).
resource "cloudflare_r2_bucket_cors" "private" {
  account_id  = var.account_id
  bucket_name = cloudflare_r2_bucket.private.name
  rules = [
    {
      id = "presigned-put"
      allowed = {
        methods = ["PUT"]
        origins = var.upload_cors_origins
        headers = ["content-type"]
      }
      max_age_seconds = 3600
    },
  ]
}

# Public CDN hostname for the media bucket only. The private bucket never gets a public domain.
resource "cloudflare_r2_custom_domain" "media" {
  account_id  = var.account_id
  bucket_name = cloudflare_r2_bucket.media.name
  zone_id     = var.zone_id
  domain      = var.media_hostname
  enabled     = true
  min_tls     = "1.2"
}
