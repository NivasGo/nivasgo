# AWS S3 in the deployment region (ap-south-1, Mumbai; docs/adr/0030, 0014): two buckets.
#
#   private  everything (raw uploads, documents, ID images, CCTV photos, unapproved photos). Never public.
#            Versioning + S3 Object Lock. The app locks files/ objects (GOVERNANCE, S3_LOCK_DAYS) when it
#            writes them; raw/ and photos/ are never locked, so deleting an EXIF-bearing original or a
#            rejected photo takes effect. Every overwritten or deleted version is kept for
#            noncurrent_version_days (undo window), then removed; locked versions only once their lock ends.
#   media    approved WebP photos only. Private too: CloudFront reads it with Origin Access Control and
#            serves it at the media hostname. Nothing else is ever public.
#
# The app reaches both with its ECS task role (modules/app/iam.tf); there are no S3 access keys.

data "aws_region" "current" {}

locals {
  private_name = "nivasgo-private${var.bucket_suffix}"
  media_name   = "nivasgo-media${var.bucket_suffix}"
}

# --- Private bucket -------------------------------------------------------------------------------------

resource "aws_s3_bucket" "private" {
  bucket              = local.private_name
  object_lock_enabled = true # can only be chosen at creation
  force_destroy       = false
}

resource "aws_s3_bucket_versioning" "private" {
  bucket = aws_s3_bucket.private.id
  versioning_configuration {
    status = "Enabled" # required by Object Lock
  }
}

# Object Lock with NO bucket-wide default retention: a default would also lock raw/ originals (EXIF,
# location) and rejected photos that must disappear when deleted. The app sets retention per object on files/.
resource "aws_s3_bucket_object_lock_configuration" "private" {
  bucket     = aws_s3_bucket.private.id
  depends_on = [aws_s3_bucket_versioning.private]
}

resource "aws_s3_bucket_server_side_encryption_configuration" "private" {
  bucket = aws_s3_bucket.private.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256" # SSE-S3: no per-request KMS cost
    }
  }
}

resource "aws_s3_bucket_public_access_block" "private" {
  bucket                  = aws_s3_bucket.private.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "private" {
  bucket = aws_s3_bucket.private.id
  rule {
    object_ownership = "BucketOwnerEnforced" # ACLs off
  }
}

# TLS only.
resource "aws_s3_bucket_policy" "private" {
  bucket     = aws_s3_bucket.private.id
  policy     = data.aws_iam_policy_document.private.json
  depends_on = [aws_s3_bucket_public_access_block.private]
}

data "aws_iam_policy_document" "private" {
  statement {
    sid       = "TlsOnly"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.private.arn, "${aws_s3_bucket.private.arn}/*"]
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

# Retention deletes are done by the app (app/retention.py) so each one is audit-logged. The lifecycle only
# clears multipart leftovers, malware-quarantined files after 30 days, and old versions.
resource "aws_s3_bucket_lifecycle_configuration" "private" {
  bucket     = aws_s3_bucket.private.id
  depends_on = [aws_s3_bucket_versioning.private]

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
      noncurrent_days = var.noncurrent_version_days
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

# Browsers upload straight to the private bucket with presigned PUTs (POST /v1/uploads).
resource "aws_s3_bucket_cors_configuration" "private" {
  bucket = aws_s3_bucket.private.id
  cors_rule {
    allowed_methods = ["PUT"]
    allowed_origins = var.upload_cors_origins
    allowed_headers = ["content-type"]
    max_age_seconds = 3600
  }
}

# --- Media bucket (served by CloudFront) ---------------------------------------------------------------

resource "aws_s3_bucket" "media" {
  bucket        = local.media_name
  force_destroy = false
}

resource "aws_s3_bucket_server_side_encryption_configuration" "media" {
  bucket = aws_s3_bucket.media.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "media" {
  bucket                  = aws_s3_bucket.media.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "media" {
  bucket = aws_s3_bucket.media.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "media" {
  bucket = aws_s3_bucket.media.id
  rule {
    id     = "abort-incomplete-multipart-1d"
    status = "Enabled"
    filter {}
    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
}

resource "aws_cloudfront_origin_access_control" "media" {
  name                              = local.media_name
  description                       = "NivasGo media bucket (approved photos)"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

data "aws_cloudfront_cache_policy" "optimized" {
  name = "Managed-CachingOptimized"
}

# CloudFront caches at the edge only; the bucket (the only copy) stays in the region. A rejected or deleted
# photo is removed from the bucket at once; its key is random and never reused, and the app stops linking it.
resource "aws_cloudfront_distribution" "media" {
  enabled         = true
  is_ipv6_enabled = true
  http_version    = "http2and3"
  comment         = "NivasGo media (${local.media_name})"
  aliases         = [var.media_hostname]
  price_class     = "PriceClass_200" # includes India edge locations

  origin {
    origin_id                = "media"
    domain_name              = aws_s3_bucket.media.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.media.id
  }

  default_cache_behavior {
    target_origin_id       = "media"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    compress               = false # WebP is already compressed
    cache_policy_id        = data.aws_cloudfront_cache_policy.optimized.id
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn      = var.media_certificate_arn # ACM in us-east-1 (CloudFront requires it)
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
}

resource "aws_s3_bucket_policy" "media" {
  bucket     = aws_s3_bucket.media.id
  policy     = data.aws_iam_policy_document.media.json
  depends_on = [aws_s3_bucket_public_access_block.media]
}

data "aws_iam_policy_document" "media" {
  statement {
    sid       = "CloudFrontReadsApprovedPhotos"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.media.arn}/*"]
    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.media.arn]
    }
  }
  statement {
    sid       = "TlsOnly"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.media.arn, "${aws_s3_bucket.media.arn}/*"]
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

# DNS only (not proxied): CloudFront already is the CDN for this hostname.
resource "cloudflare_dns_record" "media" {
  zone_id = var.zone_id
  name    = var.media_hostname
  type    = "CNAME"
  content = aws_cloudfront_distribution.media.domain_name
  proxied = false
  ttl     = 300
  comment = "NivasGo media CDN (CloudFront, Terraform)"
}
