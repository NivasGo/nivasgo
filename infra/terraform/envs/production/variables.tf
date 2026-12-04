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

variable "cloudflare_account_id" {
  description = "Cloudflare account id (identifier, not secret)."
  type        = string
}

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
  description = "R2 bucket name suffix."
  type        = string
  default     = ""
}

variable "r2_private_lock_days" {
  type    = number
  default = 7
}

variable "r2_private_lock_prefixes" {
  description = "Private-bucket prefixes under the bucket lock (see modules/storage)."
  type        = list(string)
  default     = ["files/"]
}

# --- Network ------------------------------------------------------------------------------------------

variable "vpc_cidr" {
  type    = string
  default = "10.50.0.0/16"
}

variable "nat_gateway_count" {
  description = "1 in staging; one per AZ (2) in production."
  type        = number
  default     = 2
}

# --- Database -----------------------------------------------------------------------------------------

variable "db_instance_class" {
  description = "Production db.m7g.large (Graviton, 2 vCPU, 8 GiB), Multi-AZ."
  type        = string
  default     = "db.m7g.large"
}

variable "db_multi_az" {
  type    = bool
  default = true
}

variable "db_allocated_storage" {
  type    = number
  default = 50
}

variable "db_max_allocated_storage" {
  type    = number
  default = 200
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
  type    = string
  default = "X86_64"
}

variable "services" {
  description = "Fargate sizes. Production api: 3 x (1 vCPU, 2 GB), autoscaling 3-8 on CPU 60%."
  type = object({
    api    = object({ cpu = number, memory = number, desired_count = number })
    worker = object({ cpu = number, memory = number, desired_count = number })
    web    = object({ cpu = number, memory = number, desired_count = number })
    admin  = object({ cpu = number, memory = number, desired_count = number })
    clamav = object({ cpu = number, memory = number, desired_count = number })
  })
  default = {
    api    = { cpu = 1024, memory = 2048, desired_count = 3 }
    worker = { cpu = 512, memory = 1024, desired_count = 1 }
    web    = { cpu = 512, memory = 1024, desired_count = 2 }
    admin  = { cpu = 256, memory = 512, desired_count = 1 }
    clamav = { cpu = 512, memory = 3072, desired_count = 1 } # clamd holds the signatures in memory (~1.5 GB)
  }
}

variable "api_autoscaling" {
  description = "Target tracking on average CPU; null = fixed count."
  type = object({
    min_capacity       = number
    max_capacity       = number
    cpu_target_percent = number
  })
  default = { min_capacity = 3, max_capacity = 8, cpu_target_percent = 60 }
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
