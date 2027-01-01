# --- Mail for nivasgo.com (grievance@, support@) ----------------------------------------------------------------
# Inbound mail goes to Microsoft 365 shared mailboxes in the company tenant (the same setup as ETicketsGo and
# deeptrics.com; shared mailboxes cost nothing). Off until the tenant has added nivasgo.com and given its
# verification value ("MS=ms12345678"): put it in m365_domain_verification, then plan-shared / apply-shared
# (infra.yml, with Srini's OK). Sending from the apps stays on SES: DKIM CNAMEs, the mail.nivasgo.com MAIL FROM
# (its own MX + SPF) and _dmarc come from envs/prod (modules/ses) and are not touched here. The apex SPF lists
# Microsoft 365 (replies from the shared mailboxes) and SES (in case SES ever falls back to its own MAIL FROM).

locals {
  m365 = var.m365_domain_verification != ""
}

resource "aws_route53_record" "m365_txt" {
  count   = local.m365 ? 1 : 0
  zone_id = aws_route53_zone.this.zone_id
  name    = var.zone_name
  type    = "TXT"
  ttl     = 3600
  records = [var.m365_domain_verification, "v=spf1 include:spf.protection.outlook.com include:amazonses.com -all"]
}

resource "aws_route53_record" "m365_mx" {
  count   = local.m365 ? 1 : 0
  zone_id = aws_route53_zone.this.zone_id
  name    = var.zone_name
  type    = "MX"
  ttl     = 3600
  records = ["0 ${var.m365_mx != "" ? var.m365_mx : "${replace(var.zone_name, ".", "-")}.mail.protection.outlook.com"}"]
}

resource "aws_route53_record" "m365_autodiscover" {
  count   = local.m365 ? 1 : 0
  zone_id = aws_route53_zone.this.zone_id
  name    = "autodiscover.${var.zone_name}"
  type    = "CNAME"
  ttl     = 3600
  records = ["autodiscover.outlook.com"]
}

# Microsoft 365 DKIM for mail sent from the shared mailboxes (selector1/selector2); SES DKIM uses its own selectors.
resource "aws_route53_record" "m365_dkim" {
  for_each = local.m365 ? var.m365_dkim : {}
  zone_id  = aws_route53_zone.this.zone_id
  name     = "${each.key}._domainkey.${var.zone_name}"
  type     = "CNAME"
  ttl      = 3600
  records  = [each.value]
}
