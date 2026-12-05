output "alb_dns_name" {
  value = aws_lb.this.dns_name
}

output "ecr_repository_urls" {
  value = { for k, r in aws_ecr_repository.this : k => r.repository_url }
}

output "cluster_name" {
  value = aws_ecs_cluster.this.name
}

output "service_names" {
  value = {
    api    = module.api.service_name
    worker = module.worker.service_name
    web    = module.web.service_name
    admin  = module.admin.service_name
  }
}

output "migrate_task_definition" {
  description = "Family of the one-off migrate task (aws ecs run-task --task-definition <this>)."
  value       = module.migrate.family
}

output "db_setup_task_definition" {
  description = "Family of the one-off db-setup task: ONCE per new database, before the first migrate."
  value       = module.db_setup.family
}

output "secrets" {
  description = "Secrets Manager secrets by consumer: name, ARN, the JSON keys it holds and those injected now (identifiers only; values are set out of band)."
  value = { for c, s in aws_secretsmanager_secret.this : c => {
    name     = s.name
    arn      = s.arn
    keys     = sort([for k, v in local.secret_keys : k if contains(v.in, c)])
    injected = sort([for k in local.injected_keys : k if contains(local.secret_keys[k].in, c)])
  } }
}

output "ssm_parameter_prefix" {
  value = local.ssm_prefix
}

output "alarm_topic_arn" {
  value = aws_sns_topic.alarms.arn
}

output "migrate_run_task_network" {
  description = "--network-configuration value for aws ecs run-task (migrate, and any one-off task)."
  value       = "awsvpcConfiguration={subnets=[${join(",", var.task_subnet_ids)}],securityGroups=[${var.security_group_ids.worker}],assignPublicIp=${var.task_public_ip ? "ENABLED" : "DISABLED"}}"
}
