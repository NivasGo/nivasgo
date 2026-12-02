output "private_bucket" {
  value = cloudflare_r2_bucket.private.name
}

output "media_bucket" {
  value = cloudflare_r2_bucket.media.name
}

output "s3_endpoint_url" {
  description = "S3_ENDPOINT_URL / S3_PUBLIC_ENDPOINT_URL for R2."
  value       = "https://${var.account_id}.r2.cloudflarestorage.com"
}

output "media_public_base_url" {
  value = "https://${var.media_hostname}"
}
