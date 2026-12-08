output "instance_id" {
  value = module.env.instance_id
}

output "public_ip" {
  value = module.env.public_ip
}

output "deploy_role_arn" {
  description = "Set as AWS_ROLE_ARN on the GitHub environment."
  value       = module.env.deploy_role_arn
}

output "media_distribution_id" {
  value = module.env.media_distribution_id
}

output "app_settings" {
  value = module.env.app_settings
}
