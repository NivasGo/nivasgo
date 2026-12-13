variable "region" {
  description = "Region for every data-holding resource (ADR 0033: ap-south-2, Hyderabad)."
  type        = string
  default     = "ap-south-2"
}

variable "ses_region" {
  description = "SES region; null = region. ap-south-1 is the fallback if SES in ap-south-2 is not enough."
  type        = string
  default     = null
}

variable "zone_name" {
  description = "Route 53 zone created by envs/shared."
  type        = string
  default     = "nivasgo.com"
}

variable "instance_type" {
  description = "Graviton type; scaling up is a change here plus a stop/start."
  type        = string
  default     = "t4g.medium"
}

variable "root_volume_gb" {
  type    = number
  default = 40
}

variable "cpu_credits" {
  description = "standard (throttle when credits run out) or unlimited (bill surplus credits)."
  type        = string
  default     = "unlimited"
}

variable "alarm_email" {
  description = "Receives the CloudWatch alarms. Set in prod.tfvars (git-ignored); never committed."
  type        = string
}

variable "ssm_parameters" {
  description = "Override the runtime variable list (modules/environment default). null = the default list."
  type        = map(string)
  default     = null
}

variable "log_retention_days" {
  description = "CloudWatch Logs retention for /nivasgo/prod/app. CERT-In (April 2022 directions) requires 180 days in India."
  type        = number
  default     = 180

  validation {
    condition     = var.log_retention_days >= 180
    error_message = "PROD keeps logs at least 180 days (CERT-In, ADR 0033)."
  }
}

variable "ssm_settings" {
  description = "Extra non-secret settings for PROD (String parameters with real values), e.g. { SUPPORT_PHONE = \"...\" }."
  type        = map(string)
  default     = {}
}

variable "redirect_zone_name" {
  description = "Redirect-only domain (zone created in envs/shared); apex and www point at the PROD box."
  type        = string
  default     = "nivasgo.in"
}
