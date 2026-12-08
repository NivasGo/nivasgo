output "instance_id" {
  value = aws_instance.box.id
}

output "public_ip" {
  value = aws_eip.box.public_ip
}

output "instance_role_arn" {
  value = aws_iam_role.box.arn
}

output "log_group_name" {
  value = aws_cloudwatch_log_group.app.name
}

output "ssm_path" {
  value = local.ssm_path
}

output "cloudwatch_agent_config_parameter" {
  value = aws_ssm_parameter.cloudwatch_agent.name
}

output "region" {
  value = local.region
}
