# Identifiers only. No passwords, tokens or secret values (ADR 0025).

output "alb_dns_name" {
  value = module.app.alb_dns_name
}

output "urls" {
  value = module.edge.urls
}

output "ecr_repository_urls" {
  value = module.app.ecr_repository_urls
}

output "ecs_cluster_name" {
  value = module.app.cluster_name
}

output "ecs_service_names" {
  value = module.app.service_names
}

output "migrate_task_definition" {
  value = module.app.migrate_task_definition
}

output "db_setup_task_definition" {
  value = module.app.db_setup_task_definition
}

output "private_subnet_ids" {
  description = "For `aws ecs run-task` (migrate, sync_templates)."
  value       = module.network.private_subnet_ids
}

output "worker_security_group_id" {
  description = "For `aws ecs run-task` (migrate, sync_templates)."
  value       = module.network.security_group_ids.worker
}

output "rds_endpoint" {
  value = module.database.endpoint
}

output "rds_master_user_secret_arn" {
  description = "ARN of the RDS-managed secret with the schema owner's password (ARN only)."
  value       = module.database.master_user_secret_arn
}

output "secrets" {
  description = "Secrets Manager names/ARNs to fill out of band."
  value       = module.app.secrets
}

output "ssm_parameter_prefix" {
  value = module.app.ssm_parameter_prefix
}

output "s3_buckets" {
  value = {
    private               = module.storage.private_bucket
    media                 = module.storage.media_bucket
    media_distribution_id = module.storage.media_distribution_id
  }
}

output "alarm_topic_arn" {
  value = module.app.alarm_topic_arn
}
