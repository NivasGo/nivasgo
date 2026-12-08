# NivasGo QA (ADR 0033). Everything this environment owns comes from modules/environment; the Route 53
# zone, ECR repositories, GitHub OIDC provider and budgets come from envs/shared (apply that first).
#
# Claude never applies this. Init with the state bucket supplied at init (README):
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

  deploy_subjects = ["ref:refs/heads/main", "environment:qa"]
  allow_ecr_push  = true

  ssm_parameters = var.ssm_parameters
  # QA runs APP_ENV=staging, where simulated payments are allowed (ADR 0033).
  extra_ssm_parameters  = { PAYMENTS_SIMULATED_SECRET = "SecureString" }
  bootstrap_script_path = "${path.root}/../../../../deploy/bootstrap.sh"
}
