variable "region" {
  description = "AWS region (ADR 0030: ap-south-1, Mumbai)."
  type        = string
  default     = "ap-south-1"
}

variable "instance_type" {
  description = "t4g.large (Graviton, arm64, 8 GiB; ClamAV alone needs about 3 GiB) or t3a.large (amd64) if the arm64 images are not ready."
  type        = string
  default     = "t4g.large"
  validation {
    condition     = contains(["t4g.large", "t3a.large", "t4g.xlarge", "t3a.xlarge"], var.instance_type)
    error_message = "instance_type must be t4g.large or t3a.large (xlarge if memory runs out)."
  }
}

variable "root_volume_gb" {
  description = "Root gp3 volume (OS, Docker images, Postgres and MinIO data)."
  type        = number
  default     = 40
}

variable "vpc_cidr" {
  type    = string
  default = "10.43.0.0/24"
}

variable "log_retention_days" {
  description = "CloudWatch log retention. CERT-In (Directions of 28 April 2022): 180 days, in India."
  type        = number
  default     = 180
  validation {
    condition     = var.log_retention_days >= 180
    error_message = "Logs must be kept at least 180 days (CERT-In)."
  }
}

variable "snapshot_retain_count" {
  description = "Daily snapshots kept."
  type        = number
  default     = 7
}

variable "termination_protection" {
  type    = bool
  default = true
}

variable "cloudflare_zone_id" {
  description = "Cloudflare zone of the staging hostnames."
  type        = string
}

variable "hostnames" {
  description = "Staging hostnames (web, admin, api, files, mail) proxied by Cloudflare to the box."
  type        = list(string)
}

variable "backup_retention_days" {
  description = "Days the daily pg_dump backups are kept in S3."
  type        = number
  default     = 14
}
