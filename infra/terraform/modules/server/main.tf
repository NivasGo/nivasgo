# One environment's app server (ADR 0033): a small VPC with one public subnet (no NAT), one Graviton EC2
# instance running the Compose stack, an Elastic IP, a security group with 80/443 in only (no SSH: shell access
# is SSM Session Manager), the app log group, daily EBS snapshots (optional, PROD), the site DNS records and the
# SSM parameter placeholders. The instance role is in iam.tf.
#
# First boot runs deploy/bootstrap.sh (added by the app-side PR; see README "Contract with deploy/"). Later
# releases arrive through `nivasgo-deploy <sha>` (SSM send-command), never through user_data.

data "aws_region" "current" {}
data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}

locals {
  name      = "nivasgo-${var.env}"
  region    = data.aws_region.current.region
  account   = data.aws_caller_identity.current.account_id
  partition = data.aws_partition.current.partition
  ssm_path  = "/nivasgo/${var.env}"

  ecr_registry = "${local.account}.dkr.ecr.${local.region}.amazonaws.com"

  tags = {
    Name           = local.name
    "nivasgo:env"  = var.env
    "nivasgo:role" = "app"
  }
}

# --- Network: one public subnet; no NAT (free) --------------------------------------------------------------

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
  vpc_id            = aws_vpc.this.id
  cidr_block        = cidrsubnet(var.vpc_cidr, 4, 0)
  availability_zone = coalesce(var.availability_zone, data.aws_availability_zones.available.names[0])
  # A launch-time public IP lets first-boot bootstrap reach the internet before the Elastic IP is attached;
  # attaching the Elastic IP releases it.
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

# The default security group of the VPC is emptied so nothing can use it by accident.
resource "aws_default_security_group" "this" {
  vpc_id = aws_vpc.this.id
}

resource "aws_security_group" "box" {
  name        = local.name
  description = "NivasGo ${var.env}: HTTP and HTTPS in only; no SSH (SSM Session Manager)"
  vpc_id      = aws_vpc.this.id
  tags        = { Name = local.name }
}

# 80 stays open for the ACME HTTP-01 challenge and the redirect to HTTPS (Caddy).
resource "aws_vpc_security_group_ingress_rule" "web" {
  for_each          = toset(["80", "443"])
  security_group_id = aws_security_group.box.id
  description       = "TCP ${each.value} from anywhere (Caddy)"
  ip_protocol       = "tcp"
  from_port         = tonumber(each.value)
  to_port           = tonumber(each.value)
  cidr_ipv4         = "0.0.0.0/0"
}

# Outbound: OS updates, ECR pulls, SSM, CloudWatch, S3, SES and provider APIs (SMS, payments, maps).
resource "aws_vpc_security_group_egress_rule" "all" {
  security_group_id = aws_security_group.box.id
  description       = "Outbound"
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}

# --- Logs: one group per environment; containers write with the awslogs driver ---------------------------------

resource "aws_cloudwatch_log_group" "app" {
  name              = "${local.ssm_path}/app"
  retention_in_days = var.log_retention_days
}

# --- The box ----------------------------------------------------------------------------------------------------

data "aws_ssm_parameter" "ubuntu" {
  name = "/aws/service/canonical/ubuntu/server/24.04/stable/current/arm64/hvm/ebs-gp3/ami-id"
}

locals {
  bootstrap_present = fileexists(var.bootstrap_script_path)

  user_data = templatefile("${path.module}/user_data.sh.tftpl", {
    env                     = var.env
    region                  = local.region
    site_domain             = var.site_domain
    ssm_path                = local.ssm_path
    ecr_registry            = local.ecr_registry
    log_group               = aws_cloudwatch_log_group.app.name
    cloudwatch_agent_config = aws_ssm_parameter.cloudwatch_agent.name
    bootstrap_b64           = local.bootstrap_present ? base64encode(file(var.bootstrap_script_path)) : ""
  })
}

resource "aws_instance" "box" {
  ami                     = data.aws_ssm_parameter.ubuntu.insecure_value
  instance_type           = var.instance_type
  subnet_id               = aws_subnet.public.id
  vpc_security_group_ids  = [aws_security_group.box.id]
  iam_instance_profile    = aws_iam_instance_profile.box.name
  disable_api_termination = var.termination_protection
  monitoring              = false # basic 5-minute metrics are free
  # No key_name: there is no SSH key. Shell access is SSM Session Manager.

  credit_specification {
    cpu_credits = var.cpu_credits
  }

  metadata_options {
    http_endpoint = "enabled"
    http_tokens   = "required" # IMDSv2 only
    # 2, not 1: the api, worker and backup containers (Docker bridge network, one hop) use the instance role
    # for S3, SES and WAL-G (CONTRACT). Every container on the box can therefore act as the role; the role is
    # scoped to this environment only (iam.tf).
    http_put_response_hop_limit = 2
    instance_metadata_tags      = "disabled"
  }

  root_block_device {
    volume_type           = "gp3"
    volume_size           = var.root_volume_gb
    encrypted             = true
    delete_on_termination = true # the daily snapshots (PROD) outlive it
    tags                  = merge(local.tags, { Snapshot = "${local.name}-daily" })
  }

  # Compressed: bootstrap.sh plus the wrapper must stay under the 16 KB user_data limit. cloud-init unzips it.
  user_data_base64            = base64gzip(local.user_data)
  user_data_replace_on_change = false

  tags = local.tags

  lifecycle {
    # A newer Ubuntu image or a changed bootstrap must not replace a running box: it patches itself
    # (unattended-upgrades) and releases bring their own scripts (nivasgo/deploy image).
    ignore_changes = [ami, user_data_base64]

    precondition {
      condition     = local.bootstrap_present
      error_message = "deploy/bootstrap.sh is missing (${var.bootstrap_script_path}). It comes with the app-side deploy PR; merge that first."
    }
  }
}

resource "aws_eip" "box" {
  domain   = "vpc"
  instance = aws_instance.box.id
  tags     = local.tags
}

# --- DNS: the site hostnames point at the Elastic IP; Caddy gets the certificates -------------------------------

resource "aws_route53_record" "site" {
  for_each = toset(var.site_hostnames)
  zone_id  = var.zone_id
  name     = each.value
  type     = "A"
  ttl      = 300
  records  = [aws_eip.box.public_ip]
}

# --- Daily EBS snapshots (Data Lifecycle Manager; free, snapshots billed per GB) ---------------------------------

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
  count              = var.daily_snapshots ? 1 : 0
  name               = "${local.name}-dlm"
  assume_role_policy = data.aws_iam_policy_document.dlm_assume.json
}

resource "aws_iam_role_policy_attachment" "dlm" {
  count      = var.daily_snapshots ? 1 : 0
  role       = aws_iam_role.dlm[0].name
  policy_arn = "arn:${local.partition}:iam::aws:policy/service-role/AWSDataLifecycleManagerServiceRole"
}

resource "aws_dlm_lifecycle_policy" "daily" {
  count              = var.daily_snapshots ? 1 : 0
  description        = "${local.name} daily snapshot"
  execution_role_arn = aws_iam_role.dlm[0].arn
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
