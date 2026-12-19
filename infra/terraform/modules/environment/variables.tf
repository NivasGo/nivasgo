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

variable "deploy_workflows" {
  description = "Workflows (file@ref) allowed to assume this environment's deploy role (modules/deploy-role)."
  type        = list(string)
}

variable "allow_release_tagging" {
  type    = bool
  default = false
}

variable "allow_ecr_push" {
  type = bool
}

variable "bootstrap_script_path" {
  type = string
}

# The runtime variables of deploy/.env.example (tags [required] / [secret] / [optional]), split three ways:
#   ssm_parameters   CHANGE_ME placeholders Srini fills in: every [secret] (SecureString) plus the provider ids
#                    and required values only a person can give. fetch-env.sh skips a parameter still holding
#                    CHANGE_ME, so an unused provider's placeholder is harmless; deploy.sh stops while a
#                    [required] one is unset.
#   app settings     non-secret [required] values Terraform knows, written with real values (main.tf, String).
#   per-env          extra_ssm_parameters / extra_ssm_settings from envs/qa and envs/prod.
# Not in SSM: what deploy/docker-compose.yml and compose.<env>.yml fix themselves (DATABASE_URLs built from the
# DB passwords, TRUSTED_PROXY_CIDRS, ORIGIN_CHECK, API_URL, WEB_BASE_URL, SITE_URL, MALWARE_SCANNER)
# and the optional site texts with code defaults (add them here or by hand when needed).
variable "ssm_parameters" {
  description = "NAME => SecureString | String, created as CHANGE_ME placeholders under /nivasgo/<env>/."
  type        = map(string)
  nullable    = false
  default = {
    # [required] [secret]
    POSTGRES_PASSWORD    = "SecureString" # gitleaks:allow (a parameter type, not a password)
    MIGRATOR_DB_PASSWORD = "SecureString" # gitleaks:allow (a parameter type, not a password)
    API_DB_PASSWORD      = "SecureString" # gitleaks:allow (a parameter type, not a password)
    WORKER_DB_PASSWORD   = "SecureString" # gitleaks:allow (a parameter type, not a password)
    APP_SECRET           = "SecureString"
    JWT_KEYS             = "SecureString"
    TOTP_ENCRYPTION_KEY  = "SecureString"
    TURNSTILE_SECRET_KEY = "SecureString"
    # [required]
    TURNSTILE_SITE_KEY = "String"
    # [secret] [optional]: provider credentials
    MAPS_API_KEY            = "SecureString"
    MSG91_AUTH_KEY          = "SecureString"
    GUPSHUP_PASSWORD        = "SecureString" # gitleaks:allow (a parameter type, not a password)
    WA_VERIFY_TOKEN         = "SecureString"
    WA_APP_SECRET           = "SecureString"
    WA_ACCESS_TOKEN         = "SecureString"
    EXPO_ACCESS_TOKEN       = "SecureString"
    RAZORPAY_KEY_ID         = "SecureString"
    RAZORPAY_KEY_SECRET     = "SecureString"
    RAZORPAY_WEBHOOK_SECRET = "SecureString"
    CASHFREE_APP_ID         = "SecureString"
    CASHFREE_SECRET_KEY     = "SecureString"
    # [optional]: provider ids
    MAPS_BROWSER_KEY   = "String"
    MSG91_TEMPLATE_MAP = "String"
    GUPSHUP_USER_ID    = "String"
    WA_PHONE_NUMBER_ID = "String"
  }
}

variable "extra_ssm_parameters" {
  description = "Placeholders added for this environment only (e.g. PROD's provider choices)."
  type        = map(string)
  default     = {}
}

variable "extra_ssm_settings" {
  description = "Non-secret values written as String parameters for this environment only (e.g. QA's log adapters). Override a computed app setting by naming it here."
  type        = map(string)
  default     = {}
}

variable "s3_lock_days" {
  description = "S3_LOCK_DAYS: Object Lock retention on docs files/ (ADR 0030): 29 PROD, 7 QA."
  type        = number
}

variable "totp_required" {
  description = "TOTP_REQUIRED: true on PROD (refused otherwise), false on QA (ADR 0028)."
  type        = bool
}

variable "app_env" {
  description = "APP_ENV: staging on QA, production on PROD (ADR 0033)."
  type        = string

  validation {
    condition     = contains(["staging", "production"], var.app_env)
    error_message = "staging (QA) or production (PROD)."
  }
}

variable "ses_sandbox_recipients" {
  description = "SES sandbox (QA): also allow sending to the verified recipient identities, still only from an address at this environment's domain."
  type        = bool
  default     = false
}
