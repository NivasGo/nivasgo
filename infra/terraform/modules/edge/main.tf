# Cloudflare in front of the ALB: proxied DNS, TLS settings, HSTS, WAF custom rules and rate limits.
# Everything below "Zone-wide" exists once per zone (count = manage_zone).

resource "cloudflare_dns_record" "app" {
  for_each = var.hostnames
  zone_id  = var.zone_id
  name     = each.value
  type     = "CNAME"
  content  = var.origin_hostname
  proxied  = true
  ttl      = 1 # automatic (required for proxied records)
  comment  = "NivasGo ${each.key} (Terraform)"
}

# --- Zone-wide: TLS -----------------------------------------------------------------------------------

locals {
  zone_settings = var.manage_zone ? {
    min_tls_version          = "1.2"
    always_use_https         = "on"
    ssl                      = "strict" # Cloudflare -> ALB over TLS with a valid ACM certificate
    tls_1_3                  = "on"
    automatic_https_rewrites = "on"
  } : {}
}

resource "cloudflare_zone_setting" "tls" {
  for_each   = local.zone_settings
  zone_id    = var.zone_id
  setting_id = each.key
  value      = each.value
}

# HSTS via the zone's security_header setting (available on every plan).
resource "cloudflare_zone_setting" "hsts" {
  count      = var.manage_zone ? 1 : 0
  zone_id    = var.zone_id
  setting_id = "security_header"
  value = {
    strict_transport_security = {
      enabled            = true
      max_age            = var.hsts_max_age_seconds
      include_subdomains = true
      preload            = false # preload is hard to undo; decide separately
      nosniff            = true
    }
  }
}

# --- Zone-wide: WAF custom rules ----------------------------------------------------------------------

locals {
  quoted_methods   = join(" ", [for m in var.allowed_methods : "\"${m}\""])
  quoted_countries = join(" ", [for c in var.admin_allowed_countries : "\"${c}\""])
  quoted_admins    = join(" ", [for h in var.admin_hostnames : "\"${h}\""])
  junk_paths       = join(" or ", [for p in var.blocked_path_prefixes : "starts_with(lower(http.request.uri.path), \"${p}\")"])

  waf_rules = concat(
    [
      {
        description = "Block HTTP methods the app never uses"
        expression  = "not http.request.method in {${local.quoted_methods}}"
        action      = "block"
      },
      {
        description = "Block scanner paths (.env, .git, WordPress, phpMyAdmin)"
        expression  = local.junk_paths
        action      = "block"
      },
    ],
    length(var.admin_hostnames) == 0 ? [] : [
      {
        description = "Admin console: challenge requests from outside the allowed countries"
        expression  = "http.host in {${local.quoted_admins}} and not ip.src.country in {${local.quoted_countries}}"
        action      = "managed_challenge"
      },
    ],
  )
}

resource "cloudflare_ruleset" "waf_custom" {
  count       = var.manage_zone ? 1 : 0
  zone_id     = var.zone_id
  name        = "NivasGo custom WAF rules"
  description = "Managed by Terraform (infra/terraform/modules/edge)"
  kind        = "zone"
  phase       = "http_request_firewall_custom"
  rules = [
    for r in local.waf_rules : {
      description = r.description
      expression  = r.expression
      action      = r.action
      enabled     = true
    }
  ]
}

# --- Zone-wide: rate limits ---------------------------------------------------------------------------

resource "cloudflare_ruleset" "rate_limit" {
  count       = var.manage_zone && length(var.rate_limits) > 0 ? 1 : 0
  zone_id     = var.zone_id
  name        = "NivasGo rate limits"
  description = "Managed by Terraform (infra/terraform/modules/edge)"
  kind        = "zone"
  phase       = "http_ratelimit"
  rules = [
    for r in var.rate_limits : {
      description = "Rate limit ${r.name}: ${r.requests_per_period} requests / ${r.period} s per IP"
      expression  = "http.request.uri.path wildcard \"${r.path_prefix}*\""
      action      = "block"
      enabled     = true
      ratelimit = {
        characteristics     = ["cf.colo.id", "ip.src"]
        period              = r.period
        requests_per_period = r.requests_per_period
        mitigation_timeout  = r.mitigation_timeout
      }
    }
  ]
}

# --- Zone-wide: Cloudflare Managed Ruleset (PAID: Pro plan or higher) ---------------------------------

resource "cloudflare_ruleset" "waf_managed" {
  count       = var.manage_zone && var.enable_managed_waf ? 1 : 0
  zone_id     = var.zone_id
  name        = "NivasGo managed WAF"
  description = "Cloudflare Managed Ruleset (requires Pro plan)"
  kind        = "zone"
  phase       = "http_request_firewall_managed"
  rules = [
    {
      description = "Execute the Cloudflare Managed Ruleset"
      expression  = "true"
      action      = "execute"
      enabled     = true
      action_parameters = {
        id = "efb7b8c949ac4650a09736fc376e9aee" # Cloudflare Managed Ruleset
      }
    },
  ]
}

# --- Zone-wide: origin header -------------------------------------------------------------------------
# Cloudflare adds X-Origin-Auth to every request it sends on. The web and admin servers answer 403 without
# it (packages/web-session/src/visitor-ip.ts), so nobody reaches them around Cloudflare (a host's own
# domain, e.g. Railway's, is public) and CF-Connecting-IP can be believed. One secret for the zone: staging
# puts the same value in its ORIGIN_SHARED_SECRET.

resource "cloudflare_ruleset" "origin_auth" {
  count       = var.manage_zone && var.origin_shared_secret != "" ? 1 : 0
  zone_id     = var.zone_id
  name        = "NivasGo origin header"
  description = "Managed by Terraform (infra/terraform/modules/edge)"
  kind        = "zone"
  phase       = "http_request_late_transform"
  rules = [
    {
      description = "Add X-Origin-Auth so the origin knows the request came through Cloudflare"
      expression  = "true"
      action      = "rewrite"
      enabled     = true
      action_parameters = {
        headers = {
          "X-Origin-Auth" = { operation = "set", value = var.origin_shared_secret }
        }
      }
    }
  ]
}
