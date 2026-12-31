# Alarms for one environment's box, sent to an SNS topic with one e-mail subscriber (confirm the e-mail AWS
# sends after the first apply). Disk and memory come from the CloudWatch agent (config in modules/server,
# namespace CWAgent, aggregated to InstanceId); CPU credits and status checks are free EC2 metrics.

data "aws_region" "current" {}
data "aws_partition" "current" {}

locals {
  name = "nivasgo-${var.env}"
}

resource "aws_sns_topic" "alerts" {
  name = "${local.name}-alerts"
}

resource "aws_sns_topic_subscription" "email" {
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

locals {
  alarms = {
    disk = {
      description = "Root disk more than ${var.disk_used_percent}% full."
      namespace   = "CWAgent"
      metric      = "disk_used_percent"
      statistic   = "Maximum"
      operator    = "GreaterThanThreshold"
      threshold   = var.disk_used_percent
      periods     = 2
      period      = 300
    }
    memory = {
      description = "Memory more than ${var.memory_used_percent}% used."
      namespace   = "CWAgent"
      metric      = "mem_used_percent"
      statistic   = "Average"
      operator    = "GreaterThanThreshold"
      threshold   = var.memory_used_percent
      periods     = 3
      period      = 300
    }
    cpu-credits = {
      description = "CPU credit balance below ${var.cpu_credit_balance_min}: the box will be throttled (standard) or billed for surplus credits (unlimited)."
      namespace   = "AWS/EC2"
      metric      = "CPUCreditBalance"
      statistic   = "Minimum"
      operator    = "LessThanThreshold"
      threshold   = var.cpu_credit_balance_min
      periods     = 2
      period      = 300
    }
    status-check = {
      description = "EC2 status check failed (instance or system)."
      namespace   = "AWS/EC2"
      metric      = "StatusCheckFailed"
      statistic   = "Maximum"
      operator    = "GreaterThanThreshold"
      threshold   = 0
      periods     = 2
      period      = 300
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "this" {
  for_each = local.alarms

  alarm_name          = "${local.name}-${each.key}"
  alarm_description   = each.value.description
  namespace           = each.value.namespace
  metric_name         = each.value.metric
  statistic           = each.value.statistic
  comparison_operator = each.value.operator
  threshold           = each.value.threshold
  evaluation_periods  = each.value.periods
  period              = each.value.period
  treat_missing_data  = "missing"
  dimensions          = { InstanceId = var.instance_id }
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
}

# Moves the instance to healthy hardware when the AWS system status check fails, and says so.
resource "aws_cloudwatch_metric_alarm" "recover" {
  alarm_name          = "${local.name}-system-check-recover"
  alarm_description   = "EC2 system status check failed: recover the instance."
  namespace           = "AWS/EC2"
  metric_name         = "StatusCheckFailed_System"
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 2
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  dimensions          = { InstanceId = var.instance_id }
  alarm_actions = [
    "arn:${data.aws_partition.current.partition}:automate:${data.aws_region.current.region}:ec2:recover",
    aws_sns_topic.alerts.arn,
  ]
}

# WAL-G archive failures (postgres keeps every WAL file it can't upload, until the disk is full: QA, Dec 2026).
# Postgres logs "archive command failed" for each failed attempt; one in 15 minutes alarms.
resource "aws_cloudwatch_log_metric_filter" "wal_archive_failed" {
  name           = "${local.name}-wal-archive-failed"
  log_group_name = var.log_group_name
  pattern        = "\"archive command failed\""
  metric_transformation {
    name          = "WalArchiveFailed"
    namespace     = "NivasGo/${var.env}"
    value         = "1"
    default_value = "0"
  }
}

resource "aws_cloudwatch_metric_alarm" "wal_archive_failed" {
  alarm_name          = "${local.name}-wal-archive"
  alarm_description   = "Postgres could not archive WAL to S3 (WAL-G); WAL files pile up on the root disk until it is full."
  namespace           = "NivasGo/${var.env}"
  metric_name         = "WalArchiveFailed"
  statistic           = "Sum"
  period              = 900
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
}

# An owner transfer the gateway kept refusing was stopped (app/payments.py, migration 091): the owner is not paid until
# support fixes the cause and resumes it. The worker logs `ops_event {"event": "gateway_transfer_stopped", ...}`.
resource "aws_cloudwatch_log_metric_filter" "gateway_transfer_stopped" {
  name           = "${local.name}-gateway-transfer-stopped"
  log_group_name = var.log_group_name
  pattern        = "\"gateway_transfer_stopped\""
  metric_transformation {
    name          = "GatewayTransferStopped"
    namespace     = "NivasGo/${var.env}"
    value         = "1"
    default_value = "0"
  }
}

resource "aws_cloudwatch_metric_alarm" "gateway_transfer_stopped" {
  alarm_name          = "${local.name}-gateway-transfer-stopped"
  alarm_description   = "An owner transfer was stopped after repeated gateway refusals; fix the cause, then Admin > Finance > retry stopped transfers."
  namespace           = "NivasGo/${var.env}"
  metric_name         = "GatewayTransferStopped"
  statistic           = "Sum"
  period              = 900
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
}
