output "private_bucket" {
  value = aws_s3_bucket.private.bucket
}

output "media_bucket" {
  value = aws_s3_bucket.media.bucket
}

output "private_bucket_arn" {
  value = aws_s3_bucket.private.arn
}

output "media_bucket_arn" {
  value = aws_s3_bucket.media.arn
}

output "s3_endpoint_url" {
  description = "S3_ENDPOINT_URL / S3_PUBLIC_ENDPOINT_URL: the regional endpoint (path-style URLs, so the web CSP allows one origin)."
  value       = "https://s3.${data.aws_region.current.region}.amazonaws.com"
}

output "s3_region" {
  value = data.aws_region.current.region
}

output "media_public_base_url" {
  value = "https://${var.media_hostname}"
}

output "media_distribution_id" {
  description = "For cache invalidations (aws cloudfront create-invalidation) if a photo must vanish from edge caches at once."
  value       = aws_cloudfront_distribution.media.id
}
