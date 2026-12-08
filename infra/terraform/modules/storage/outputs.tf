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

output "malware_protection_plan_arn" {
  description = "GuardDuty Malware Protection for S3 plan on the docs bucket."
  value       = aws_guardduty_malware_protection_plan.docs.arn
}
