variable "name" {
  description = "Name prefix, e.g. \"nivasgo-staging\"."
  type        = string
}

variable "subnet_ids" {
  description = "Private subnets (at least two AZs) for the DB subnet group."
  type        = list(string)
}

variable "security_group_id" {
  description = "Security group that admits 5432 from the app tasks only."
  type        = string
}

variable "instance_class" {
  description = "RDS instance class. Staging: db.t4g.medium (load-test target 200 req/s search, p95 < 300 ms). Production: db.m7g.large."
  type        = string
}

variable "multi_az" {
  description = "Standby replica in a second AZ with automatic failover. Production only (doubles the instance cost)."
  type        = bool
}

variable "engine_version" {
  description = "PostgreSQL major version (PostGIS is an extension: CREATE EXTENSION postgis, run by the migrations)."
  type        = string
  default     = "16"
}

variable "allocated_storage" {
  description = "Initial gp3 storage in GiB."
  type        = number
  default     = 50
}

variable "max_allocated_storage" {
  description = "Storage autoscaling ceiling in GiB."
  type        = number
  default     = 200
}

variable "backup_retention_period" {
  description = "Days of automated backups for point-in-time recovery (production 14, staging 7)."
  type        = number
}

variable "deletion_protection" {
  description = "Refuse to delete the instance. Turn off deliberately, in its own apply, before a planned teardown."
  type        = bool
  default     = true
}

variable "performance_insights_enabled" {
  description = "Performance Insights with the free 7-day retention (no statement values are stored beyond normalised SQL)."
  type        = bool
  default     = true
}

variable "backup_plan_schedule" {
  description = "AWS Backup daily snapshot schedule (cron, UTC). 21:00 UTC = 02:30 IST, after the RDS backup window."
  type        = string
  default     = "cron(0 21 * * ? *)"
}

variable "backup_plan_retention_days" {
  description = "Days AWS Backup keeps each daily snapshot."
  type        = number
  default     = 35
}

variable "log_retention_days" {
  description = "CloudWatch retention for exported Postgres logs. CERT-In: at least 180 days, in India."
  type        = number
  default     = 180

  validation {
    condition     = var.log_retention_days >= 180
    error_message = "CERT-In: keep logs at least 180 days."
  }
}
