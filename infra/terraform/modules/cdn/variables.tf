variable "zone_id" {
  description = "Route 53 hosted zone that holds media_hostname."
  type        = string
}

variable "media_hostname" {
  description = "Public hostname for approved photos (MEDIA_PUBLIC_BASE_URL = https://<this>), e.g. media.nivasgo.com."
  type        = string
}

variable "media_bucket_id" {
  type = string
}

variable "media_bucket_arn" {
  type = string
}

variable "media_bucket_regional_domain_name" {
  type = string
}
