# The three S3 buckets of one environment (ADR 0033 and its bucket contract):
#
#   media    nivasgo-<env>-media    approved WebP photos only. Private: CloudFront reads it with Origin Access
#                                   Control (modules/cdn owns its bucket policy). Nothing else is ever public.
#   docs     nivasgo-<env>-docs     everything else (uploads, documents, ID images, unapproved photos). Never
#                                   public, never behind the CDN; presigned GET only. Versioning + Object Lock:
#                                   the app locks files/ objects (GOVERNANCE, S3_LOCK_DAYS) when it writes them;
#                                   raw/ and photos/ are never locked, so deleting an EXIF original or a rejected
#                                   photo takes effect.
#   backups  nivasgo-<env>-backups  WAL-G (walg/) and pg_dump (pgdump/daily/, pgdump/monthly/). Versioned so a
#                                   compromised box cannot destroy history (it may not delete versions).
#
# The box reaches all three with its instance role (modules/server/iam.tf); there are no S3 access keys.

locals {
  buckets = {
    media   = "${var.bucket_prefix}-media"
    docs    = "${var.bucket_prefix}-docs"
    backups = "${var.bucket_prefix}-backups"
  }
}

resource "aws_s3_bucket" "this" {
  for_each = local.buckets
  bucket   = each.value
  # Object Lock can only be chosen when a bucket is created.
  object_lock_enabled = each.key == "docs"
  force_destroy       = false

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_public_access_block" "this" {
  for_each                = aws_s3_bucket.this
  bucket                  = each.value.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "this" {
  for_each = aws_s3_bucket.this
  bucket   = each.value.id
  rule {
    object_ownership = "BucketOwnerEnforced" # ACLs off
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "this" {
  for_each = aws_s3_bucket.this
  bucket   = each.value.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256" # SSE-S3: no per-request KMS cost
    }
  }
}

resource "aws_s3_bucket_versioning" "this" {
  for_each = { for k, v in aws_s3_bucket.this : k => v if k != "media" }
  bucket   = each.value.id
  versioning_configuration {
    status = "Enabled" # docs: required by Object Lock; backups: deleted dumps stay recoverable
  }
}

# Object Lock with NO bucket-wide default retention: a default would also lock raw/ originals (EXIF, location)
# and rejected photos that must disappear when deleted. The app sets retention per object on files/.
resource "aws_s3_bucket_object_lock_configuration" "docs" {
  bucket     = aws_s3_bucket.this["docs"].id
  depends_on = [aws_s3_bucket_versioning.this]
}

# TLS only, on the private buckets. The media bucket's policy (TLS only + CloudFront OAC) lives in modules/cdn,
# because it names the distribution.
data "aws_iam_policy_document" "tls_only" {
  for_each = { for k, v in aws_s3_bucket.this : k => v if k != "media" }
  statement {
    sid       = "TlsOnly"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [each.value.arn, "${each.value.arn}/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "private" {
  for_each   = data.aws_iam_policy_document.tls_only
  bucket     = aws_s3_bucket.this[each.key].id
  policy     = each.value.json
  depends_on = [aws_s3_bucket_public_access_block.this]
}

# --- Lifecycle ---------------------------------------------------------------------------------------------

# Retention deletes are done by the app (app/retention.py) so each one is audit-logged. The lifecycle only
# clears multipart leftovers, malware-quarantined files after 30 days, and old versions (locked versions only
# once their lock ends).
resource "aws_s3_bucket_lifecycle_configuration" "docs" {
  bucket     = aws_s3_bucket.this["docs"].id
  depends_on = [aws_s3_bucket_versioning.this]

  rule {
    id     = "abort-incomplete-multipart-1d"
    status = "Enabled"
    filter {}
    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }

  rule {
    id     = "noncurrent-versions"
    status = "Enabled"
    filter {}
    noncurrent_version_expiration {
      noncurrent_days = var.docs_noncurrent_version_days
    }
    expiration {
      expired_object_delete_marker = true
    }
  }

  rule {
    id     = "quarantine-delete-30d"
    status = "Enabled"
    filter {
      prefix = "quarantine/"
    }
    expiration {
      days = 30
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "media" {
  bucket = aws_s3_bucket.this["media"].id
  rule {
    id     = "abort-incomplete-multipart-1d"
    status = "Enabled"
    filter {}
    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
}

# Backups: the box's scripts and WAL-G prune what they keep (30 daily, 12 monthly dumps; 7-day PITR). The
# lifecycle moves everything older than 30 days to a cheaper class, expires dumps the scripts missed (backstop),
# and removes deleted/overwritten versions after backup_noncurrent_days.
resource "aws_s3_bucket_lifecycle_configuration" "backups" {
  bucket     = aws_s3_bucket.this["backups"].id
  depends_on = [aws_s3_bucket_versioning.this]

  rule {
    id     = "cheaper-after-30d"
    status = "Enabled"
    filter {}
    transition {
      days          = 30
      storage_class = var.backup_cold_storage_class
    }
    noncurrent_version_expiration {
      noncurrent_days = var.backup_noncurrent_days
    }
    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }

  rule {
    id     = "pgdump-daily-backstop"
    status = "Enabled"
    filter {
      prefix = "pgdump/daily/"
    }
    expiration {
      days = 40
    }
  }

  rule {
    id     = "pgdump-monthly-backstop"
    status = "Enabled"
    filter {
      prefix = "pgdump/monthly/"
    }
    expiration {
      days = 400
    }
  }

}

# Browsers upload straight to S3 with presigned PUTs into the docs bucket (POST /v1/uploads; app/storage.py
# presign_put; apps/web FileUpload and PhotoUploader send only Content-Type). Downloads are presigned GETs the
# browser navigates to (no JS fetch), so GET needs no CORS. Nothing else ever talks to S3 from a browser.
resource "aws_s3_bucket_cors_configuration" "docs" {
  bucket = aws_s3_bucket.this["docs"].id
  cors_rule {
    allowed_methods = ["PUT"]
    allowed_origins = var.upload_cors_origins
    allowed_headers = ["content-type"]
    expose_headers  = ["ETag"]
    max_age_seconds = 3600
  }
}
