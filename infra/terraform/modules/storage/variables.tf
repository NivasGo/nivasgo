variable "bucket_prefix" {
  description = "Bucket names are <prefix>-media, <prefix>-docs, <prefix>-backups (CONTRACT: nivasgo-<env>). S3 names are global: if one is taken, change the prefix and the app's bucket settings together."
  type        = string
}

variable "upload_cors_origins" {
  description = "Origins whose browsers PUT presigned uploads into the docs bucket (https://<site>, https://admin.<site>)."
  type        = list(string)

  validation {
    condition     = length(var.upload_cors_origins) > 0 && alltrue([for o in var.upload_cors_origins : can(regex("^https://[a-z0-9.-]+$", o))])
    error_message = "Exact https origins only (no wildcards, no paths)."
  }
}

variable "docs_noncurrent_version_days" {
  description = "Days an overwritten or deleted docs version is kept (undo window). Locked files/ versions are kept at least until their lock ends (S3_LOCK_DAYS)."
  type        = number
  default     = 1

  validation {
    condition     = var.docs_noncurrent_version_days >= 1 && var.docs_noncurrent_version_days <= 7
    error_message = "1 to 7 days: deleted raw originals (EXIF) and rejected photos must not linger."
  }
}

variable "backup_cold_storage_class" {
  description = "Storage class backups move to after 30 days."
  type        = string
  default     = "STANDARD_IA"

  validation {
    condition     = contains(["STANDARD_IA", "ONEZONE_IA", "GLACIER_IR"], var.backup_cold_storage_class)
    error_message = "Use an instant-retrieval class (STANDARD_IA, ONEZONE_IA or GLACIER_IR) so a restore never waits."
  }
}

variable "backup_noncurrent_days" {
  description = "Days a deleted or overwritten backup object stays recoverable (the box cannot delete versions)."
  type        = number
  default     = 30

  validation {
    condition     = var.backup_noncurrent_days >= 7
    error_message = "Keep deleted backups at least 7 days (the PITR window)."
  }
}

variable "malware_scan_prefixes" {
  description = "Docs-bucket prefixes GuardDuty Malware Protection for S3 scans: where the app uploads to and serves from (app/storage.py raw_upload_key, app/uploads.py). At most 5."
  type        = list(string)
  default     = ["raw/", "photos/", "files/"]

  validation {
    condition     = length(var.malware_scan_prefixes) >= 1 && length(var.malware_scan_prefixes) <= 5 && alltrue([for p in var.malware_scan_prefixes : can(regex("^[a-z0-9-]+/$", p)) && p != "quarantine/"])
    error_message = "1 to 5 top-level prefixes ending in '/', never quarantine/."
  }
}
