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
