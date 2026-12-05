# Identifiers only; no secrets.

output "public_ip" {
  description = "Elastic IP of the box (Cloudflare origin)."
  value       = aws_eip.box.public_ip
}

output "instance_id" {
  value = aws_instance.box.id
}

output "architecture" {
  description = "Image architecture the box needs: arm64 (t4g) or amd64 (t3a)."
  value       = local.arch
}

output "shell" {
  description = "Shell on the box (SSM Session Manager; there is no SSH)."
  value       = "aws ssm start-session --region ${var.region} --target ${aws_instance.box.id}"
}

output "log_group" {
  value = aws_cloudwatch_log_group.box.name
}

output "backup_bucket" {
  description = "S3 bucket for the daily pg_dump (BACKUP_BUCKET in /opt/nivasgo/staging.env)."
  value       = aws_s3_bucket.backups.bucket
}
