# NivasGo PROD (ADR 0033). Everything this environment owns comes from modules/environment; the Route 53
# zone, ECR repositories, GitHub OIDC provider and budgets come from envs/shared (apply that first).
#
# Claude never applies this. Init with the state bucket supplied at init (README):
#   terraform init -backend-config="bucket=<state bucket>" -backend-config="key=nivasgo/prod/terraform.tfstate" #     -backend-config="region=<region>"

terraform {
  required_version = ">= 1.11.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "6.75.0"
    }
  }

  backend "s3" {
    use_lockfile = true
    encrypt      = true
  }
}

provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Project     = "nivasgo"
      Environment = "prod"
      ManagedBy   = "terraform"
    }
  }
}

module "env" {
  source = "../../modules/environment"

  env          = "prod"
  zone_name    = var.zone_name
  site_domain  = var.zone_name
  www_redirect = true
  ses_region   = coalesce(var.ses_region, var.region)

  instance_type          = var.instance_type
  cpu_credits            = var.cpu_credits
  root_volume_gb         = var.root_volume_gb
  vpc_cidr               = "10.41.0.0/16"
  log_retention_days     = var.log_retention_days
  daily_snapshots        = true
  termination_protection = true
  alarm_email            = var.alarm_email

  deploy_workflows      = ["deploy-prod.yml@refs/tags/v*", "rollback.yml@refs/tags/v*"]
  allow_ecr_push        = false
  allow_release_tagging = true

  ssm_parameters = var.ssm_parameters
  app_env        = "production"
  totp_required  = true
  s3_lock_days   = 29
  # Provider choices and DLT registration: only Srini can give them (deploy.sh stops while a [required] one is unset).
  extra_ssm_parameters = {
    SMS_ADAPTER       = "String"
    WHATSAPP_ADAPTER  = "String"
    PUSH_ADAPTER      = "String"
    PAYMENTS_PROVIDER = "String"
    MAPS_PROVIDER     = "String"
    DLT_ENTITY_ID     = "String"
    SMS_SENDER_HEADER = "String"
    CASHFREE_ENV      = "String"
  }
  extra_ssm_settings    = var.ssm_settings
  bootstrap_script_path = "${path.root}/../../../../deploy/bootstrap.sh"
}

# --- nivasgo.in -> nivasgo.com: the zone is created in envs/shared (apply that first). Caddy on the box answers
# with the 301 and gets its own certificates (deploy/caddy/prod-in-redirect.caddy). PROD only.

data "aws_route53_zone" "redirect" {
  name         = var.redirect_zone_name
  private_zone = false
}

resource "aws_route53_record" "redirect" {
  for_each = toset(["", "www."])
  zone_id  = data.aws_route53_zone.redirect.zone_id
  name     = "${each.value}${var.redirect_zone_name}"
  type     = "A"
  ttl      = 300
  records  = [module.env.public_ip]
}
