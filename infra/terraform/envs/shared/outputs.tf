output "name_servers" {
  description = "Set these at the domain registrar."
  value       = aws_route53_zone.this.name_servers
}

output "zone_id" {
  value = aws_route53_zone.this.zone_id
}

output "redirect_name_servers" {
  description = "Set these at the registrar of the redirect domain (nivasgo.in)."
  value       = aws_route53_zone.redirect.name_servers
}

output "ecr_repository_urls" {
  value = { for k, v in aws_ecr_repository.this : k => v.repository_url }
}

output "github_oidc_provider_arn" {
  description = "The GitHub OIDC provider the deploy roles trust: created here, or the account's existing one."
  value       = local.github_oidc_provider_arn
}
