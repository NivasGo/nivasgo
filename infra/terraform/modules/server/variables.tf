variable "env" {
  description = "Environment name (CONTRACT): qa or prod."
  type        = string

  validation {
    condition     = contains(["qa", "prod"], var.env)
    error_message = "env is qa or prod."
  }
}

variable "site_domain" {
  description = "The site's domain (SITE_DOMAIN): nivasgo.com or qa.nivasgo.com."
  type        = string
}

variable "site_hostnames" {
  description = "Hostnames that point at the box (A records to the Elastic IP)."
  type        = list(string)
}

variable "zone_id" {
  description = "Route 53 hosted zone for the site hostnames."
  type        = string
}

variable "instance_type" {
  description = "Graviton (arm64) instance type: the images are built for linux/arm64."
  type        = string

  validation {
    condition     = can(regex("^[a-z]+[0-9]+g[a-z]*[.]", var.instance_type))
    error_message = "Use a Graviton type (t4g, m7g, ...): the AMI and the images are arm64."
  }
}

variable "cpu_credits" {
  description = "T-family credit mode: standard (throttles to baseline when credits run out, no extra cost) or unlimited (keeps full speed, bills surplus credits)."
  type        = string

  validation {
    condition     = contains(["standard", "unlimited"], var.cpu_credits)
    error_message = "standard or unlimited."
  }
}

variable "root_volume_gb" {
  description = "Encrypted gp3 root volume size."
  type        = number

  validation {
    condition     = var.root_volume_gb >= 20
    error_message = "At least 20 GB (Docker images, Postgres, logs)."
  }
}

variable "availability_zone" {
  description = "AZ for the subnet; null = the region's first available AZ."
  type        = string
  default     = null
}

variable "vpc_cidr" {
  description = "CIDR of the environment's VPC."
  type        = string
  default     = "10.40.0.0/16"
}

variable "termination_protection" {
  description = "Refuse API termination of the instance."
  type        = bool
  default     = true
}

variable "log_retention_days" {
  description = "Days CloudWatch keeps /nivasgo/<env>/app (QA 14, PROD 180: CERT-In)."
  type        = number

  validation {
    condition     = contains([1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288, 3653], var.log_retention_days)
    error_message = "Must be a retention value CloudWatch Logs accepts (e.g. 14, 180, 365)."
  }
}

variable "daily_snapshots" {
  description = "Daily EBS snapshots of the root volume (Data Lifecycle Manager)."
  type        = bool
  default     = false
}

variable "snapshot_retain_count" {
  description = "Daily snapshots kept."
  type        = number
  default     = 7
}

variable "bucket_arns" {
  description = "This environment's buckets: media, docs, backups."
  type        = map(string)

  validation {
    condition     = length(setsubtract(["media", "docs", "backups"], keys(var.bucket_arns))) == 0
    error_message = "bucket_arns needs media, docs and backups."
  }
}

variable "ses_identity_arn" {
  description = "The only SES identity the box may send as."
  type        = string
}

variable "ssm_parameters" {
  description = "Runtime variables created as placeholders under /nivasgo/<env>/: NAME => SecureString | String."
  type        = map(string)

  validation {
    condition     = alltrue([for t in values(var.ssm_parameters) : contains(["SecureString", "String"], t)])
    error_message = "Each parameter type is SecureString (secrets) or String."
  }

  validation {
    condition     = alltrue([for n in keys(var.ssm_parameters) : can(regex("^[A-Z][A-Z0-9_]*$", n))])
    error_message = "Parameter names are env var names (A-Z, 0-9, _)."
  }
}

variable "ssm_settings" {
  description = "Non-secret runtime variables written with their real values under /nivasgo/<env>/: NAME => value."
  type        = map(string)
  default     = {}

  validation {
    condition     = alltrue([for n in keys(var.ssm_settings) : can(regex("^[A-Z][A-Z0-9_]*$", n))])
    error_message = "Setting names are env var names (A-Z, 0-9, _)."
  }
}

variable "bootstrap_script_path" {
  description = "Path to deploy/bootstrap.sh in this checkout. Embedded in user_data at apply time; plan fails if it is missing."
  type        = string
}

variable "ses_sandbox_recipients" {
  description = "SES sandbox (QA): also allow sending to the verified recipient identities, still only from an address at this environment's domain."
  type        = bool
  default     = false
}

variable "ses_configuration_set_arn" {
  description = "The SES configuration set the box sends with (delivery events)."
  type        = string
}
