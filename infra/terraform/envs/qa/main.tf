# NivasGo QA (ADR 0033). Everything this environment owns comes from modules/environment; the Route 53
# zone, ECR repositories, GitHub OIDC provider and budgets come from envs/shared (apply that first).
#
# Applied only by .github/workflows/infra.yml (Srini OK'd QA, 14 Dec 2026). By hand, init with the state bucket (README):
#   terraform init -backend-config="bucket=<state bucket>" -backend-config="key=nivasgo/qa/terraform.tfstate" #     -backend-config="region=<region>"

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
      Environment = "qa"
      ManagedBy   = "terraform"
    }
  }
}

module "env" {
  source = "../../modules/environment"

  env          = "qa"
  zone_name    = var.zone_name
  site_domain  = "qa.${var.zone_name}"
  www_redirect = false
  ses_region   = coalesce(var.ses_region, var.region)

  instance_type          = var.instance_type
  cpu_credits            = var.cpu_credits
  root_volume_gb         = var.root_volume_gb
  vpc_cidr               = "10.40.0.0/16"
  log_retention_days     = var.log_retention_days
  daily_snapshots        = false
  termination_protection = true
  alarm_email            = var.alarm_email

  deploy_workflows = ["deploy-qa.yml@refs/heads/main", "rollback.yml@refs/heads/main"]
  allow_ecr_push   = true

  ssm_parameters = var.ssm_parameters
  # QA runs the staging rules (ADR 0033, 0028): TOTP off, Razorpay in TEST mode, messages in log + allowlist mode.
  app_env       = "staging"
  totp_required = false
  # SES sandbox checks permission on each recipient identity too; without this every real send is AccessDenied.
  ses_sandbox_recipients = true
  s3_lock_days           = 7
  extra_ssm_parameters   = { PAYMENTS_SIMULATED_SECRET = "SecureString", NOTIFY_ALLOWLIST_PHONES = "String", NOTIFY_ALLOWLIST_EMAILS = "SecureString" }
  extra_ssm_settings     = var.ssm_settings
  bootstrap_script_path  = "${path.root}/../../../../deploy/bootstrap.sh"
}

# The fcm-key task (infra.yml) wrote /nivasgo/qa/FCM_CREDENTIALS_JSON before Terraform knew the name, so adopt it
# instead of creating it. The app parameters' values are write-only and ignored, so the import keeps the real key.
import {
  to = module.env.module.server.aws_ssm_parameter.app["FCM_CREDENTIALS_JSON"]
  id = "/nivasgo/qa/FCM_CREDENTIALS_JSON"
}
