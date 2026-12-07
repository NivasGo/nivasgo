# NivasGo production. Same composition as envs/staging; only variables differ (variables.tf defaults
# and the env's *.tfvars). Init with a partial S3 backend config, see infra/terraform/README.md.

terraform {
  required_version = ">= 1.13.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "6.75.0"
    }
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "5.29.0"
    }
  }

  # bucket, key and region come from -backend-config at init. State locking uses an S3 lock file.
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
      Environment = var.environment
      ManagedBy   = "terraform"
    }
  }
}

# Token from the CLOUDFLARE_API_TOKEN environment variable (never in tfvars).
provider "cloudflare" {}

data "cloudflare_ip_ranges" "this" {}

locals {
  name = "nivasgo-${var.environment}"
}

module "network" {
  source = "../../modules/network"

  name                   = local.name
  vpc_cidr               = var.vpc_cidr
  nat_gateway_count      = var.nat_gateway_count
  alb_ingress_ipv4_cidrs = data.cloudflare_ip_ranges.this.ipv4_cidrs
}

module "database" {
  source = "../../modules/database"

  name                    = local.name
  subnet_ids              = module.network.private_subnet_ids
  security_group_id       = module.network.security_group_ids.db
  instance_class          = var.db_instance_class
  multi_az                = var.db_multi_az
  allocated_storage       = var.db_allocated_storage
  max_allocated_storage   = var.db_max_allocated_storage
  backup_retention_period = var.db_backup_retention_days
}

module "storage" {
  source = "../../modules/storage"

  zone_id                 = var.cloudflare_zone_id
  bucket_suffix           = var.bucket_suffix
  media_hostname          = var.hostnames.media
  media_certificate_arn   = var.media_certificate_arn
  upload_cors_origins     = ["https://${var.hostnames.web}", "https://${var.hostnames.admin}"]
  noncurrent_version_days = var.noncurrent_version_days
}

module "app" {
  source = "../../modules/app"

  name               = local.name
  environment        = var.environment
  region             = var.region
  vpc_id             = module.network.vpc_id
  public_subnet_ids  = module.network.public_subnet_ids
  task_subnet_ids    = module.network.task_subnet_ids
  task_public_ip     = module.network.task_public_ip
  security_group_ids = module.network.security_group_ids
  certificate_arn    = var.certificate_arn
  hostnames = {
    web   = var.hostnames.web
    admin = var.hostnames.admin
    api   = var.hostnames.api
  }

  image_tag        = var.image_tag
  cpu_architecture = var.cpu_architecture
  services         = var.services
  api_autoscaling  = var.api_autoscaling

  storage = {
    private_bucket        = module.storage.private_bucket
    media_bucket          = module.storage.media_bucket
    private_bucket_arn    = module.storage.private_bucket_arn
    media_bucket_arn      = module.storage.media_bucket_arn
    s3_endpoint_url       = module.storage.s3_endpoint_url
    s3_region             = module.storage.s3_region
    media_public_base_url = module.storage.media_public_base_url
    lock_days             = tostring(var.s3_lock_days)
  }
  api_settings             = var.api_settings
  web_settings             = var.web_settings
  admin_settings           = var.admin_settings
  otel_exporter_endpoint   = var.otel_exporter_endpoint
  enabled_optional_secrets = var.enabled_optional_secrets

  db_instance_id          = module.database.instance_id
  db_master_secret_arn    = module.database.master_user_secret_arn
  db_kms_key_arn          = module.database.kms_key_arn
  db_max_connections      = coalesce(var.db_max_connections, lookup(local.rds_max_connections, var.db_instance_class, 80))
  alarm_email             = var.alarm_email
  alb_deletion_protection = var.alb_deletion_protection

  # Client IP for rate limits: the API believes X-Forwarded-For only from the VPC and Cloudflare.
  trusted_proxy_cidrs = concat([var.vpc_cidr], data.cloudflare_ip_ranges.this.ipv4_cidrs, data.cloudflare_ip_ranges.this.ipv6_cidrs)
}

module "edge" {
  source = "../../modules/edge"

  zone_id         = var.cloudflare_zone_id
  origin_hostname = module.app.alb_dns_name
  hostnames = {
    web   = var.hostnames.web
    admin = var.hostnames.admin
    api   = var.hostnames.api
  }
  manage_zone             = var.manage_cloudflare_zone
  admin_hostnames         = var.waf_admin_hostnames
  admin_allowed_countries = var.admin_allowed_countries
  rate_limits             = var.rate_limits
  enable_managed_waf      = var.enable_managed_waf
  origin_shared_secret    = var.origin_shared_secret
}

# RDS PostgreSQL default max_connections = LEAST(DBInstanceClassMemory / 9531392, 5000). DBInstanceClassMemory is
# below the nominal memory (RDS reserves some), so these are rounded down. Confirm with SHOW max_connections.
locals {
  rds_max_connections = {
    "db.t4g.micro"  = 80
    "db.t4g.small"  = 180
    "db.t4g.medium" = 400
  }
}
