# Production defaults. envs/staging/variables.tf has the same variables with staging defaults.

variable "environment" {
  description = "APP_ENV and name suffix."
  type        = string
  default     = "production"
}

variable "region" {
  description = "AWS region. ap-south-1 (Mumbai) by default; ap-south-2 (Hyderabad) is the alternative (closer to users, fewer services and instance types; check RDS db.m7g/db.t4g and AWS Backup availability there before switching)."
  type        = string
  default     = "ap-south-1"
}

# --- Cloudflare -----------------------------------------------------------------------------------------

variable "cloudflare_zone_id" {
  description = "Zone id of the NivasGo domain."
  type        = string
}

variable "hostnames" {
  description = "Public hostnames. Keep them one level below the zone (free Universal SSL covers only *.domain)."
  type = object({
    web   = string
    admin = string
    api   = string
    media = string
  })
}

variable "manage_cloudflare_zone" {
  description = "Whether this env owns zone-wide settings and WAF/rate-limit rulesets. Exactly one env per zone (production)."
  type        = bool
  default     = true
}

variable "waf_admin_hostnames" {
  description = "Only used when manage_cloudflare_zone = true: every admin hostname in the zone (staging and production)."
  type        = list(string)
  default     = []
}

variable "admin_allowed_countries" {
  description = "Countries allowed to reach the admin console without a challenge."
  type        = list(string)
  default     = ["IN"]
}

variable "rate_limits" {
  description = "Per-IP rate limits (see modules/edge for plan limits). Only used when manage_cloudflare_zone = true."
  type = list(object({
    name                = string
    path_prefix         = string
    requests_per_period = number
    period              = number
    mitigation_timeout  = number
  }))
  default = [
    { name = "auth", path_prefix = "/v1/auth/", requests_per_period = 20, period = 10, mitigation_timeout = 60 },
    { name = "search", path_prefix = "/v1/search", requests_per_period = 300, period = 60, mitigation_timeout = 60 },
  ]
}

variable "enable_managed_waf" {
  description = "Cloudflare Managed Ruleset. Needs the Pro plan (PAID): ask before enabling."
  type        = bool
  default     = false
}

variable "bucket_suffix" {
  description = "S3 bucket name suffix (bucket names are global; add a project-specific suffix if taken)."
  type        = string
  default     = ""
}

variable "media_certificate_arn" {
  description = "ACM certificate in us-east-1 for hostnames.media (CloudFront requires us-east-1). Created by hand with DNS validation."
  type        = string
}

variable "s3_lock_days" {
  description = "S3 Object Lock (GOVERNANCE) on private files/ objects: days a document or CCTV photo cannot be removed, even after a delete (docs/adr/0030). 29, so a deleted file is gone within 30 days (lock + up to 1 day for the noncurrent-version expiry), matching the 30-day erasure promise."
  type        = number
  default     = 29
  validation {
    condition     = var.s3_lock_days >= 1 && var.s3_lock_days <= 29
    error_message = "s3_lock_days must be 1-29: lock + 1 day of version expiry must stay within the 30-day erasure promise (ADR 0030)."
  }
}

variable "noncurrent_version_days" {
  description = "Days an overwritten or deleted version of a private object is kept (undo window; see modules/storage)."
  type        = number
  default     = 1
}

# --- Network ------------------------------------------------------------------------------------------

variable "vpc_cidr" {
  type    = string
  default = "10.50.0.0/16"
}

variable "nat_gateway_count" {
  description = "0 = lean profile, no NAT (docs/adr/0030): tasks in public subnets with a public IP and no inbound from the internet. 1 or 2 = tasks in private subnets behind NAT (about $40+ a month each, see docs/ops/aws-cost-estimate.md)."
  type        = number
  default     = 0
}

# --- Database -----------------------------------------------------------------------------------------

variable "db_instance_class" {
  description = "Lean default: db.t4g.micro (Graviton, 2 vCPU burst, 1 GiB), Multi-AZ. Next step up: db.t4g.small, then db.t4g.medium (docs/ops/aws-cost-estimate.md)."
  type        = string
  default     = "db.t4g.micro"
}

variable "db_multi_az" {
  type    = bool
  default = true
}

variable "db_allocated_storage" {
  type    = number
  default = 20
}

variable "db_max_allocated_storage" {
  type    = number
  default = 100
}

variable "db_backup_retention_days" {
  description = "Point-in-time recovery window (staging 7, production 14)."
  type        = number
  default     = 14
}

# --- App ----------------------------------------------------------------------------------------------

variable "certificate_arn" {
  description = "ACM certificate ARN (in var.region) covering the web, admin and api hostnames."
  type        = string
}

variable "image_tag" {
  description = "Immutable image tag to deploy (e.g. the git SHA)."
  type        = string
}

variable "cpu_architecture" {
  description = "ARM64 (Graviton; Fargate ARM is about 44% cheaper in ap-south-1, docs/ops/aws-cost-estimate.md) or X86_64. Images must be built for it: CI builds linux/arm64 (job \"Docker images arm64\")."
  type        = string
  default     = "ARM64"
  validation {
    condition     = contains(["ARM64", "X86_64"], var.cpu_architecture)
    error_message = "cpu_architecture must be ARM64 or X86_64."
  }
}

variable "services" {
  description = "Fargate sizes (cpu units, MiB) and counts. Lean default: the smallest sizes, one task each. The worker task also runs the ClamAV sidecar (about 2.5 GiB), hence its 4 GiB."
  type = object({
    api    = object({ cpu = number, memory = number, desired_count = number })
    worker = object({ cpu = number, memory = number, desired_count = number })
    web    = object({ cpu = number, memory = number, desired_count = number })
    admin  = object({ cpu = number, memory = number, desired_count = number })
  })
  default = {
    api    = { cpu = 256, memory = 1024, desired_count = 1 } # 1 GiB: PDF rendering (WeasyPrint)
    worker = { cpu = 512, memory = 4096, desired_count = 1 } # worker + ClamAV sidecar
    web    = { cpu = 256, memory = 512, desired_count = 1 }
    admin  = { cpu = 256, memory = 512, desired_count = 1 }
  }
}

variable "api_autoscaling" {
  description = "Target tracking on average CPU; null = fixed count. Lean: 1 task, up to 3 under load."
  type = object({
    min_capacity       = number
    max_capacity       = number
    cpu_target_percent = number
  })
  default = { min_capacity = 1, max_capacity = 3, cpu_target_percent = 70 }
}

variable "api_settings" {
  description = "Non-secret API settings (SSM). See modules/app variable api_settings and the tfvars example."
  type        = map(string)
  default     = {}
}

variable "web_settings" {
  type    = map(string)
  default = {}
}

variable "admin_settings" {
  type    = map(string)
  default = {}
}

variable "enabled_optional_secrets" {
  description = "Optional secrets (ids) to inject once they hold a value."
  type        = set(string)
  default     = []
}

variable "otel_exporter_endpoint" {
  description = "OTLP endpoint; empty = telemetry off."
  type        = string
  default     = ""
}

variable "alarm_email" {
  description = "E-mail for alarm notifications; empty = none."
  type        = string
  default     = ""
}

variable "alb_deletion_protection" {
  type    = bool
  default = true
}

variable "origin_shared_secret" {
  description = "X-Origin-Auth value Cloudflare adds (edge module). Pass as TF_VAR_origin_shared_secret; never in a tfvars file in git. Same value as ORIGIN_SHARED_SECRET in Secrets Manager (production and staging)."
  type        = string
  sensitive   = true
}

variable "db_max_connections" {
  description = "Override of the RDS max_connections used by the connections alarm (null = the value for db_instance_class in main.tf)."
  type        = number
  default     = null
}
