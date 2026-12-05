# NivasGo staging on ONE EC2 box running the compose stack (ADR 0030; docs/runbooks/launch-plan.md).
# Used until 3-4 weeks before launch, when production is created from envs/production. Demo data only:
# Postgres, MinIO, ClamAV and the apps run as containers on the box; nothing personal is ever stored here.
#
# What it creates: a small VPC with one public subnet, the instance (Ubuntu 24.04, arm64 for t4g / amd64 for
# t3a), one Elastic IP, a security group with 443 from Cloudflare's IPv4 ranges only (no SSH: shell access is
# SSM Session Manager), daily EBS snapshots (Data Lifecycle Manager, 7 kept), a CloudWatch log group kept
# 180 days (CERT-In) fed by the CloudWatch agent, an auto-recover alarm, proxied Cloudflare DNS records, and an S3
# bucket for the daily pg_dump (14 days). The stack: infra/docker-compose.staging-box.yml, `pnpm staging:deploy`.
# OS security updates install automatically (unattended-upgrades); Docker logs rotate at 10 MB x 5.
#
# Claude never applies this. Init with a partial S3 backend config, like the other envs (README).

terraform {
  required_version = ">= 1.13.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "6.72.0"
    }
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "5.29.0"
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
      Environment = "staging"
      ManagedBy   = "terraform"
    }
  }
}

# Token from the CLOUDFLARE_API_TOKEN environment variable (never in tfvars).
provider "cloudflare" {}

data "cloudflare_ip_ranges" "this" {}
data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}

locals {
  name = "nivasgo-staging-box"
  # Graviton families have a "g" after the generation number (t4g, m7g); everything else here is amd64.
  arch = can(regex("^[a-z]+[0-9]+g[a-z]*\\.", var.instance_type)) ? "arm64" : "amd64"
}

# --- Network: one public subnet; no NAT ------------------------------------------------------------------

data "aws_availability_zones" "available" {
  state = "available"
}

resource "aws_vpc" "this" {
  cidr_block           = var.vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = { Name = local.name }
}

resource "aws_internet_gateway" "this" {
  vpc_id = aws_vpc.this.id
  tags   = { Name = local.name }
}

resource "aws_subnet" "public" {
  vpc_id                  = aws_vpc.this.id
  cidr_block              = cidrsubnet(var.vpc_cidr, 4, 0)
  availability_zone       = data.aws_availability_zones.available.names[0]
  map_public_ip_on_launch = true
  tags                    = { Name = "${local.name}-public" }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.this.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.this.id
  }
  tags = { Name = "${local.name}-public" }
}

resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}

# 443 from Cloudflare only, so nobody bypasses the WAF by calling the box directly. No port 22.
resource "aws_security_group" "box" {
  name        = local.name
  description = "NivasGo staging box: 443 from Cloudflare only; no SSH (SSM Session Manager)"
  vpc_id      = aws_vpc.this.id
}

resource "aws_vpc_security_group_ingress_rule" "https_from_cloudflare" {
  for_each          = toset(data.cloudflare_ip_ranges.this.ipv4_cidrs)
  security_group_id = aws_security_group.box.id
  description       = "HTTPS from Cloudflare"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_ipv4         = each.value
}

# Outbound: OS and image updates, Docker Hub/ECR pulls, SSM, CloudWatch Logs, provider APIs.
resource "aws_vpc_security_group_egress_rule" "all" {
  security_group_id = aws_security_group.box.id
  description       = "Outbound"
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}

# --- Logs: 180 days in ap-south-1 (CERT-In) --------------------------------------------------------------

resource "aws_cloudwatch_log_group" "box" {
  name              = "/nivasgo/staging-box"
  retention_in_days = var.log_retention_days
}

# --- Instance role: CloudWatch Logs for its own group + SSM Session Manager. Nothing else. -----------------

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
  name               = local.name
  assume_role_policy = data.aws_iam_policy_document.ec2_assume.json
}

resource "aws_iam_role_policy_attachment" "ssm" {
  role       = aws_iam_role.box.name
  policy_arn = "arn:${data.aws_partition.current.partition}:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

data "aws_iam_policy_document" "logs" {
  statement {
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents", "logs:DescribeLogStreams"]
    resources = ["${aws_cloudwatch_log_group.box.arn}:*"]
  }
}

resource "aws_iam_role_policy" "logs" {
  name   = "own-log-group"
  role   = aws_iam_role.box.id
  policy = data.aws_iam_policy_document.logs.json
}

resource "aws_iam_instance_profile" "box" {
  name = local.name
  role = aws_iam_role.box.name
}

# --- The box -----------------------------------------------------------------------------------------------

data "aws_ssm_parameter" "ubuntu" {
  name = "/aws/service/canonical/ubuntu/server/24.04/stable/current/${local.arch}/hvm/ebs-gp3/ami-id"
}

resource "aws_instance" "box" {
  ami                     = data.aws_ssm_parameter.ubuntu.value
  instance_type           = var.instance_type
  subnet_id               = aws_subnet.public.id
  vpc_security_group_ids  = [aws_security_group.box.id]
  iam_instance_profile    = aws_iam_instance_profile.box.name
  disable_api_termination = var.termination_protection
  monitoring              = false # basic 5-minute metrics are free

  metadata_options {
    http_tokens                 = "required" # IMDSv2 only
    http_put_response_hop_limit = 1          # containers on the Docker bridge cannot reach the instance role
  }

  root_block_device {
    volume_type           = "gp3"
    volume_size           = var.root_volume_gb
    encrypted             = true
    delete_on_termination = true # the daily snapshots outlive it
    tags                  = { Name = local.name, Snapshot = "${local.name}-daily" }
  }

  user_data = templatefile("${path.module}/user_data.sh.tftpl", {
    region    = var.region
    log_group = aws_cloudwatch_log_group.box.name
  })
  user_data_replace_on_change = false

  tags = { Name = local.name }

  lifecycle {
    ignore_changes = [ami, user_data] # a newer Ubuntu image must not replace the box; it patches itself
  }
}

resource "aws_eip" "box" {
  domain   = "vpc"
  instance = aws_instance.box.id
  tags     = { Name = local.name }
}

# Moves the instance to healthy hardware when the AWS system status check fails (free metric).
resource "aws_cloudwatch_metric_alarm" "recover" {
  alarm_name          = "${local.name}-system-check"
  alarm_description   = "EC2 system status check failed: recover the instance."
  namespace           = "AWS/EC2"
  metric_name         = "StatusCheckFailed_System"
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 2
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  alarm_actions       = ["arn:${data.aws_partition.current.partition}:automate:${var.region}:ec2:recover"]
  dimensions          = { InstanceId = aws_instance.box.id }
}

# --- Daily snapshots (Data Lifecycle Manager; free, snapshots billed per GB) -------------------------------

data "aws_iam_policy_document" "dlm_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["dlm.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "dlm" {
  name               = "${local.name}-dlm"
  assume_role_policy = data.aws_iam_policy_document.dlm_assume.json
}

resource "aws_iam_role_policy_attachment" "dlm" {
  role       = aws_iam_role.dlm.name
  policy_arn = "arn:${data.aws_partition.current.partition}:iam::aws:policy/service-role/AWSDataLifecycleManagerServiceRole"
}

resource "aws_dlm_lifecycle_policy" "daily" {
  description        = "${local.name} daily snapshot"
  execution_role_arn = aws_iam_role.dlm.arn
  state              = "ENABLED"

  policy_details {
    resource_types = ["VOLUME"]
    target_tags    = { Snapshot = "${local.name}-daily" }

    schedule {
      name      = "daily-0230-ist"
      copy_tags = true

      create_rule {
        interval      = 24
        interval_unit = "HOURS"
        times         = ["21:00"] # UTC = 02:30 IST
      }

      retain_rule {
        count = var.snapshot_retain_count
      }
    }
  }
}

# --- DNS: proxied records for the staging hostnames, pointing at the box ----------------------------------

resource "cloudflare_dns_record" "box" {
  for_each = toset(var.hostnames)
  zone_id  = var.cloudflare_zone_id
  name     = each.value
  type     = "A"
  content  = aws_eip.box.public_ip
  proxied  = true
  ttl      = 1
  comment  = "NivasGo staging box (envs/staging-box)"
}

# --- Daily pg_dump of the staging Postgres (infra/staging-box/backup-postgres.sh) ---------------------------
# Demo data only. The box may put and read backups but never delete them; the lifecycle keeps 14 days.

resource "aws_s3_bucket" "backups" {
  bucket = "${local.name}-backups-${data.aws_caller_identity.current.account_id}"
}

resource "aws_s3_bucket_public_access_block" "backups" {
  bucket                  = aws_s3_bucket.backups.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "backups" {
  bucket = aws_s3_bucket.backups.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "backups" {
  bucket = aws_s3_bucket.backups.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_versioning" "backups" {
  bucket = aws_s3_bucket.backups.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "backups" {
  bucket = aws_s3_bucket.backups.id
  rule {
    id     = "keep-${var.backup_retention_days}-days"
    status = "Enabled"
    filter {}
    expiration {
      days = var.backup_retention_days
    }
    noncurrent_version_expiration {
      noncurrent_days = 1
    }
    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
  depends_on = [aws_s3_bucket_versioning.backups]
}

data "aws_iam_policy_document" "backups_bucket" {
  statement {
    sid       = "TlsOnly"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.backups.arn, "${aws_s3_bucket.backups.arn}/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "backups" {
  bucket     = aws_s3_bucket.backups.id
  policy     = data.aws_iam_policy_document.backups_bucket.json
  depends_on = [aws_s3_bucket_public_access_block.backups]
}

data "aws_iam_policy_document" "box_backups" {
  statement {
    sid       = "PutAndReadBackups"
    actions   = ["s3:PutObject", "s3:GetObject", "s3:AbortMultipartUpload"]
    resources = ["${aws_s3_bucket.backups.arn}/postgres/*"]
  }
  statement {
    sid       = "ListForRestore"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.backups.arn]
  }
}

resource "aws_iam_role_policy" "box_backups" {
  name   = "postgres-backups"
  role   = aws_iam_role.box.id
  policy = data.aws_iam_policy_document.box_backups.json
}
