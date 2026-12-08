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

output "app_settings" {
  description = "The non-secret settings Terraform writes to SSM for this environment."
  value       = local.app_settings
}
