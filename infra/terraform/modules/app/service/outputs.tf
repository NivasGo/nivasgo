output "task_definition_arn" {
  value = aws_ecs_task_definition.this.arn
}

output "task_definition_arn_without_revision" {
  description = "Runs the latest ACTIVE revision (used by the schedules)."
  value       = aws_ecs_task_definition.this.arn_without_revision
}

output "family" {
  value = aws_ecs_task_definition.this.family
}

output "service_name" {
  value = var.create_service ? aws_ecs_service.this[0].name : null
}
