variable "env" {
  description = "qa or prod (CONTRACT)."
  type        = string
}

variable "zone_name" {
  description = "Route 53 hosted zone (envs/shared), e.g. nivasgo.com."
  type        = string
}

variable "site_domain" {
  description = "PROD nivasgo.com, QA qa.nivasgo.com. admin.<this> and media.<this> are derived."
  type        = string
}

variable "www_redirect" {
  description = "Also point www.<site_domain> at the box (Caddy redirects it to the apex). PROD only."
  type        = bool
  default     = false
}

variable "ses_region" {
  description = "SES region (SES_REGION). ap-south-2 has the SES API but no SMTP endpoint."
  type        = string
}

variable "instance_type" {
  type = string
}

variable "cpu_credits" {
  type = string
}

variable "root_volume_gb" {
  type = number
}

variable "vpc_cidr" {
  type = string
}

variable "log_retention_days" {
  type = number
}

variable "daily_snapshots" {
  type = bool
}

variable "termination_protection" {
  type    = bool
  default = true
}

variable "alarm_email" {
  type = string
}

variable "github_repository" {
  type    = string
  default = "NivasGo/nivasgo"
}

variable "deploy_subjects" {
  description = "GitHub OIDC subjects allowed to assume this environment's deploy role."
  type        = list(string)
}

variable "allow_ecr_push" {
  type = bool
}

variable "bootstrap_script_path" {
  type = string
}

# The runtime variables Srini sets per environment (API, web, admin; apps/*/.env.example and app/config.py as of
# 2026-12-08). Left out on purpose: tunables with safe code defaults, values Terraform or compose.<env>.yml
# already know (bucket names, regions, URLs, APP_ENV, S3_LOCK_DAYS), local-only settings (S3 access keys and
# endpoints, SMTP: the boxes use the instance role and the SES API), and ORIGIN_SHARED_SECRET (no Cloudflare,
# ADR 0033). Remove the payment/SMS provider you do not use in an environment: SSM cannot hold an empty value.
# Srini syncs this list once the app PRs land.
variable "ssm_parameters" {
  description = "NAME => SecureString | String, created as CHANGE_ME placeholders under /nivasgo/<env>/."
  type        = map(string)
  nullable    = false
  default = {
    # Secrets (SecureString)
    APP_SECRET              = "SecureString"
    JWT_KEYS                = "SecureString"
    TOTP_ENCRYPTION_KEY     = "SecureString"
    DATABASE_URL            = "SecureString"
    MIGRATION_DATABASE_URL  = "SecureString"
    TURNSTILE_SECRET_KEY    = "SecureString"
    MAPS_API_KEY            = "SecureString"
    RAZORPAY_KEY_SECRET     = "SecureString"
    RAZORPAY_WEBHOOK_SECRET = "SecureString"
    CASHFREE_SECRET_KEY     = "SecureString"
    MSG91_AUTH_KEY          = "SecureString"
    GUPSHUP_PASSWORD        = "SecureString" # gitleaks:allow (a parameter type, not a password)
    WA_ACCESS_TOKEN         = "SecureString"
    WA_APP_SECRET           = "SecureString"
    WA_VERIFY_TOKEN         = "SecureString"
    EXPO_ACCESS_TOKEN       = "SecureString"
    # Provider ids and per-environment settings (String)
    EMAIL_FROM                = "String"
    TURNSTILE_SITE_KEY        = "String"
    MAPS_BROWSER_KEY          = "String"
    RAZORPAY_KEY_ID           = "String"
    CASHFREE_APP_ID           = "String"
    MSG91_TEMPLATE_MAP        = "String"
    GUPSHUP_USER_ID           = "String"
    DLT_ENTITY_ID             = "String"
    SMS_SENDER_HEADER         = "String"
    WA_PHONE_NUMBER_ID        = "String"
    NOTIFICATION_PROVIDER_IDS = "String"
    NIVASGO_GSTIN             = "String"
  }
}

variable "extra_ssm_parameters" {
  description = "Added to ssm_parameters for this environment only (e.g. QA's simulated-payments secret)."
  type        = map(string)
  default     = {}
}
