# Runtime settings in SSM Parameter Store, one parameter per variable: /nivasgo/<env>/<VAR_NAME> (CONTRACT).
# deploy/fetch-env.sh reads the whole path into /opt/nivasgo/.env (0600) on every deploy.
#
# Two kinds (the list: modules/environment, from deploy/.env.example):
#   app      PLACEHOLDERS ("CHANGE_ME") for secrets and values only a person can give; Srini sets them with the
#            AWS CLI. The value is write-only (value_wo): Terraform never reads it back, so real secrets never land
#            in the state, and a later apply never overwrites them. fetch-env.sh skips a parameter still holding
#            CHANGE_ME, so an unused provider's placeholder is harmless.
#   setting  non-secret values Terraform knows, written with their real values.

resource "aws_ssm_parameter" "app" {
  for_each = var.ssm_parameters

  name             = "${local.ssm_path}/${each.key}"
  type             = each.value
  tier             = "Standard" # free
  value_wo         = "CHANGE_ME"
  value_wo_version = 1
  description      = "NivasGo ${var.env} ${each.key} (value set by hand; never in code)"

  lifecycle {
    ignore_changes = [value, value_wo_version]
  }
}

# Non-secret settings Terraform knows (bucket names, regions, URLs, APP_ENV, ...): real values, managed here.
# Change them in Terraform, not by hand (an apply puts the Terraform value back).
resource "aws_ssm_parameter" "setting" {
  for_each = var.ssm_settings

  name        = "${local.ssm_path}/${each.key}"
  type        = "String"
  tier        = "Standard"
  value       = each.value
  description = "NivasGo ${var.env} ${each.key} (Terraform)"
}

# CloudWatch agent configuration for bootstrap.sh (amazon-cloudwatch-agent-ctl -c ssm:<name>). It lives outside
# /nivasgo/<env>/ so fetch-env.sh does not copy it into .env. The alarms in modules/monitoring depend on these
# metric names and on the InstanceId-only aggregation, so the config is owned here, next to them.
resource "aws_ssm_parameter" "cloudwatch_agent" {
  name = "AmazonCloudWatch-nivasgo-${var.env}"
  type = "String"
  tier = "Standard"
  value = jsonencode({
    agent = {
      metrics_collection_interval = 60
      run_as_user                 = "root"
    }
    metrics = {
      namespace              = "CWAgent"
      append_dimensions      = { InstanceId = "$${aws:InstanceId}" }
      aggregation_dimensions = [["InstanceId"]]
      metrics_collected = {
        mem  = { measurement = ["mem_used_percent"] }
        swap = { measurement = ["swap_used_percent"] }
        disk = {
          measurement = ["used_percent"]
          resources   = ["/"]
          drop_device = true
        }
      }
    }
  })
}
