variable "account_id" {
  description = "Cloudflare account id (not secret; the API token comes from CLOUDFLARE_API_TOKEN)."
  type        = string
}

variable "zone_id" {
  description = "Cloudflare zone that serves the media CDN hostname."
  type        = string
}

variable "bucket_suffix" {
  description = "Appended to the bucket names: \"\" in production (nivasgo-private, nivasgo-media), \"-staging\" in staging."
  type        = string
}

variable "location_hint" {
  description = "R2 location hint. \"apac\" keeps data close to India. R2 has no India-only jurisdiction; check data residency with counsel."
  type        = string
  default     = "apac"
}

variable "media_hostname" {
  description = "Public CDN hostname for approved WebP photos (MEDIA_PUBLIC_BASE_URL = https://<this>)."
  type        = string
}

variable "upload_cors_origins" {
  description = "Origins whose browsers PUT presigned uploads into the private bucket (web and admin, https://...)."
  type        = list(string)
}

variable "private_lock_days" {
  description = "R2 bucket lock: objects under the locked prefixes cannot be deleted or overwritten for this many days."
  type        = number
  default     = 7
}

variable "private_lock_prefixes" {
  description = <<-EOT
    Prefixes of the private bucket covered by the bucket lock. Default ["files/"] (processed documents and
    CCTV photos). NOT "raw/" or "photos/": the API deletes raw originals (with their EXIF/location) right after
    processing, and deletes rejected or removed photos at once; a lock there would make those requests fail
    and keep EXIF-bearing originals for days. Use [""] (whole bucket) only after the app tolerates refused
    deletes (see infra/terraform/README.md).
  EOT
  type        = list(string)
  default     = ["files/"]
}
