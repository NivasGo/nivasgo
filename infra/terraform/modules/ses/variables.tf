variable "domain" {
  description = "Sending domain (EMAIL_FROM uses an address at it)."
  type        = string
}

variable "zone_id" {
  description = "Route 53 hosted zone that holds the domain."
  type        = string
}

variable "ses_region" {
  description = "SES region (SES_REGION in the app)."
  type        = string
}

variable "dmarc_policy" {
  description = "DMARC policy: start with none, move to quarantine once reports look clean."
  type        = string
  default     = "none"

  validation {
    condition     = contains(["none", "quarantine", "reject"], var.dmarc_policy)
    error_message = "none, quarantine or reject."
  }
}

variable "dmarc_rua" {
  description = "Optional mailbox for DMARC aggregate reports (rua=mailto:...). Empty: no rua tag, the record stays v=DMARC1; p=<policy>."
  type        = string
  default     = ""

  validation {
    condition     = var.dmarc_rua == "" || can(regex("^[^@\\s;,]+@[^@\\s;,]+$", var.dmarc_rua))
    error_message = "An email address without mailto:, or empty."
  }
}
