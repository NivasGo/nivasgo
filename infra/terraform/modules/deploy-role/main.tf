# The GitHub Actions deploy role of one environment (GitHub OIDC; no AWS keys in GitHub).
#
#   Trust  only tokens from repo NivasGo/nivasgo with audience sts.amazonaws.com whose sub claim names this
#          environment AND one of allowed_workflows at its ref (QA: deploy-qa/rollback on refs/heads/main; PROD:
#          deploy-prod/rollback on refs/tags/v*). The sub carries job_workflow_ref because the repository's OIDC
#          subject template includes it (repo, context, job_workflow_ref); IAM cannot read job_workflow_ref as its
#          own condition key. Environment settings in GitHub (reviewer, allowed refs) are a second layer, not the only one.
#   May    push images to the nivasgo/* ECR repositories (QA only; PROD deploys tags that already exist: it
#          may describe/pull them and add a release tag with PutImage, but never upload layers), run AWS-RunShellScript through SSM on instances tagged
#          nivasgo:env=<env> only, look up instance ids, and read the results of its commands. Nothing else.

data "aws_region" "current" {}
data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}

locals {
  region    = data.aws_region.current.region
  account   = data.aws_caller_identity.current.account_id
  partition = data.aws_partition.current.partition
  repos_arn = "arn:${local.partition}:ecr:${local.region}:${local.account}:repository/nivasgo/*"

  # repo:<owner@id/repo@id>:environment:<env>:job_workflow_ref:<owner/repo>/.github/workflows/<file>@<ref>
  subjects = [
    for w in var.allowed_workflows :
    "repo:${var.github_subject_repository}:environment:${var.github_environment}:job_workflow_ref:${var.github_repository}/.github/workflows/${w}"
  ]

  pull_actions = [
    "ecr:BatchCheckLayerAvailability",
    "ecr:BatchGetImage",
    "ecr:GetDownloadUrlForLayer",
    "ecr:DescribeImages",
  ]
  push_actions = [
    "ecr:InitiateLayerUpload",
    "ecr:UploadLayerPart",
    "ecr:CompleteLayerUpload",
    "ecr:PutImage",
  ]
}

data "aws_iam_policy_document" "trust" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [var.oidc_provider_arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    # StringLike only for the trailing refs/tags/v* (validated in variables.tf); every other part is literal.
    condition {
      test     = "StringLike"
      variable = "token.actions.githubusercontent.com:sub"
      values   = local.subjects
    }
  }
}

resource "aws_iam_role" "deploy" {
  name                 = "nivasgo-${var.env}-github-deploy"
  description          = "GitHub Actions deploy to NivasGo ${var.env} (${var.github_repository})"
  assume_role_policy   = data.aws_iam_policy_document.trust.json
  max_session_duration = 3600
}

data "aws_iam_policy_document" "deploy" {
  statement {
    sid       = "EcrLogin"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"] # no resource-level permission exists for this action
  }

  statement {
    sid       = var.allow_ecr_push ? "EcrPushAndPull" : "EcrDescribeAndPull"
    actions   = var.allow_ecr_push ? concat(local.pull_actions, local.push_actions) : local.pull_actions
    resources = [local.repos_arn]
  }

  dynamic "statement" {
    for_each = var.allow_release_tagging && !var.allow_ecr_push ? [1] : []
    content {
      sid       = "EcrReleaseTagOnly"
      actions   = ["ecr:PutImage"] # re-tags an existing manifest; without layer-upload actions it cannot add content
      resources = [local.repos_arn]
    }
  }

  # send-command needs permission on both the instance and the document.
  statement {
    sid       = "RunCommandOnOwnInstances"
    actions   = ["ssm:SendCommand"]
    resources = ["arn:${local.partition}:ec2:${local.region}:${local.account}:instance/*"]
    condition {
      test     = "StringEquals"
      variable = "ssm:resourceTag/nivasgo:env"
      values   = [var.env]
    }
  }

  statement {
    sid       = "RunShellScriptDocumentOnly"
    actions   = ["ssm:SendCommand"]
    resources = ["arn:${local.partition}:ssm:${local.region}::document/AWS-RunShellScript"]
  }

  # Find this environment's instance id by its tag (send-command with --instance-ids: a tag condition cannot be
  # checked against --targets, which AWS resolves after authorising).
  statement {
    sid       = "FindInstances"
    actions   = ["ec2:DescribeInstances"]
    resources = ["*"] # no resource-level permission exists for this action
  }

  statement {
    sid       = "ReadCommandResults"
    actions   = ["ssm:GetCommandInvocation", "ssm:ListCommandInvocations", "ssm:ListCommands"]
    resources = ["*"] # these actions have no resource-level permissions
  }
}

resource "aws_iam_role_policy" "deploy" {
  name   = "nivasgo-${var.env}-deploy"
  role   = aws_iam_role.deploy.id
  policy = data.aws_iam_policy_document.deploy.json
}
