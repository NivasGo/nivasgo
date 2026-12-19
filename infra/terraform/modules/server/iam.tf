# The instance role: what the box (host and containers) may call in AWS. Everything is scoped to this
# environment; nothing here can read another environment's parameters, buckets or logs.
#
#   SSM       GetParameter(s)/ByPath on /nivasgo/<env>/* only; an explicit Deny blocks every other parameter,
#             because AmazonSSMManagedInstanceCore allows ssm:GetParameter(s) on "*" and the aws/ssm key policy
#             lets any account principal decrypt through SSM.
#   KMS       kms:Decrypt only through SSM (kms:ViaService) and only for this environment's parameter ARNs.
#   S3        own three buckets. docs: read/write/delete objects + set the GOVERNANCE lock on writes + read object
#             tags (the GuardDuty malware verdict, GuardDutyMalwareScanStatus). media: read/write/delete objects.
#             backups: read/write/delete objects (WAL-G and the dump pruning).
#             Never: delete an object VERSION, bypass or shorten a lock, change bucket settings, write or delete a
#             docs object tag (so the app can never mark a file clean itself).
#   SES       send only as this environment's identity.
#   ECR       pull only from the nivasgo/* repositories.
#   Logs      write only to /nivasgo/<env>/app. Metrics only in the CWAgent namespace.
#   SSM core  AmazonSSMManagedInstanceCore (Session Manager, send-command).

data "aws_iam_policy_document" "ec2_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "box" {
  name                 = local.name
  description          = "NivasGo ${var.env} app server (EC2 instance role)"
  assume_role_policy   = data.aws_iam_policy_document.ec2_assume.json
  max_session_duration = 3600
}

resource "aws_iam_instance_profile" "box" {
  name = local.name
  role = aws_iam_role.box.name
}

resource "aws_iam_role_policy_attachment" "ssm_core" {
  role       = aws_iam_role.box.name
  policy_arn = "arn:${local.partition}:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

locals {
  parameter_arn_prefix = "arn:${local.partition}:ssm:${local.region}:${local.account}:parameter"
  own_parameter_arns = [
    "${local.parameter_arn_prefix}${local.ssm_path}",
    "${local.parameter_arn_prefix}${local.ssm_path}/*",
  ]
  cloudwatch_agent_parameter_arn = "${local.parameter_arn_prefix}/${aws_ssm_parameter.cloudwatch_agent.name}"

  docs_arn    = var.bucket_arns["docs"]
  media_arn   = var.bucket_arns["media"]
  backups_arn = var.bucket_arns["backups"]
  bucket_arns = [local.docs_arn, local.media_arn, local.backups_arn]
}

data "aws_iam_policy_document" "box" {
  # --- SSM Parameter Store ----------------------------------------------------------------------------------
  statement {
    sid       = "ReadOwnParameters"
    actions   = ["ssm:GetParameter", "ssm:GetParameters", "ssm:GetParametersByPath"]
    resources = local.own_parameter_arns
  }

  statement {
    sid       = "ReadCloudWatchAgentConfig"
    actions   = ["ssm:GetParameter"]
    resources = [local.cloudwatch_agent_parameter_arn]
  }

  statement {
    sid    = "NeverOtherParameters"
    effect = "Deny"
    actions = [
      "ssm:GetParameter",
      "ssm:GetParameters",
      "ssm:GetParametersByPath",
      "ssm:GetParameterHistory",
    ]
    not_resources = concat(local.own_parameter_arns, [local.cloudwatch_agent_parameter_arn])
  }

  statement {
    sid       = "DecryptOwnParametersViaSsm"
    actions   = ["kms:Decrypt"]
    resources = ["*"] # the AWS-managed aws/ssm key; its ARN is unknown until SSM first uses it
    condition {
      test     = "StringEquals"
      variable = "kms:ViaService"
      values   = ["ssm.${local.region}.amazonaws.com"]
    }
    condition {
      test     = "StringLike"
      variable = "kms:EncryptionContext:PARAMETER_ARN"
      values   = ["${local.parameter_arn_prefix}${local.ssm_path}/*"]
    }
  }

  # --- S3: own buckets only -----------------------------------------------------------------------------------
  statement {
    sid       = "ListOwnBuckets"
    actions   = ["s3:ListBucket", "s3:GetBucketLocation"] # ListBucket: a missing key answers 404, not 403
    resources = local.bucket_arns
  }

  statement {
    sid = "DocsObjects"
    actions = [
      "s3:GetObject",
      "s3:PutObject",
      "s3:DeleteObject",
      "s3:AbortMultipartUpload",
      "s3:PutObjectRetention", # sets the lock on files/ when writing (GOVERNANCE: it cannot shorten it)
      "s3:GetObjectRetention",
      "s3:GetObjectTagging", # the malware verdict GuardDuty writes (app/scanning.py)
    ]
    resources = ["${local.docs_arn}/*"]
  }

  statement {
    sid    = "NeverWriteDocsTags"
    effect = "Deny"
    actions = [
      "s3:PutObjectTagging",
      "s3:PutObjectVersionTagging",
      "s3:DeleteObjectTagging",
      "s3:DeleteObjectVersionTagging",
    ]
    resources = ["${local.docs_arn}/*"]
  }

  statement {
    sid       = "MediaObjects"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:AbortMultipartUpload"]
    resources = ["${local.media_arn}/*"]
  }

  statement {
    sid       = "BackupObjects"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:AbortMultipartUpload"]
    resources = ["${local.backups_arn}/*"]
  }

  statement {
    sid    = "NeverVersionsLocksOrSettings"
    effect = "Deny"
    actions = [
      "s3:DeleteObjectVersion",
      "s3:BypassGovernanceRetention",
      "s3:PutObjectLegalHold",
      "s3:PutBucket*",
      "s3:DeleteBucket*",
      "s3:PutLifecycleConfiguration",
      "s3:PutEncryptionConfiguration",
      "s3:PutReplicationConfiguration",
    ]
    resources = concat(local.bucket_arns, [for a in local.bucket_arns : "${a}/*"])
  }

  # --- SES: send as this environment's identity only ----------------------------------------------------------
  statement {
    sid       = "SendAsOwnIdentity"
    actions   = ["ses:SendEmail", "ses:SendRawEmail"]
    resources = [var.ses_identity_arn, var.ses_configuration_set_arn]
  }

  # In the SES sandbox the recipient (a verified address identity) is authorised too. Still only from an address
  # at this environment's domain, so the box cannot send as anyone else.
  dynamic "statement" {
    for_each = var.ses_sandbox_recipients ? [1] : []
    content {
      sid       = "SandboxRecipients"
      actions   = ["ses:SendEmail", "ses:SendRawEmail"]
      resources = [replace(var.ses_identity_arn, "/identity\\/.*$/", "identity/*")]
      condition {
        test     = "StringLike"
        variable = "ses:FromAddress"
        values   = ["*@${element(split("/", var.ses_identity_arn), 1)}"]
      }
    }
  }

  # --- ECR: pull the nivasgo/* images -------------------------------------------------------------------------
  statement {
    sid       = "EcrLogin"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"] # no resource-level permission exists for this action
  }

  statement {
    sid = "EcrPull"
    actions = [
      "ecr:BatchCheckLayerAvailability",
      "ecr:BatchGetImage",
      "ecr:GetDownloadUrlForLayer",
      "ecr:DescribeImages",
    ]
    resources = ["arn:${local.partition}:ecr:${local.region}:${local.account}:repository/nivasgo/*"]
  }

  # --- CloudWatch: own log group, agent metrics -----------------------------------------------------------------
  statement {
    sid       = "WriteOwnLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents", "logs:DescribeLogStreams"]
    resources = ["${aws_cloudwatch_log_group.app.arn}:*"]
  }

  statement {
    sid       = "AgentMetrics"
    actions   = ["cloudwatch:PutMetricData"]
    resources = ["*"] # PutMetricData has no resource-level permission; the namespace condition narrows it
    condition {
      test     = "StringEquals"
      variable = "cloudwatch:namespace"
      values   = ["CWAgent"]
    }
  }

  statement {
    sid       = "AgentDescribe"
    actions   = ["ec2:DescribeTags", "ec2:DescribeVolumes"] # the agent's append_dimensions lookups
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "box" {
  name   = "${local.name}-app"
  role   = aws_iam_role.box.id
  policy = data.aws_iam_policy_document.box.json
}
