output "distribution_id" {
  description = "For invalidating a removed photo before its TTL (aws cloudfront create-invalidation)."
  value       = aws_cloudfront_distribution.media.id
}

output "media_base_url" {
  value = "https://${var.media_hostname}"
}
