variable "region" {
  description = "Region of the ECR repositories (the same region as the boxes: ap-south-2)."
  type        = string
  default     = "ap-south-2"
}

variable "zone_name" {
  type    = string
  default = "nivasgo.com"
}

variable "redirect_zone_name" {
  description = "Domain that only redirects to zone_name (PROD answers with a 301). Records are created by envs/prod."
  type        = string
  default     = "nivasgo.in"
}

variable "ecr_repositories" {
  description = "CONTRACT: nivasgo/api, nivasgo/web, nivasgo/admin, nivasgo/deploy."
  type        = list(string)
  default     = ["nivasgo/api", "nivasgo/web", "nivasgo/admin", "nivasgo/deploy"]

  validation {
    condition     = alltrue([for r in var.ecr_repositories : startswith(r, "nivasgo/")])
    error_message = "Repositories live under nivasgo/ (the IAM policies are scoped to repository/nivasgo/*)."
  }
}

variable "ecr_keep_images" {
  type    = number
  default = 20
}

variable "budget_limits_usd" {
  description = "Monthly cost budgets (USD), each e-mailed at 100% actual and 100% forecast."
  type        = list(number)
  default     = [10]
}

variable "budget_email" {
  description = "Receives budget alerts. Set in shared.tfvars (git-ignored); never committed."
  type        = string
}

variable "create_github_oidc_provider" {
  description = <<-EOT
    Create the GitHub Actions OIDC provider (token.actions.githubusercontent.com). Set false when the AWS account
    already has one (shared with another product): it is then looked up and its ARN is output.
  EOT
  type        = bool
  default     = true
}

variable "m365_domain_verification" {
  description = "Microsoft 365 domain verification TXT for nivasgo.com (\"MS=ms...\"); empty = no mail records (mail.tf)"
  type        = string
  default     = ""
}

variable "m365_mx" {
  description = "The MX host Microsoft 365 shows for nivasgo.com (admin centre > Settings > Domains > nivasgo.com > DNS records), e.g. \"nivasgo-com.mail.protection.outlook.com\" or a newer \"nivasgo-com.<xx>.mx.microsoft\"; empty = the classic name"
  type        = string
  default     = ""
}

variable "m365_dkim" {
  description = "Microsoft 365 DKIM CNAME targets for selector1 and selector2 (Defender portal > Email authentication > DKIM > nivasgo.com); empty = no DKIM records yet"
  type        = map(string)
  default     = {}

  validation {
    condition     = alltrue([for k in keys(var.m365_dkim) : contains(["selector1", "selector2"], k)])
    error_message = "m365_dkim keys are selector1 and selector2."
  }
}
