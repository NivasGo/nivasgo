# CloudWatch alarms on free, built-in metrics (no Container Insights, no paid add-ons) -> SNS -> e-mail.
# Not encrypted with SSE: CloudWatch cannot publish to a topic using the AWS-managed SNS key, and alarm
# messages carry metric names only (no personal data).

resource "aws_sns_topic" "alarms" {
  name = "${var.name}-alarms"
}

resource "aws_sns_topic_subscription" "email" {
  count     = var.alarm_email == "" ? 0 : 1
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

locals {
  alarm_actions = [aws_sns_topic.alarms.arn]
}

resource "aws_cloudwatch_metric_alarm" "alb_5xx_rate" {
  alarm_name          = "${var.name}-alb-5xx-rate"
  alarm_description   = "More than ${var.alarm_thresholds.alb_5xx_percent}% of requests answered with 5xx (ALB + targets) for 10 minutes"
  comparison_operator = "GreaterThanThreshold"
  threshold           = var.alarm_thresholds.alb_5xx_percent
  evaluation_periods  = 2
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions

  metric_query {
    id          = "rate"
    expression  = "IF(requests > 0, 100 * (FILL(target5xx, 0) + FILL(elb5xx, 0)) / requests, 0)"
    label       = "5xx percent"
    return_data = true
  }

  metric_query {
    id = "requests"
    metric {
      namespace   = "AWS/ApplicationELB"
      metric_name = "RequestCount"
      dimensions  = { LoadBalancer = aws_lb.this.arn_suffix }
      period      = 300
      stat        = "Sum"
    }
  }

  metric_query {
    id = "target5xx"
    metric {
      namespace   = "AWS/ApplicationELB"
      metric_name = "HTTPCode_Target_5XX_Count"
      dimensions  = { LoadBalancer = aws_lb.this.arn_suffix }
      period      = 300
      stat        = "Sum"
    }
  }

  metric_query {
    id = "elb5xx"
    metric {
      namespace   = "AWS/ApplicationELB"
      metric_name = "HTTPCode_ELB_5XX_Count"
      dimensions  = { LoadBalancer = aws_lb.this.arn_suffix }
      period      = 300
      stat        = "Sum"
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "api_p95_latency" {
  alarm_name          = "${var.name}-api-p95-latency"
  alarm_description   = "API p95 response time above ${var.alarm_thresholds.api_p95_seconds * 1000} ms for 15 minutes"
  namespace           = "AWS/ApplicationELB"
  metric_name         = "TargetResponseTime"
  extended_statistic  = "p95"
  period              = 300
  evaluation_periods  = 3
  comparison_operator = "GreaterThanThreshold"
  threshold           = var.alarm_thresholds.api_p95_seconds
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
  dimensions = {
    LoadBalancer = aws_lb.this.arn_suffix
    TargetGroup  = aws_lb_target_group.this["api"].arn_suffix
  }
}

resource "aws_cloudwatch_metric_alarm" "db_cpu" {
  alarm_name          = "${var.name}-db-cpu"
  alarm_description   = "RDS CPU above ${var.alarm_thresholds.db_cpu_percent}% for 15 minutes"
  namespace           = "AWS/RDS"
  metric_name         = "CPUUtilization"
  statistic           = "Average"
  period              = 300
  evaluation_periods  = 3
  comparison_operator = "GreaterThanThreshold"
  threshold           = var.alarm_thresholds.db_cpu_percent
  treat_missing_data  = "missing"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
  dimensions          = { DBInstanceIdentifier = var.db_instance_id }
}

resource "aws_cloudwatch_metric_alarm" "db_free_storage" {
  alarm_name          = "${var.name}-db-free-storage"
  alarm_description   = "RDS free storage below ${var.alarm_thresholds.db_free_storage_gb} GiB"
  namespace           = "AWS/RDS"
  metric_name         = "FreeStorageSpace"
  statistic           = "Minimum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "LessThanThreshold"
  threshold           = var.alarm_thresholds.db_free_storage_gb * 1024 * 1024 * 1024
  treat_missing_data  = "missing"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
  dimensions          = { DBInstanceIdentifier = var.db_instance_id }
}

# db.t4g.micro has 1 GiB of memory and burstable CPU: these three say when to move to a bigger class
# (docs/runbooks/backup-and-restore.md, "Resize the database"). All three fire after 15 minutes.
resource "aws_cloudwatch_metric_alarm" "db_freeable_memory" {
  alarm_name          = "${var.name}-db-freeable-memory"
  alarm_description   = "RDS freeable memory below ${var.alarm_thresholds.db_freeable_memory_mb} MB for 15 minutes: resize the instance class (runbook: backup-and-restore.md, Resize the database)."
  namespace           = "AWS/RDS"
  metric_name         = "FreeableMemory"
  statistic           = "Minimum"
  period              = 300
  evaluation_periods  = 3
  comparison_operator = "LessThanThreshold"
  threshold           = var.alarm_thresholds.db_freeable_memory_mb * 1024 * 1024
  treat_missing_data  = "missing"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
  dimensions          = { DBInstanceIdentifier = var.db_instance_id }
}

resource "aws_cloudwatch_metric_alarm" "db_cpu_credits" {
  alarm_name          = "${var.name}-db-cpu-credits"
  alarm_description   = "RDS CPU credit balance below ${var.alarm_thresholds.db_cpu_credit_balance} for 15 minutes: the burstable instance is about to be throttled. Resize (runbook: backup-and-restore.md, Resize the database)."
  namespace           = "AWS/RDS"
  metric_name         = "CPUCreditBalance"
  statistic           = "Minimum"
  period              = 300
  evaluation_periods  = 3
  comparison_operator = "LessThanThreshold"
  threshold           = var.alarm_thresholds.db_cpu_credit_balance
  treat_missing_data  = "missing"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
  dimensions          = { DBInstanceIdentifier = var.db_instance_id }
}

resource "aws_cloudwatch_metric_alarm" "db_connections_count" {
  alarm_name          = "${var.name}-db-connections"
  alarm_description   = "RDS connections above ${var.alarm_thresholds.db_connections_percent}% of max_connections (${var.db_max_connections}) for 15 minutes. Lower DB_POOL_MAX or API max tasks, or resize."
  namespace           = "AWS/RDS"
  metric_name         = "DatabaseConnections"
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 3
  comparison_operator = "GreaterThanThreshold"
  threshold           = floor(var.db_max_connections * var.alarm_thresholds.db_connections_percent / 100)
  treat_missing_data  = "missing"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
  dimensions          = { DBInstanceIdentifier = var.db_instance_id }
}

# --- Security events (apps/api/app/security/events.py) -------------------------------------------------
# The API and worker write one "security_event {json}" log line per failed login, wrong code, wrong TOTP,
# 403, access denial and quarantined upload (no personal data). Metric filters count them by name (free:
# custom metrics from log filters cost only beyond the free tier, a few metrics here); alarms fire on spikes.

locals {
  security_events = {
    api = ["login_failed", "code_invalid", "link_invalid", "totp_invalid", "forbidden", "operator_access_denied",
    "authority_access_denied", "new_device_login"]
    worker = ["malware_found"]
  }
  security_event_filters = merge([
    for group, names in local.security_events : { for n in names : "${group}-${n}" => { group = group, name = n } }
  ]...)
}

resource "aws_cloudwatch_log_metric_filter" "security_events" {
  for_each       = local.security_event_filters
  name           = "${var.name}-security-${each.key}"
  log_group_name = aws_cloudwatch_log_group.this[each.value.group].name
  pattern        = "\"security_event\" \"${each.value.name}\""

  metric_transformation {
    namespace     = "NivasGo/${var.environment}/Security"
    name          = each.value.name
    value         = "1"
    default_value = "0"
  }
}

resource "aws_cloudwatch_metric_alarm" "auth_failures_spike" {
  alarm_name          = "${var.name}-security-auth-failures"
  alarm_description   = "More than ${var.security_alarm_thresholds.auth_failures_per_5_min} failed logins, wrong codes and wrong TOTP codes in 5 minutes (credential stuffing or OTP guessing). Runbook: docs/runbooks/incident-and-breach.md"
  comparison_operator = "GreaterThanThreshold"
  threshold           = var.security_alarm_thresholds.auth_failures_per_5_min
  evaluation_periods  = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions

  metric_query {
    id          = "total"
    expression  = "FILL(login, 0) + FILL(code, 0) + FILL(totp, 0)"
    label       = "Authentication failures"
    return_data = true
  }

  dynamic "metric_query" {
    for_each = { login = "login_failed", code = "code_invalid", totp = "totp_invalid" }
    content {
      id = metric_query.key
      metric {
        namespace   = "NivasGo/${var.environment}/Security"
        metric_name = metric_query.value
        period      = 300
        stat        = "Sum"
      }
    }
  }

  depends_on = [aws_cloudwatch_log_metric_filter.security_events]
}

resource "aws_cloudwatch_metric_alarm" "access_denied_spike" {
  alarm_name          = "${var.name}-security-access-denied"
  alarm_description   = "More than ${var.security_alarm_thresholds.denials_per_5_min} 403s and cross-operator denials in 5 minutes (someone probing other operators' data or admin routes)."
  comparison_operator = "GreaterThanThreshold"
  threshold           = var.security_alarm_thresholds.denials_per_5_min
  evaluation_periods  = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions

  metric_query {
    id          = "total"
    expression  = "FILL(forbidden, 0) + FILL(operator, 0)"
    label       = "Access denials"
    return_data = true
  }

  dynamic "metric_query" {
    for_each = { forbidden = "forbidden", operator = "operator_access_denied" }
    content {
      id = metric_query.key
      metric {
        namespace   = "NivasGo/${var.environment}/Security"
        metric_name = metric_query.value
        period      = 300
        stat        = "Sum"
      }
    }
  }

  depends_on = [aws_cloudwatch_log_metric_filter.security_events]
}

resource "aws_cloudwatch_metric_alarm" "authority_denials" {
  alarm_name          = "${var.name}-security-authority-denials"
  alarm_description   = "${var.security_alarm_thresholds.authority_denials_per_15_min} or more authority access denials in 15 minutes: an officer account reaching outside its requests or jurisdiction."
  namespace           = "NivasGo/${var.environment}/Security"
  metric_name         = "authority_access_denied"
  statistic           = "Sum"
  period              = 900
  evaluation_periods  = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = var.security_alarm_thresholds.authority_denials_per_15_min
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
  depends_on          = [aws_cloudwatch_log_metric_filter.security_events]
}

resource "aws_cloudwatch_metric_alarm" "malware_found" {
  alarm_name          = "${var.name}-security-malware-found"
  alarm_description   = "The malware scan quarantined an upload (admins are also emailed). Check the audit log: upload.quarantined."
  namespace           = "NivasGo/${var.environment}/Security"
  metric_name         = "malware_found"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  depends_on          = [aws_cloudwatch_log_metric_filter.security_events]
}

# --- Database connections (apps/api/app/ops.py) ----------------------------------------------------------------
# The API logs `ops_event {"event": "db_pool_high", ...}` when its pool is at DB_ALERT_PERCENT (80%) of DB_POOL_MAX
# or requests wait for a connection; the worker logs "db_connections_high" when the whole database is at 80% of
# max_connections (every process counts there). At most one line a minute per process. Runbook:
# docs/runbooks/go-live-config.md, "Database connections".

locals {
  ops_events = { "api-db_pool_high" = "api", "worker-db_connections_high" = "worker" }
}

resource "aws_cloudwatch_log_metric_filter" "ops_events" {
  for_each       = local.ops_events
  name           = "${var.name}-ops-${each.key}"
  log_group_name = aws_cloudwatch_log_group.this[each.value].name
  pattern        = "\"ops_event\" \"${split("-", each.key)[1]}\""

  metric_transformation {
    namespace     = "NivasGo/${var.environment}/Ops"
    name          = split("-", each.key)[1]
    value         = "1"
    default_value = "0"
  }
}

resource "aws_cloudwatch_metric_alarm" "db_connections" {
  for_each            = { for k, v in local.ops_events : split("-", k)[1] => v }
  alarm_name          = "${var.name}-ops-${each.key}"
  alarm_description   = each.key == "db_pool_high" ? "An API task's database pool is 80% used or requests are waiting for a connection (503 service_busy). Raise DB_POOL_MAX within the budget or add API tasks." : "The database is at 80% of max_connections. Lower DB_POOL_MAX or API max tasks, or move to a bigger instance class."
  namespace           = "NivasGo/${var.environment}/Ops"
  metric_name         = each.key
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
  depends_on          = [aws_cloudwatch_log_metric_filter.ops_events]
}
