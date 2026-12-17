# NivasGo shared, account-wide pieces (ADR 0033). Apply once, before envs/qa and envs/prod, which look these
# up by name:
#
#   Route 53   the public hosted zone (point the registrar's name servers at the name_servers output)
#   ECR        nivasgo/api, nivasgo/web, nivasgo/admin, nivasgo/deploy (CONTRACT): immutable SHA tags, scan on
#              push, last 20 images kept plus the 20 newest release tags (v*)
#   GitHub     the OIDC identity provider for token.actions.githubusercontent.com (the deploy roles are per
#              environment, in modules/deploy-role). An AWS account holds one provider per URL, so in an account
#              shared with other products set create_github_oidc_provider = false: the existing one is looked up.
#   Budgets    monthly cost budget at USD 10 (16 Dec 2026), e-mailed to budget_email, counting only costs tagged
#              Project=nivasgo (the cost allocation tag must be activated in Billing; docs/deploy/README.md)
#
# Applied only by .github/workflows/infra.yml (Srini OK'd QA, 14 Dec 2026). By hand, init with the state bucket (README):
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

# nivasgo.in only redirects to nivasgo.com (the PROD box answers with a 301; its records live in envs/prod).
resource "aws_route53_zone" "redirect" {
  name    = var.redirect_zone_name
  comment = "NivasGo redirect-only zone, nivasgo.in to nivasgo.com (Terraform envs/shared)"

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

# AWS trusts GitHub's OIDC certificate chain itself; no thumbprint is needed. One provider per URL per account: if
# another product in this account already created it, set create_github_oidc_provider = false and it is looked up
# (it must list the audience sts.amazonaws.com; docs/deploy/README.md section 1 says how to check).
locals {
  github_oidc_url = "https://token.actions.githubusercontent.com"
}

resource "aws_iam_openid_connect_provider" "github" {
  count          = var.create_github_oidc_provider ? 1 : 0
  url            = local.github_oidc_url
  client_id_list = ["sts.amazonaws.com"]
}

data "aws_iam_openid_connect_provider" "github" {
  count = var.create_github_oidc_provider ? 0 : 1
  url   = local.github_oidc_url
}

moved {
  from = aws_iam_openid_connect_provider.github
  to   = aws_iam_openid_connect_provider.github[0]
}

locals {
  github_oidc_provider_arn = (var.create_github_oidc_provider
    ? aws_iam_openid_connect_provider.github[0].arn
  : data.aws_iam_openid_connect_provider.github[0].arn)
}

# --- Budgets ---------------------------------------------------------------------------------------------------

resource "aws_budgets_budget" "monthly" {
  for_each     = toset([for b in var.budget_limits_usd : tostring(b)])
  name         = "nivasgo-monthly-usd-${each.value}"
  budget_type  = "COST"
  limit_amount = each.value
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  # Only NivasGo's costs: the account is shared with other products. Every resource carries Project=nivasgo
  # (provider default_tags); AWS counts a tag only after it is activated as a cost allocation tag, and costs that
  # carry no tag (e.g. tax, support) are not counted.
  cost_filter {
    name   = "TagKeyValue"
    values = ["user:Project$nivasgo"]
  }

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
