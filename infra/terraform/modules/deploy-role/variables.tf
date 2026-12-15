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

variable "github_subject_repository" {
  description = "How the repository appears at the start of the OIDC sub claim. NivasGo/nivasgo uses GitHub's immutable subjects (owner and repo with their numeric ids), checked with a probe on 14 Dec 2026; job_workflow_ref keeps the plain owner/repo."
  type        = string
  default     = "NivasGo@363367555/nivasgo@1478796944"
}

variable "github_environment" {
  description = "The GitHub environment the deploy jobs run in (qa or prod)."
  type        = string
}

variable "allowed_workflows" {
  description = <<-EOT
    Workflows (file@ref) allowed to assume the role, e.g. "deploy-qa.yml@refs/heads/main" or
    "deploy-prod.yml@refs/tags/v*". They are matched against the job_workflow_ref part of the token's sub claim,
    which the repository's OIDC subject template must include (docs/deploy/README.md, step 10). The only wildcard
    allowed is a trailing "refs/tags/v*".
  EOT
  type        = list(string)

  validation {
    condition = length(var.allowed_workflows) > 0 && alltrue([
      for w in var.allowed_workflows :
      can(regex("^[a-z0-9-]+[.]yml@refs/(heads/main|tags/v[*])$", w))
    ])
    error_message = "Each entry is <workflow>.yml@refs/heads/main or <workflow>.yml@refs/tags/v*; nothing else."
  }
}

variable "allow_ecr_push" {
  description = "QA builds and pushes images; PROD only deploys existing tags."
  type        = bool
}

variable "allow_release_tagging" {
  description = "PROD adds the v* tag to images that already exist (ecr:PutImage only: no layer upload, so it cannot push new content)."
  type        = bool
  default     = false
}
