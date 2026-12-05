# Runtime configuration (ADR 0025):
#   - secrets: ONE aws_secretsmanager_secret per consumer (api, worker, web, admin), each a JSON object whose
#     keys are the S variables of docs/runbooks/go-live-config.md that consumer needs. Terraform creates the
#     empty secrets only; VALUES are put in out of band (`aws secretsmanager put-secret-value`, README), so they
#     never reach the repo, tfvars or Terraform state. Four secrets instead of ~23 (USD 1.60 instead of 9.20 a
#     month per environment) while each service still sees only its own keys.
#   - non-secret settings are SSM String parameters.
# Both are injected by ECS as environment variables through `secrets` (valueFrom ARN; for a secret
# "<arn>:<JSON key>::"). A task definition only references the keys its task needs.

locals {
  secret_consumers = ["api", "worker", "web", "admin"]

  # Which consumer secret each task kind reads: jobs run the worker command; migrate is part of the API deploy.
  task_secret_source = { api = "api", worker = "worker", migrate = "api", web = "web", admin = "admin" }

  # JSON key (= env var) => the consumer secrets that hold it, the task kinds it is injected into, whether every
  # such task needs it (core) and a note. Keys held by api and worker (APP_SECRET, JWT_KEYS, ...) must have the
  # SAME value in both: the README's put-secret-value step writes both from one file.
  app_tasks = ["api", "worker", "migrate"]
  secret_keys = {
    DATABASE_URL              = { in = ["api", "worker"], tasks = ["api", "worker"], core = true, note = "api: nivasgo_api_login, worker: nivasgo_worker_login (different values), ...@<rds>/nivasgo?sslmode=require" }
    MIGRATION_DATABASE_URL    = { in = ["api"], tasks = ["migrate"], core = true, note = "the migration login nivasgo_migrator (schema owner, never the RDS master); its own random password. Created by the db-setup task" }
    REPORTING_DATABASE_URL    = { in = ["worker"], tasks = [], core = false, note = "nivasgo_report_login, for reporting tools only; never injected into a task" }
    APP_SECRET                = { in = ["api", "worker"], tasks = local.app_tasks, core = true, note = "64+ random chars" }
    JWT_KEYS                  = { in = ["api", "worker"], tasks = local.app_tasks, core = true, note = "kid:secret[,kid:secret], secrets >= 32 chars" }
    TOTP_ENCRYPTION_KEY       = { in = ["api", "worker"], tasks = local.app_tasks, core = true, note = "32 random bytes, base64" }
    TURNSTILE_SECRET_KEY      = { in = ["api", "worker"], tasks = local.app_tasks, core = true, note = "Cloudflare Turnstile secret; production refuses the test keys" }
    MSG91_AUTH_KEY            = { in = ["api", "worker"], tasks = local.app_tasks, core = false, note = "SMS_ADAPTER=msg91" }
    GUPSHUP_USER_ID           = { in = ["api", "worker"], tasks = local.app_tasks, core = false, note = "SMS_ADAPTER=gupshup" }
    GUPSHUP_PASSWORD          = { in = ["api", "worker"], tasks = local.app_tasks, core = false, note = "SMS_ADAPTER=gupshup" }
    WA_ACCESS_TOKEN           = { in = ["api", "worker"], tasks = local.app_tasks, core = false, note = "WHATSAPP_ADAPTER=cloud_api" }
    WA_APP_SECRET             = { in = ["api", "worker"], tasks = local.app_tasks, core = false, note = "WhatsApp webhook signatures" }
    WA_VERIFY_TOKEN           = { in = ["api", "worker"], tasks = local.app_tasks, core = false, note = "WhatsApp webhook verification" }
    SMTP_USERNAME             = { in = ["api", "worker"], tasks = local.app_tasks, core = false, note = "only with EMAIL_ADAPTER=smtp" }
    SMTP_PASSWORD             = { in = ["api", "worker"], tasks = local.app_tasks, core = false, note = "only with EMAIL_ADAPTER=smtp" }
    EXPO_ACCESS_TOKEN         = { in = ["api", "worker"], tasks = local.app_tasks, core = false, note = "only with Expo enhanced push security" }
    MAPS_API_KEY              = { in = ["api", "worker"], tasks = local.app_tasks, core = false, note = "server key of MAPS_PROVIDER" }
    RAZORPAY_KEY_SECRET       = { in = ["api", "worker"], tasks = local.app_tasks, core = false, note = "PAYMENTS_PROVIDER=razorpay" }
    RAZORPAY_WEBHOOK_SECRET   = { in = ["api", "worker"], tasks = local.app_tasks, core = false, note = "PAYMENTS_PROVIDER=razorpay" }
    CASHFREE_SECRET_KEY       = { in = ["api", "worker"], tasks = local.app_tasks, core = false, note = "PAYMENTS_PROVIDER=cashfree" }
    PAYMENTS_SIMULATED_SECRET = { in = ["api", "worker"], tasks = local.app_tasks, core = false, note = "staging with ALLOW_SIMULATED_PAYMENTS only; never production" }
    ORIGIN_SHARED_SECRET      = { in = local.secret_consumers, tasks = ["api", "worker", "migrate", "web", "admin"], core = true, note = "48+ random chars; the same value as the Cloudflare Transform Rule (edge module). The API checks it (app/origin.py); web/admin send it on their API calls" }
  }

  injected_keys = toset([
    for k, s in local.secret_keys : k
    if length(s.tasks) > 0 && (s.core || contains(var.enabled_optional_secrets, k))
  ])

  # Env var => "<secret arn>:<key>::", per task kind.
  task_secret_env = {
    for task, source in local.task_secret_source : task => {
      for k in local.injected_keys : k => "${aws_secretsmanager_secret.this[source].arn}:${k}::"
      if contains(local.secret_keys[k].tasks, task) && contains(local.secret_keys[k].in, source)
    }
  }

  # --- SSM settings ---------------------------------------------------------------------------------

  api_computed_settings = merge(
    {
      APP_ENV                = var.environment
      TRUSTED_PROXY_CIDRS    = join(",", var.trusted_proxy_cidrs)
      S3_ENDPOINT_URL        = var.storage.s3_endpoint_url
      S3_PUBLIC_ENDPOINT_URL = var.storage.s3_endpoint_url
      S3_REGION              = var.storage.s3_region
      S3_LOCK_DAYS           = var.storage.lock_days
      S3_LOCK_PREFIXES       = "files/"
      S3_PRIVATE_BUCKET      = var.storage.private_bucket
      S3_MEDIA_BUCKET        = var.storage.media_bucket
      MEDIA_PUBLIC_BASE_URL  = var.storage.media_public_base_url
      S3_AUTO_CREATE_BUCKET  = "false"
      WEB_BASE_URL           = "https://${var.hostnames.web}"
      EMAIL_ADAPTER          = "ses"
      SES_REGION             = var.region
    },
    var.otel_exporter_endpoint == "" ? {} : { OTEL_EXPORTER_OTLP_ENDPOINT = var.otel_exporter_endpoint },
  )

  api_settings = merge({ for k, v in var.api_settings : k => v if v != "" }, local.api_computed_settings)

  # The Next.js servers also build their Content-Security-Policy from these at runtime
  # (packages/web-session/src/csp.ts): the storage origin, the media origin and their own https URL.
  # Everything is read at runtime: the web/admin images take no build args and are promoted from staging
  # to production unchanged (docs/runbooks/deploy-and-smoke.md). APP_ENV=production lets robots.txt
  # allow indexing; WEB_BASE_URL is the public site (admin links to listings on it).
  next_computed_settings = merge(
    {
      APP_ENV                = var.environment
      WEB_BASE_URL           = "https://${var.hostnames.web}"
      API_URL                = "http://api.${aws_service_discovery_private_dns_namespace.this.name}:8000"
      S3_PUBLIC_ENDPOINT_URL = var.storage.s3_endpoint_url
      MEDIA_PUBLIC_BASE_URL  = var.storage.media_public_base_url
    },
    var.otel_exporter_endpoint == "" ? {} : { OTEL_EXPORTER_OTLP_ENDPOINT = var.otel_exporter_endpoint },
  )

  web_settings = merge({ for k, v in var.web_settings : k => v if v != "" }, local.next_computed_settings,
  { SITE_URL = "https://${var.hostnames.web}" })
  admin_settings = merge({ for k, v in var.admin_settings : k => v if v != "" }, local.next_computed_settings,
  { SITE_URL = "https://${var.hostnames.admin}" })

  ssm_parameters = merge(
    { for k, v in local.api_settings : "api/${k}" => { app = "api", key = k, value = v } },
    { for k, v in local.web_settings : "web/${k}" => { app = "web", key = k, value = v } },
    { for k, v in local.admin_settings : "admin/${k}" => { app = "admin", key = k, value = v } },
  )

  ssm_prefix = "/nivasgo/${var.environment}"
}

resource "aws_secretsmanager_secret" "this" {
  for_each                = toset(local.secret_consumers)
  name                    = "nivasgo/${var.environment}/${each.key}"
  description             = "JSON keys for the NivasGo ${var.environment} ${each.key} service: ${join(", ", sort([for k, s in local.secret_keys : k if contains(s.in, each.key)]))}. Value set out of band."
  recovery_window_in_days = var.secret_recovery_window_days

  lifecycle {
    precondition {
      condition     = length(setsubtract(var.enabled_optional_secrets, keys(local.secret_keys))) == 0
      error_message = "enabled_optional_secrets lists unknown keys: ${join(", ", setsubtract(var.enabled_optional_secrets, keys(local.secret_keys)))} (use env var names from local.secret_keys)."
    }
  }
}

resource "aws_ssm_parameter" "this" {
  for_each = local.ssm_parameters
  name     = "${local.ssm_prefix}/${each.key}"
  type     = "String"
  value    = each.value.value
  # Standard tier is free up to 4 KB; NOTIFICATION_PROVIDER_IDS-sized JSON may need Advanced (paid, small).
  tier = length(each.value.value) > 4096 ? "Advanced" : "Standard"
}

locals {
  ssm_env = {
    for app in ["api", "web", "admin"] : app => {
      for k, p in local.ssm_parameters : p.key => aws_ssm_parameter.this[k].arn if p.app == app
    }
  }

  # Everything each task kind receives through `secrets`.
  task_secrets = {
    api    = merge(local.ssm_env.api, local.task_secret_env.api)
    worker = merge(local.ssm_env.api, local.task_secret_env.worker)
    # The migrate task also runs `python -m scripts.db_login_roles` (command override), which sets the login
    # users' passwords from the api and worker DATABASE_URL keys (docs/runbooks/database-roles.md).
    migrate = merge(local.ssm_env.api, local.task_secret_env.migrate, {
      API_DATABASE_URL    = "${aws_secretsmanager_secret.this["api"].arn}:DATABASE_URL::"
      WORKER_DATABASE_URL = "${aws_secretsmanager_secret.this["worker"].arn}:DATABASE_URL::"
    })
    web   = merge(local.ssm_env.web, local.task_secret_env.web)
    admin = merge(local.ssm_env.admin, local.task_secret_env.admin)
  }
}
