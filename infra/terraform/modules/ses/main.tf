# SES domain identity for one environment's site domain (PROD nivasgo.com, QA qa.nivasgo.com), in ses_region
# (ap-south-2 offers the SES API but no SMTP endpoint: EMAIL_ADAPTER=ses, ADR 0033). Easy DKIM (2048-bit), a
# custom MAIL FROM subdomain (SPF aligned) and a monitoring-only DMARC record, all published in Route 53.
# A new SES account starts in the sandbox; production access is requested by hand (runbook).

resource "aws_sesv2_email_identity" "this" {
  region         = var.ses_region
  email_identity = var.domain

  dkim_signing_attributes {
    next_signing_key_length = "RSA_2048_BIT"
  }
}

# Easy DKIM always publishes three tokens. The CNAME target is region-specific in newer regions
# (ap-south-2 needs <token>.dkim.ap-south-2.amazonses.com; a dkim.amazonses.com target never verifies).
# List from "DKIM domains" in https://docs.aws.amazon.com/general/latest/gr/ses.html
locals {
  regional_dkim_regions = [
    "af-south-1", "ap-east-2", "ap-northeast-3", "ap-south-2", "ap-southeast-3", "ap-southeast-4",
    "ap-southeast-5", "ap-southeast-6", "ap-southeast-7", "ca-west-1", "eu-central-2", "eu-south-1",
    "eu-south-2", "il-central-1", "me-central-1", "mx-central-1", "us-gov-east-1",
  ]
  dkim_domain = contains(local.regional_dkim_regions, var.ses_region) ? "dkim.${var.ses_region}.amazonses.com" : "dkim.amazonses.com"
}

resource "aws_route53_record" "dkim" {
  count   = 3
  zone_id = var.zone_id
  name    = "${aws_sesv2_email_identity.this.dkim_signing_attributes[0].tokens[count.index]}._domainkey.${var.domain}"
  type    = "CNAME"
  ttl     = 1800
  records = ["${aws_sesv2_email_identity.this.dkim_signing_attributes[0].tokens[count.index]}.${local.dkim_domain}"]
}

resource "aws_sesv2_email_identity_mail_from_attributes" "this" {
  region                 = var.ses_region
  email_identity         = aws_sesv2_email_identity.this.email_identity
  mail_from_domain       = "mail.${var.domain}"
  behavior_on_mx_failure = "USE_DEFAULT_VALUE" # fall back to amazonses.com rather than reject
}

resource "aws_route53_record" "mail_from_mx" {
  zone_id = var.zone_id
  name    = "mail.${var.domain}"
  type    = "MX"
  ttl     = 1800
  records = ["10 feedback-smtp.${var.ses_region}.amazonses.com"]
}

resource "aws_route53_record" "mail_from_spf" {
  zone_id = var.zone_id
  name    = "mail.${var.domain}"
  type    = "TXT"
  ttl     = 1800
  records = ["v=spf1 include:amazonses.com ~all"]
}

resource "aws_route53_record" "dmarc" {
  zone_id = var.zone_id
  name    = "_dmarc.${var.domain}"
  type    = "TXT"
  ttl     = 1800
  records = [var.dmarc_rua == "" ? "v=DMARC1; p=${var.dmarc_policy}" : "v=DMARC1; p=${var.dmarc_policy}; rua=mailto:${var.dmarc_rua}"]
}
