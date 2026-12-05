data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}

data "aws_iam_policy_document" "ecs_tasks_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [data.aws_caller_identity.current.account_id]
    }
  }
}

# --- Execution role: pulls images, writes logs, reads this environment's four secrets ------------------

resource "aws_iam_role" "execution" {
  name               = "${var.name}-ecs-execution"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}

resource "aws_iam_role_policy_attachment" "execution_managed" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:${data.aws_partition.current.partition}:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

data "aws_iam_policy_document" "execution_config" {
  statement {
    sid       = "ThisEnvironmentsSecrets"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [for c in local.secret_consumers : aws_secretsmanager_secret.this[c].arn]
  }

  statement {
    sid       = "SettingsOfThisEnvironment"
    actions   = ["ssm:GetParameters"]
    resources = ["arn:${data.aws_partition.current.partition}:ssm:${var.region}:${data.aws_caller_identity.current.account_id}:parameter${local.ssm_prefix}/*"]
  }
}

resource "aws_iam_role_policy" "execution_config" {
  name   = "config"
  role   = aws_iam_role.execution.id
  policy = data.aws_iam_policy_document.execution_config.json
}

# --- db-setup execution role: the only role that may read the RDS-managed master secret ----------------
# Used once per new database (ecs.tf, module.db_setup). The services' execution role never sees it.

resource "aws_iam_role" "db_setup_execution" {
  name               = "${var.name}-ecs-db-setup-execution"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}

resource "aws_iam_role_policy_attachment" "db_setup_execution_managed" {
  role       = aws_iam_role.db_setup_execution.name
  policy_arn = "arn:${data.aws_partition.current.partition}:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

data "aws_iam_policy_document" "db_setup_execution" {
  statement {
    sid       = "MigrationUrlAndMasterSecret"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [aws_secretsmanager_secret.this["api"].arn, var.db_master_secret_arn]
  }

  statement {
    sid       = "MasterSecretIsEncryptedWithTheDataKey"
    actions   = ["kms:Decrypt"]
    resources = [var.db_kms_key_arn]
    condition {
      test     = "StringEquals"
      variable = "kms:ViaService"
      values   = ["secretsmanager.${var.region}.amazonaws.com"]
    }
  }

  statement {
    sid       = "SettingsOfThisEnvironment"
    actions   = ["ssm:GetParameters"]
    resources = ["arn:${data.aws_partition.current.partition}:ssm:${var.region}:${data.aws_caller_identity.current.account_id}:parameter${local.ssm_prefix}/*"]
  }
}

resource "aws_iam_role_policy" "db_setup_execution" {
  name   = "db-setup"
  role   = aws_iam_role.db_setup_execution.id
  policy = data.aws_iam_policy_document.db_setup_execution.json
}

# --- Task roles: what the running code may call in AWS -----------------------------------------------

# API, worker and scheduled jobs: the two S3 buckets (app/storage.py; presigned URLs are signed with this role)
# and e-mail through SES (EMAIL_ADAPTER=ses). Nothing else. The role can delete an object (a delete marker:
# retention and erasure) but never an object VERSION, never shorten or bypass an Object Lock, and never change
# bucket settings: that needs a separate break-glass role (docs/runbooks/backup-and-restore.md).
resource "aws_iam_role" "app_task" {
  name               = "${var.name}-app-task"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}

data "aws_iam_policy_document" "app_task" {
  statement {
    sid       = "ListForNotFound"
    actions   = ["s3:ListBucket"] # so a missing key answers 404, not 403
    resources = [var.storage.private_bucket_arn, var.storage.media_bucket_arn]
  }

  statement {
    sid = "PrivateObjects"
    actions = [
      "s3:GetObject",
      "s3:PutObject",
      "s3:DeleteObject",
      "s3:PutObjectRetention", # sets the lock on files/ when writing (never shortens it: GOVERNANCE)
    ]
    resources = ["${var.storage.private_bucket_arn}/*"]
  }

  statement {
    sid       = "MediaObjects"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = ["${var.storage.media_bucket_arn}/*"]
  }

  statement {
    sid    = "NeverVersionsOrLocks"
    effect = "Deny"
    actions = [
      "s3:DeleteObjectVersion",
      "s3:BypassGovernanceRetention",
      "s3:PutBucket*",
      "s3:DeleteBucket*",
      "s3:PutLifecycleConfiguration",
      "s3:PutBucketObjectLockConfiguration",
    ]
    resources = [
      var.storage.private_bucket_arn, "${var.storage.private_bucket_arn}/*",
      var.storage.media_bucket_arn, "${var.storage.media_bucket_arn}/*",
    ]
  }

  statement {
    sid       = "SendEmail"
    actions   = ["ses:SendEmail", "ses:SendRawEmail"]
    resources = ["*"] # narrow to the verified identity / configuration set ARNs once they exist
  }
}

resource "aws_iam_role_policy" "app_task" {
  name   = "storage-and-email"
  role   = aws_iam_role.app_task.id
  policy = data.aws_iam_policy_document.app_task.json
}

# Migrate, web and admin call no AWS API: a role with no permissions.
resource "aws_iam_role" "no_aws_access" {
  name               = "${var.name}-no-aws-access"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}

# --- EventBridge Scheduler: may run only the job task definitions ------------------------------------

data "aws_iam_policy_document" "scheduler_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["scheduler.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [data.aws_caller_identity.current.account_id]
    }
  }
}

resource "aws_iam_role" "scheduler" {
  name               = "${var.name}-scheduler"
  assume_role_policy = data.aws_iam_policy_document.scheduler_assume.json
}

data "aws_iam_policy_document" "scheduler" {
  statement {
    actions   = ["ecs:RunTask"]
    resources = [for j in module.job : "${j.task_definition_arn_without_revision}:*"]
    condition {
      test     = "ArnLike"
      variable = "ecs:cluster"
      values   = [aws_ecs_cluster.this.arn]
    }
  }

  statement {
    actions   = ["ecs:TagResource"]
    resources = ["*"]
    condition {
      test     = "StringEquals"
      variable = "ecs:CreateAction"
      values   = ["RunTask"]
    }
  }

  statement {
    actions   = ["iam:PassRole"]
    resources = [aws_iam_role.execution.arn, aws_iam_role.app_task.arn]
    condition {
      test     = "StringLike"
      variable = "iam:PassedToService"
      values   = ["ecs-tasks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role_policy" "scheduler" {
  name   = "run-jobs"
  role   = aws_iam_role.scheduler.id
  policy = data.aws_iam_policy_document.scheduler.json
}
