# Everything one environment (qa or prod) owns, composed from the other modules. envs/qa and envs/prod call
# this with their sizes; the shared pieces (Route 53 zone, ECR repositories, GitHub OIDC provider, budgets)
# live in envs/shared and are looked up here by name.

data "aws_route53_zone" "this" {
  name         = var.zone_name
  private_zone = false
}

data "aws_iam_openid_connect_provider" "github" {
  url = "https://token.actions.githubusercontent.com"
}

locals {
  site_hostnames = concat(
    [var.site_domain, "admin.${var.site_domain}"],
    var.www_redirect ? ["www.${var.site_domain}"] : [],
  )
  media_hostname = "media.${var.site_domain}"
  region         = data.aws_region.current.region

  # Non-secret [required] values of deploy/.env.example that Terraform knows: real values, not placeholders.
  app_settings = merge({
    APP_ENV                = var.app_env
    SITE_DOMAIN            = var.site_domain
    TOTP_REQUIRED          = tostring(var.totp_required)
    S3_REGION              = local.region
    S3_PUBLIC_ENDPOINT_URL = "https://s3.${local.region}.amazonaws.com"
    S3_MEDIA_BUCKET        = module.storage.bucket_names["media"]
    S3_DOCS_BUCKET         = module.storage.bucket_names["docs"]
    S3_BACKUPS_BUCKET      = module.storage.bucket_names["backups"]
    MEDIA_CDN_URL          = module.cdn.media_base_url
    S3_LOCK_DAYS           = tostring(var.s3_lock_days)
    EMAIL_ADAPTER          = "ses"
    EMAIL_FROM             = "NivasGo <no-reply@${var.site_domain}>"
    SES_REGION             = var.ses_region
    SES_CONFIGURATION_SET  = module.ses.configuration_set_name
    SES_SNS_TOPIC_ARNS     = module.ses.events_topic_arn
  }, var.extra_ssm_settings)

  placeholders = { for k, v in merge(var.ssm_parameters, var.extra_ssm_parameters) : k => v if !contains(keys(local.app_settings), k) }
}

data "aws_region" "current" {}

module "storage" {
  source        = "../storage"
  bucket_prefix = "nivasgo-${var.env}"
  upload_cors_origins = [
    "https://${var.site_domain}",
    "https://admin.${var.site_domain}",
  ]
}

module "cdn" {
  source                            = "../cdn"
  zone_id                           = data.aws_route53_zone.this.zone_id
  media_hostname                    = local.media_hostname
  media_bucket_id                   = module.storage.media_bucket_id
  media_bucket_arn                  = module.storage.bucket_arns["media"]
  media_bucket_regional_domain_name = module.storage.media_bucket_regional_domain_name
}

module "ses" {
  source     = "../ses"
  domain     = var.site_domain
  zone_id    = data.aws_route53_zone.this.zone_id
  ses_region = var.ses_region
}

module "server" {
  source                    = "../server"
  env                       = var.env
  site_domain               = var.site_domain
  site_hostnames            = local.site_hostnames
  zone_id                   = data.aws_route53_zone.this.zone_id
  instance_type             = var.instance_type
  cpu_credits               = var.cpu_credits
  root_volume_gb            = var.root_volume_gb
  vpc_cidr                  = var.vpc_cidr
  log_retention_days        = var.log_retention_days
  daily_snapshots           = var.daily_snapshots
  termination_protection    = var.termination_protection
  bucket_arns               = module.storage.bucket_arns
  ses_identity_arn          = module.ses.identity_arn
  ses_configuration_set_arn = module.ses.configuration_set_arn
  ses_sandbox_recipients    = var.ses_sandbox_recipients
  ssm_parameters            = local.placeholders
  ssm_settings              = local.app_settings
  bootstrap_script_path     = var.bootstrap_script_path
}

module "monitoring" {
  source         = "../monitoring"
  env            = var.env
  instance_id    = module.server.instance_id
  log_group_name = module.server.log_group_name
  alarm_email    = var.alarm_email
}

module "deploy_role" {
  source                = "../deploy-role"
  env                   = var.env
  oidc_provider_arn     = data.aws_iam_openid_connect_provider.github.arn
  github_repository     = var.github_repository
  github_environment    = var.env
  allowed_workflows     = var.deploy_workflows
  allow_ecr_push        = var.allow_ecr_push
  allow_release_tagging = var.allow_release_tagging
}
