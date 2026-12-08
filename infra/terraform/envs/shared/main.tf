# NivasGo shared, account-wide pieces (ADR 0033). Apply once, before envs/qa and envs/prod, which look these
# up by name:
#
#   Route 53   the public hosted zone (point the registrar's name servers at the name_servers output)
#   ECR        nivasgo/api, nivasgo/web, nivasgo/admin, nivasgo/deploy (CONTRACT): immutable SHA tags, scan on
#              push, last 20 images kept plus the 20 newest release tags (v*)
#   GitHub     the OIDC identity provider for token.actions.githubusercontent.com (the deploy roles are per
#              environment, in modules/deploy-role)
#   Budgets    monthly cost budgets at USD 40 and 60, e-mailed to budget_email
#
# Claude never applies this. Init with the state bucket supplied at init (README):
#   terraform init -backend-config="bucket=<state bucket>" -backend-config="key=nivasgo/shared/terraform.tfstate" \
#     -backend-config="region=<region>"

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
      Environment = "shared"
      ManagedBy   = "terraform"
    }
  }
}

# --- DNS -------------------------------------------------------------------------------------------------------

resource "aws_route53_zone" "this" {
  name    = var.zone_name
  comment = "NivasGo public zone (Terraform envs/shared)"

  lifecycle {
    prevent_destroy = true
  }
}

# --- ECR -------------------------------------------------------------------------------------------------------

resource "aws_ecr_repository" "this" {
  for_each             = toset(var.ecr_repositories)
  name                 = each.value
  image_tag_mutability = "IMMUTABLE" # a SHA tag always means the same image; rollback redeploys an old tag

  image_scanning_configuration {
    scan_on_push = true # basic scanning, free
  }

  encryption_configuration {
    encryption_type = "AES256"
  }
}

# Release tags (v*) are protected first: an image PROD runs or may roll back to is never expired because QA
# pushed 20 newer commits. The deploy-prod workflow adds the v* tag to the images it deploys.
resource "aws_ecr_lifecycle_policy" "this" {
  for_each   = aws_ecr_repository.this
  repository = each.value.name
  policy = jsonencode({
    rules = [
      {
        rulePriority = 1
        description  = "Keep the ${var.ecr_keep_images} newest release (v*) images"
        selection = {
          tagStatus     = "tagged"
          tagPrefixList = ["v"]
          countType     = "imageCountMoreThan"
          countNumber   = var.ecr_keep_images
        }
        action = { type = "expire" }
      },
      {
        rulePriority = 2
        description  = "Keep the last ${var.ecr_keep_images} images"
        selection = {
          tagStatus   = "any"
          countType   = "imageCountMoreThan"
          countNumber = var.ecr_keep_images
        }
        action = { type = "expire" }
      },
    ]
  })
}

# --- GitHub Actions OIDC ---------------------------------------------------------------------------------------

# AWS trusts GitHub's OIDC certificate chain itself; no thumbprint is needed.
resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

# --- Budgets ---------------------------------------------------------------------------------------------------

resource "aws_budgets_budget" "monthly" {
  for_each     = toset([for b in var.budget_limits_usd : tostring(b)])
  name         = "nivasgo-monthly-usd-${each.value}"
  budget_type  = "COST"
  limit_amount = each.value
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.budget_email]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = [var.budget_email]
  }
}
