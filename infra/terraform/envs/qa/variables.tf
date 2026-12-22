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
  default     = "t4g.small"
}

variable "root_volume_gb" {
  type    = number
  default = 20
}

variable "cpu_credits" {
  description = "standard (throttle when credits run out) or unlimited (bill surplus credits)."
  type        = string
  default     = "standard"
}

variable "alarm_email" {
  description = "Receives the CloudWatch alarms. Set in qa.tfvars (git-ignored); never committed."
  type        = string
}

variable "ssm_parameters" {
  description = "Override the runtime variable list (modules/environment default). null = the default list."
  type        = map(string)
  default     = null
}

variable "log_retention_days" {
  description = "CloudWatch Logs retention for /nivasgo/qa/app."
  type        = number
  default     = 14
}

variable "ssm_settings" {
  description = "QA's non-secret settings (String parameters with real values). Override in qa.tfvars."
  type        = map(string)
  default = {
    SMS_ADAPTER           = "log"
    WHATSAPP_ADAPTER      = "log"
    PUSH_ADAPTER          = "fcm"
    NOTIFY_ALLOWLIST_MODE = "on"
    PAYMENTS_PROVIDER     = "razorpay" # TEST keys only (razorpay-keys task; docs/runbooks/razorpay-test-mode.md)
    MAPS_PROVIDER         = "google"
    # Android App Links (ADR 0024): Play app signing key, then the upload key (sideloaded QA APKs). Public values.
    ANDROID_CERT_SHA256 = "FA:9B:5C:BC:1C:DB:DC:2C:17:5D:37:2C:B3:C5:79:A4:A4:0D:A5:01:A9:E1:92:BF:B7:3A:EF:F4:2C:11:75:1C,A1:A2:43:DD:7B:FD:68:71:87:9A:20:FC:75:D4:D5:6A:7A:8C:CB:6A:40:7A:BC:1E:5B:11:2A:53:98:7B:84:18"
  }
}
