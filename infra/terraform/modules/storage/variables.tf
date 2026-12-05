variable "zone_id" {
  description = "Cloudflare zone that holds the media hostname's DNS record."
  type        = string
}

variable "bucket_suffix" {
  description = "Appended to the bucket names: \"\" in production (nivasgo-private, nivasgo-media), \"-staging\" in staging. S3 names are global: if taken, add a project-specific suffix."
  type        = string
}

variable "media_hostname" {
  description = "Public hostname for approved WebP photos (MEDIA_PUBLIC_BASE_URL = https://<this>), served by CloudFront."
  type        = string
}

variable "media_certificate_arn" {
  description = "ACM certificate for media_hostname in us-east-1 (CloudFront only accepts certificates from there). Created by hand with DNS validation, like certificate_arn. It is a certificate, not data."
  type        = string
}

variable "upload_cors_origins" {
  description = "Origins whose browsers PUT presigned uploads into the private bucket (web and admin, https://...)."
  type        = list(string)
}

variable "noncurrent_version_days" {
  description = "Days an overwritten or deleted version is kept (undo window) before the lifecycle removes it. Locked files/ versions are kept at least until their lock ends (S3_LOCK_DAYS)."
  type        = number
  default     = 1

  validation {
    condition     = var.noncurrent_version_days >= 1 && var.noncurrent_version_days <= 7
    error_message = "1 to 7 days: deleted raw originals (EXIF) and rejected photos must not linger."
  }
}
