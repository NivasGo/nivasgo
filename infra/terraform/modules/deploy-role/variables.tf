variable "env" {
  type = string
}

variable "oidc_provider_arn" {
  description = "GitHub OIDC provider (envs/shared)."
  type        = string
}

variable "github_repository" {
  description = "owner/repo allowed to assume the role."
  type        = string
  default     = "NivasGo/nivasgo"
}

variable "allowed_subjects" {
  description = "Token subjects after \"repo:<owner/repo>:\", e.g. ref:refs/heads/main or environment:prod. Exact match, no wildcards."
  type        = list(string)

  validation {
    condition     = length(var.allowed_subjects) > 0 && alltrue([for s in var.allowed_subjects : !strcontains(s, "*")])
    error_message = "List at least one exact subject; wildcards are not allowed."
  }
}

variable "allow_ecr_push" {
  description = "QA builds and pushes images; PROD only deploys existing tags."
  type        = bool
}
