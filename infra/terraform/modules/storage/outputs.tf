output "bucket_names" {
  description = "media, docs, backups."
  value       = { for k, v in aws_s3_bucket.this : k => v.bucket }
}

output "bucket_arns" {
  description = "media, docs, backups."
  value       = { for k, v in aws_s3_bucket.this : k => v.arn }
}

output "media_bucket_regional_domain_name" {
  value = aws_s3_bucket.this["media"].bucket_regional_domain_name
}

output "media_bucket_id" {
  value = aws_s3_bucket.this["media"].id
}
