output "instance_id" {
  value = module.server.instance_id
}

output "public_ip" {
  value = module.server.public_ip
}

output "deploy_role_arn" {
  description = "GitHub environment variable AWS_ROLE_ARN for this environment."
  value       = module.deploy_role.role_arn
}

output "media_distribution_id" {
  value = module.cdn.distribution_id
}

output "alerts_topic_arn" {
  value = module.monitoring.alerts_topic_arn
}

# Non-secret settings the app needs; they come from compose.<env>.yml or SSM (String), never from code defaults.
output "app_settings" {
  description = "Values for the app's non-secret settings in this environment."
  value = {
    SITE_DOMAIN           = var.site_domain
    S3_REGION             = module.server.region
    S3_MEDIA_BUCKET       = module.storage.bucket_names["media"]
    S3_PRIVATE_BUCKET     = module.storage.bucket_names["docs"]
    S3_BACKUPS_BUCKET     = module.storage.bucket_names["backups"]
    MEDIA_PUBLIC_BASE_URL = module.cdn.media_base_url
    SES_REGION            = var.ses_region
    LOG_GROUP             = module.server.log_group_name
    SSM_PATH              = module.server.ssm_path
  }
}
