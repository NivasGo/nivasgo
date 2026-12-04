variable "zone_id" {
  description = "Cloudflare zone id."
  type        = string
}

variable "origin_hostname" {
  description = "ALB DNS name that the proxied records point to."
  type        = string
}

variable "hostnames" {
  description = <<-EOT
    Proxied hostnames for this environment: { web = ..., admin = ..., api = ... }. Keep them ONE level below
    the zone (e.g. staging-api.nivasgo.in, not api.staging.nivasgo.in): Cloudflare's free Universal SSL
    certificate covers only first-level subdomains; deeper names need Advanced Certificate Manager (paid).
  EOT
  type = object({
    web   = string
    admin = string
    api   = string
  })
}

variable "manage_zone" {
  description = <<-EOT
    Whether this environment owns the zone-wide settings (TLS, HSTS) and the zone's WAF and rate-limit
    rulesets. A zone has ONE entry-point ruleset per phase, so exactly one environment (production) may
    manage them; the others set false and are covered by production's rules (list their admin hostnames
    in admin_hostnames there).
  EOT
  type        = bool
}

variable "admin_hostnames" {
  description = "Every admin console hostname in the zone (production and staging) for the country restriction."
  type        = list(string)
  default     = []
}

variable "admin_allowed_countries" {
  description = "ISO country codes allowed to reach the admin console without a challenge. Others get a managed challenge."
  type        = list(string)
  default     = ["IN"]
}

variable "allowed_methods" {
  description = "HTTP methods let through; anything else is blocked. HEAD is kept for monitors and caches."
  type        = list(string)
  default     = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]
}

variable "blocked_path_prefixes" {
  description = "Request paths (lower-cased prefix match) that are always junk for this app and are blocked."
  type        = list(string)
  default     = ["/.env", "/.git", "/wp-admin", "/wp-login", "/wp-content", "/xmlrpc.php", "/phpmyadmin", "/.aws", "/.ssh"]
}

variable "rate_limits" {
  description = <<-EOT
    Per-IP rate limits (phase http_ratelimit). path_prefix is matched with a wildcard on the URI path.
    Plan limits (check the current Cloudflare docs before apply): Free allows 1 rule, period 10 s and
    mitigation_timeout 10 s; Pro 2 rules and periods up to 60 s; Business more. The defaults below need
    at least Pro; on Free keep only the auth rule with period = 10 and mitigation_timeout = 10.
  EOT
  type = list(object({
    name                = string
    path_prefix         = string
    requests_per_period = number
    period              = number
    mitigation_timeout  = number
  }))
  default = [
    { name = "auth", path_prefix = "/v1/auth/", requests_per_period = 20, period = 10, mitigation_timeout = 60 },
    { name = "search", path_prefix = "/v1/search", requests_per_period = 300, period = 60, mitigation_timeout = 60 },
  ]
}

variable "enable_managed_waf" {
  description = "Deploy the Cloudflare Managed Ruleset (OWASP-style signatures). Needs a Pro plan or higher, which is PAID: ask before turning on."
  type        = bool
  default     = false
}

variable "hsts_max_age_seconds" {
  description = "HSTS max-age. Start low if hostnames are still changing; 31536000 (1 year) once stable."
  type        = number
  default     = 31536000
}

variable "origin_shared_secret" {
  description = <<-EOT
    Value Cloudflare adds as X-Origin-Auth on every request (zone-wide, set only where manage_zone = true).
    The same value goes in ORIGIN_SHARED_SECRET of web and admin in every environment of the zone (Secrets
    Manager, out of band). Empty: no rule (the apps then refuse to start in production/staging).
  EOT
  type        = string
  default     = ""
  sensitive   = true
}
