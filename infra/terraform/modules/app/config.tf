# Runtime configuration (ADR 0025):
#   - every S variable of docs/runbooks/go-live-config.md is an aws_secretsmanager_secret. Terraform creates
#     the empty secret only; VALUES are put in out of band (`aws secretsmanager put-secret-value`), so they
#     never reach the repo, tfvars or Terraform state.
#   - non-secret settings are SSM String parameters.
# Both are injected by ECS as environment variables through `secrets` (valueFrom ARN).

locals {
  # id => env var name, whether every API-image task needs it (core), and which tasks get it.
  #   consumers: "app" = api, worker, jobs and migrate (the startup check needs the same settings
  #   everywhere); "api", "worker" (worker + jobs), "migrate" = only those; "next" = web and admin;
  #   "all" = every task (api image and web/admin); "none" = stored, not injected.
  secret_catalog = {
    "database-url-api"          = { env = "DATABASE_URL", core = true, consumers = "api", note = "postgresql://nivasgo_api_login:...@<rds>/nivasgo?sslmode=require" }
    "database-url-worker"       = { env = "DATABASE_URL", core = true, consumers = "worker", note = "postgresql://nivasgo_worker_login:...@<rds>/nivasgo?sslmode=require" }
    "migration-database-url"    = { env = "MIGRATION_DATABASE_URL", core = true, consumers = "migrate", note = "schema owner (nivasgo_owner); password from the RDS-managed master secret" }
    "database-url-reporting"    = { env = "REPORTING_DATABASE_URL", core = false, consumers = "none", note = "nivasgo_report_login, for reporting tools only; never injected into app tasks" }
    "app-secret"                = { env = "APP_SECRET", core = true, consumers = "app", note = "64+ random chars" }
    "jwt-keys"                  = { env = "JWT_KEYS", core = true, consumers = "app", note = "kid:secret[,kid:secret], secrets >= 32 chars" }
    "totp-encryption-key"       = { env = "TOTP_ENCRYPTION_KEY", core = true, consumers = "app", note = "32 random bytes, base64" }
    "s3-access-key-id"          = { env = "S3_ACCESS_KEY_ID", core = true, consumers = "app", note = "R2 API token (Object Read & Write, both buckets)" }
    "s3-secret-access-key"      = { env = "S3_SECRET_ACCESS_KEY", core = true, consumers = "app", note = "R2 API token secret" }
    "msg91-auth-key"            = { env = "MSG91_AUTH_KEY", core = false, consumers = "app", note = "SMS_ADAPTER=msg91" }
    "gupshup-user-id"           = { env = "GUPSHUP_USER_ID", core = false, consumers = "app", note = "SMS_ADAPTER=gupshup" }
    "gupshup-password"          = { env = "GUPSHUP_PASSWORD", core = false, consumers = "app", note = "SMS_ADAPTER=gupshup" }
    "wa-access-token"           = { env = "WA_ACCESS_TOKEN", core = false, consumers = "app", note = "WHATSAPP_ADAPTER=cloud_api" }
    "wa-app-secret"             = { env = "WA_APP_SECRET", core = false, consumers = "app", note = "WhatsApp webhook signatures" }
    "wa-verify-token"           = { env = "WA_VERIFY_TOKEN", core = false, consumers = "app", note = "WhatsApp webhook verification" }
    "smtp-username"             = { env = "SMTP_USERNAME", core = false, consumers = "app", note = "only with EMAIL_ADAPTER=smtp" }
    "smtp-password"             = { env = "SMTP_PASSWORD", core = false, consumers = "app", note = "only with EMAIL_ADAPTER=smtp" }
    "expo-access-token"         = { env = "EXPO_ACCESS_TOKEN", core = false, consumers = "app", note = "only with Expo enhanced push security" }
    "turnstile-secret-key"      = { env = "TURNSTILE_SECRET_KEY", core = true, consumers = "app", note = "Cloudflare Turnstile secret (contact, grievance, app waitlist forms); production refuses the test keys" }
    "maps-api-key"              = { env = "MAPS_API_KEY", core = false, consumers = "app", note = "server key of MAPS_PROVIDER" }
    "razorpay-key-secret"       = { env = "RAZORPAY_KEY_SECRET", core = false, consumers = "app", note = "PAYMENTS_PROVIDER=razorpay" }
    "razorpay-webhook-secret"   = { env = "RAZORPAY_WEBHOOK_SECRET", core = false, consumers = "app", note = "PAYMENTS_PROVIDER=razorpay" }
    "cashfree-secret-key"       = { env = "CASHFREE_SECRET_KEY", core = false, consumers = "app", note = "PAYMENTS_PROVIDER=cashfree" }
    "payments-simulated-secret" = { env = "PAYMENTS_SIMULATED_SECRET", core = false, consumers = "app", note = "staging with ALLOW_SIMULATED_PAYMENTS only; never production" }
    "origin-shared-secret"      = { env = "ORIGIN_SHARED_SECRET", core = true, consumers = "all", note = "48+ random chars; the same value as the Cloudflare Transform Rule (edge module, origin_shared_secret). The API checks it too (app/origin.py), and web/admin send it on their API calls" }
  }

  injected_secret_ids = toset([
    for id, s in local.secret_catalog : id
    if s.consumers != "none" && (s.core || contains(var.enabled_optional_secrets, id))
  ])

  # Env var => secret ARN, per task kind.
  app_secret_env = {
    for id in local.injected_secret_ids : local.secret_catalog[id].env => aws_secretsmanager_secret.this[id].arn
    if contains(["app", "all"], local.secret_catalog[id].consumers)
  }
  next_secret_env = {
    for id in local.injected_secret_ids : local.secret_catalog[id].env => aws_secretsmanager_secret.this[id].arn
    if contains(["next", "all"], local.secret_catalog[id].consumers)
  }

  # --- SSM settings ---------------------------------------------------------------------------------

  api_computed_settings = merge(
    {
      APP_ENV                = var.environment
      TRUSTED_PROXY_CIDRS    = join(",", var.trusted_proxy_cidrs)
      S3_ENDPOINT_URL        = var.storage.s3_endpoint_url
      S3_PUBLIC_ENDPOINT_URL = var.storage.s3_endpoint_url
      S3_REGION              = "auto"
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
  for_each                = local.secret_catalog
  name                    = "nivasgo/${var.environment}/${each.key}"
  description             = "${each.value.env} for NivasGo ${var.environment}: ${each.value.note}. Value set out of band."
  recovery_window_in_days = var.secret_recovery_window_days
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
    api     = merge(local.ssm_env.api, local.app_secret_env, { DATABASE_URL = aws_secretsmanager_secret.this["database-url-api"].arn })
    worker  = merge(local.ssm_env.api, local.app_secret_env, { DATABASE_URL = aws_secretsmanager_secret.this["database-url-worker"].arn })
    migrate = merge(local.ssm_env.api, local.app_secret_env, { MIGRATION_DATABASE_URL = aws_secretsmanager_secret.this["migration-database-url"].arn })
    web     = merge(local.ssm_env.web, local.next_secret_env)
    admin   = merge(local.ssm_env.admin, local.next_secret_env)
  }
}
