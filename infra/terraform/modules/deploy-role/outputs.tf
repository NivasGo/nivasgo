output "role_arn" {
  description = "GitHub repository/environment variable AWS_ROLE_ARN."
  value       = aws_iam_role.deploy.arn
}
