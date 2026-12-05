variable "name" {
  description = "Name prefix, e.g. \"nivasgo-staging\"."
  type        = string
}

variable "environment" {
  description = "APP_ENV for every process: staging or production."
  type        = string

  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment must be staging or production."
  }
}

variable "region" {
  type = string
}

variable "vpc_id" {
  type = string
}

variable "public_subnet_ids" {
  type = list(string)
}

variable "task_subnet_ids" {
  description = "Where ECS tasks run (network module: public subnets without NAT, private with NAT)."
  type        = list(string)
}

variable "task_public_ip" {
  description = "Whether tasks get a public IP (network module; true in the lean profile without NAT)."
  type        = bool
}

variable "security_group_ids" {
  description = "From the network module: alb, api, web, worker, db."
  type        = map(string)
}

variable "certificate_arn" {
  description = "ACM certificate (same region as the ALB) covering the web, admin and api hostnames. Cloudflare connects to the ALB with SSL mode Full (strict), so it must be valid for those names."
  type        = string
}

variable "hostnames" {
  description = "{ web, admin, api } public hostnames (ALB host-header routing)."
  type = object({
    web   = string
    admin = string
    api   = string
  })
}

variable "image_tag" {
  description = "Immutable image tag deployed for api (also worker, jobs, migrate), web and admin, e.g. the git SHA."
  type        = string
}

variable "cpu_architecture" {
  description = "X86_64 or ARM64 for every task."
  type        = string
  default     = "ARM64"
}

variable "services" {
  description = "Fargate size and initial count per long-running service. cpu in units (1024 = 1 vCPU), memory in MiB."
  type = object({
    api    = object({ cpu = number, memory = number, desired_count = number })
    worker = object({ cpu = number, memory = number, desired_count = number })
    web    = object({ cpu = number, memory = number, desired_count = number })
    admin  = object({ cpu = number, memory = number, desired_count = number })
  })
}

variable "clamav_memory_reservation" {
  description = "MiB reserved for the ClamAV sidecar inside the worker task (clamd holds the signatures in memory, about twice while it reloads them). services.worker.memory must cover it plus the worker."
  type        = number
  default     = 2560
}

variable "api_autoscaling" {
  description = "API autoscaling on average CPU, or null for a fixed count (staging)."
  type = object({
    min_capacity       = number
    max_capacity       = number
    cpu_target_percent = number
  })
  default = null
}

variable "job_size" {
  description = "Fargate size for scheduled jobs and the migrate task."
  type        = object({ cpu = number, memory = number })
  default     = { cpu = 512, memory = 1024 }
}

variable "schedules" {
  description = "EventBridge Scheduler expressions (timezone Asia/Kolkata) for the scheduled jobs. cleanup also runs inside the worker every 10 minutes; this daily run is a backstop."
  type = object({
    cleanup      = string
    vacancy_ping = string
  })
  default = {
    cleanup      = "cron(0 3 * * ? *)"
    vacancy_ping = "cron(0 10 * * ? *)"
  }
}

# --- Settings (SSM Parameter Store, String) ------------------------------------------------------------

variable "storage" {
  description = "From the storage module: private_bucket, media_bucket, private_bucket_arn, media_bucket_arn, s3_endpoint_url, s3_region, media_public_base_url, lock_days."
  type        = map(string)
}

variable "api_settings" {
  description = <<-EOT
    Non-secret API/worker/job settings (P in docs/runbooks/go-live-config.md), e.g. SMS_ADAPTER,
    WHATSAPP_ADAPTER, NOTIFICATION_PROVIDER_IDS, PAYMENTS_PROVIDER, RAZORPAY_KEY_ID, TERMS_VERSION. Stored
    as SSM String parameters under /nivasgo/<env>/api/. Empty values are skipped. Values computed by
    Terraform (APP_ENV, S3_*, WEB_BASE_URL...) are added automatically and win over these.
  EOT
  type        = map(string)
  default     = {}
}

variable "web_settings" {
  description = "Non-secret runtime settings for the web app (ANDROID_CERT_SHA256, APPLE_TEAM_ID, MAPS_PROVIDER, MAPS_BROWSER_KEY...). The image reads everything at runtime; it has no build-time settings."
  type        = map(string)
  default     = {}
}

variable "admin_settings" {
  description = "Non-secret runtime settings for the admin app."
  type        = map(string)
  default     = {}
}

variable "otel_exporter_endpoint" {
  description = "OTLP endpoint for traces/metrics (OTEL_EXPORTER_OTLP_ENDPOINT). Empty = telemetry off (the parameter is not created)."
  type        = string
  default     = ""
}

# --- Secrets (Secrets Manager) -------------------------------------------------------------------------

variable "enabled_optional_secrets" {
  description = <<-EOT
    Optional secret keys to inject into the API-image tasks, by env var name (see local.secret_keys in
    config.tf), e.g. ["MSG91_AUTH_KEY", "WA_ACCESS_TOKEN", "WA_APP_SECRET", "WA_VERIFY_TOKEN",
    "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET", "MAPS_API_KEY"]. A key is only injected once listed
    here, because ECS cannot start a task whose secret lacks a referenced JSON key.
  EOT
  type        = set(string)
  default     = []
}

variable "secret_recovery_window_days" {
  description = "Days a deleted secret can still be restored."
  type        = number
  default     = 7
}

# --- Observability ------------------------------------------------------------------------------------

variable "log_retention_days" {
  description = "CloudWatch log retention. CERT-In (Directions of 28 April 2022) requires ICT system logs to be kept for 180 days, in India."
  type        = number
  default     = 180

  validation {
    condition     = var.log_retention_days >= 180
    error_message = "CERT-In: keep logs at least 180 days."
  }
}

variable "db_instance_id" {
  description = "RDS instance identifier for the alarms."
  type        = string
}

variable "db_master_secret_arn" {
  description = "The RDS-managed master user secret (manage_master_user_password). Read only by the db-setup task."
  type        = string
}

variable "db_kms_key_arn" {
  description = "KMS key that encrypts the master user secret (the database module's data key)."
  type        = string
}

variable "alarm_email" {
  description = "E-mail subscribed to the alarm SNS topic (confirmation mail must be accepted). Empty = no subscription."
  type        = string
  default     = ""
}

variable "alarm_thresholds" {
  description = "Alarm thresholds: ALB 5xx as % of requests, API p95 latency in seconds, RDS CPU %, RDS free storage in GiB, RDS freeable memory in MB, RDS CPU credit balance (burstable classes), RDS connections as % of db_max_connections."
  type = object({
    alb_5xx_percent        = number
    api_p95_seconds        = number
    db_cpu_percent         = number
    db_free_storage_gb     = number
    db_freeable_memory_mb  = optional(number, 150)
    db_cpu_credit_balance  = optional(number, 20)
    db_connections_percent = optional(number, 80)
  })
  default = {
    alb_5xx_percent    = 2
    api_p95_seconds    = 0.3
    db_cpu_percent     = 80
    db_free_storage_gb = 10
  }
}

variable "alb_deletion_protection" {
  type    = bool
  default = true
}

variable "db_max_connections" {
  description = "max_connections of the RDS instance (RDS default: DBInstanceClassMemory / 9531392). The connections alarm fires at alarm_thresholds.db_connections_percent of it. Confirm with SHOW max_connections after a create or resize."
  type        = number
}

variable "clamav_image" {
  description = "ClamAV image (clamd + freshclam), run as a sidecar in the worker task. Pulled from Docker Hub over HTTPS; the tag is rebuilt daily with fresh signatures. The Debian-based image, because it is multi-arch (amd64 + arm64); clamav/clamav is amd64 only. Same tag as infra/docker-compose.yml."
  type        = string
  default     = "clamav/clamav-debian:1.5.5"
}

variable "security_alarm_thresholds" {
  description = "Security-event alarms (alarms.tf). Tune after a few weeks of real traffic."
  type = object({
    auth_failures_per_5_min      = number
    denials_per_5_min            = number
    authority_denials_per_15_min = number
  })
  default = {
    auth_failures_per_5_min      = 100
    denials_per_5_min            = 100
    authority_denials_per_15_min = 5
  }
}

variable "trusted_proxy_cidrs" {
  description = "Networks whose X-Forwarded-For the API believes (client IP for rate limits): the VPC (web/admin, ALB) and Cloudflare."
  type        = list(string)
  validation {
    condition     = length(var.trusted_proxy_cidrs) > 0 && !contains(var.trusted_proxy_cidrs, "0.0.0.0/0") && !contains(var.trusted_proxy_cidrs, "::/0")
    error_message = "List the VPC and Cloudflare ranges; never every address."
  }
}
