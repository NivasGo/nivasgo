# --- Mail for nivasgo.com (grievance@, support@) ----------------------------------------------------------------
# Inbound mail goes to Microsoft 365 shared mailboxes in the company tenant (the same setup as ETicketsGo and
# deeptrics.com; shared mailboxes cost nothing). Off until the tenant has added nivasgo.com and given its
# verification value ("MS=ms12345678"): put it in m365_domain_verification, then plan-shared / apply-shared
# (infra.yml, with Srini's OK). Sending from the apps stays on SES (mail.nivasgo.com MAIL FROM, envs qa/prod), so
# the apex SPF lists Microsoft 365 only.

locals {
  m365 = var.m365_domain_verification != ""
}

resource "aws_route53_record" "m365_txt" {
  count   = local.m365 ? 1 : 0
  zone_id = aws_route53_zone.this.zone_id
  name    = var.zone_name
  type    = "TXT"
  ttl     = 3600
  records = [var.m365_domain_verification, "v=spf1 include:spf.protection.outlook.com -all"]
}

resource "aws_route53_record" "m365_mx" {
  count   = local.m365 ? 1 : 0
  zone_id = aws_route53_zone.this.zone_id
  name    = var.zone_name
  type    = "MX"
  ttl     = 3600
  records = ["0 ${replace(var.zone_name, ".", "-")}.mail.protection.outlook.com"]
}

resource "aws_route53_record" "m365_autodiscover" {
  count   = local.m365 ? 1 : 0
  zone_id = aws_route53_zone.this.zone_id
  name    = "autodiscover.${var.zone_name}"
  type    = "CNAME"
  ttl     = 3600
  records = ["autodiscover.outlook.com"]
}
