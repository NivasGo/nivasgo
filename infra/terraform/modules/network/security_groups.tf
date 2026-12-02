# Who may talk to whom:
#   Cloudflare --443--> ALB --8000--> api ; ALB --3100/3101--> web/admin
#   web/admin --8000--> api (server-side BFF calls through private service discovery, never the internet)
#   api, worker/jobs/migrate --5432--> RDS
#   worker --3310--> clamav (malware scanning; clamav reaches the signature mirrors through NAT)
# App tasks may reach the internet (SMS, WhatsApp, payments, SES, R2) only through NAT.

resource "aws_security_group" "alb" {
  name        = "${var.name}-alb"
  description = "ALB: HTTPS from Cloudflare only"
  vpc_id      = aws_vpc.this.id
  tags        = { Name = "${var.name}-alb" }
}

resource "aws_security_group" "api" {
  name        = "${var.name}-api"
  description = "API tasks: 8000 from the ALB and from web/admin"
  vpc_id      = aws_vpc.this.id
  tags        = { Name = "${var.name}-api" }
}

resource "aws_security_group" "web" {
  name        = "${var.name}-web"
  description = "Web and admin tasks: 3100-3101 from the ALB"
  vpc_id      = aws_vpc.this.id
  tags        = { Name = "${var.name}-web" }
}

resource "aws_security_group" "worker" {
  name        = "${var.name}-worker"
  description = "Worker, scheduled jobs and migrations: no inbound"
  vpc_id      = aws_vpc.this.id
  tags        = { Name = "${var.name}-worker" }
}

resource "aws_security_group" "clamav" {
  name        = "${var.name}-clamav"
  description = "ClamAV (clamd): 3310 from the worker only"
  vpc_id      = aws_vpc.this.id
  tags        = { Name = "${var.name}-clamav" }
}

resource "aws_vpc_security_group_ingress_rule" "clamav_from_worker" {
  security_group_id            = aws_security_group.clamav.id
  description                  = "clamd INSTREAM from the worker"
  ip_protocol                  = "tcp"
  from_port                    = 3310
  to_port                      = 3310
  referenced_security_group_id = aws_security_group.worker.id
}

resource "aws_security_group" "db" {
  name        = "${var.name}-db"
  description = "RDS: 5432 from app tasks only"
  vpc_id      = aws_vpc.this.id
  tags        = { Name = "${var.name}-db" }
}

# --- ALB ---------------------------------------------------------------------------------------------

resource "aws_vpc_security_group_ingress_rule" "alb_https_cloudflare" {
  for_each          = toset(var.alb_ingress_ipv4_cidrs)
  security_group_id = aws_security_group.alb.id
  description       = "HTTPS from Cloudflare"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_ipv4         = each.value
}

resource "aws_vpc_security_group_egress_rule" "alb_to_api" {
  security_group_id            = aws_security_group.alb.id
  description                  = "To API tasks"
  ip_protocol                  = "tcp"
  from_port                    = 8000
  to_port                      = 8000
  referenced_security_group_id = aws_security_group.api.id
}

resource "aws_vpc_security_group_egress_rule" "alb_to_web" {
  security_group_id            = aws_security_group.alb.id
  description                  = "To web and admin tasks"
  ip_protocol                  = "tcp"
  from_port                    = 3100
  to_port                      = 3101
  referenced_security_group_id = aws_security_group.web.id
}

# --- API ---------------------------------------------------------------------------------------------

resource "aws_vpc_security_group_ingress_rule" "api_from_alb" {
  security_group_id            = aws_security_group.api.id
  description                  = "From the ALB"
  ip_protocol                  = "tcp"
  from_port                    = 8000
  to_port                      = 8000
  referenced_security_group_id = aws_security_group.alb.id
}

resource "aws_vpc_security_group_ingress_rule" "api_from_web" {
  security_group_id            = aws_security_group.api.id
  description                  = "Server-side calls from web and admin (API_URL)"
  ip_protocol                  = "tcp"
  from_port                    = 8000
  to_port                      = 8000
  referenced_security_group_id = aws_security_group.web.id
}

# --- Web / admin -------------------------------------------------------------------------------------

resource "aws_vpc_security_group_ingress_rule" "web_from_alb" {
  security_group_id            = aws_security_group.web.id
  description                  = "From the ALB"
  ip_protocol                  = "tcp"
  from_port                    = 3100
  to_port                      = 3101
  referenced_security_group_id = aws_security_group.alb.id
}

# --- Outbound for app tasks (HTTPS to providers, DNS, Postgres, API) --------------------------------

resource "aws_vpc_security_group_egress_rule" "app_all" {
  for_each = {
    api    = aws_security_group.api.id
    web    = aws_security_group.web.id
    worker = aws_security_group.worker.id
    clamav = aws_security_group.clamav.id # signature updates (database.clamav.net)
  }
  security_group_id = each.value
  description       = "Outbound (providers through NAT, RDS, the API)"
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}

# --- Database (no egress rules at all) ---------------------------------------------------------------

resource "aws_vpc_security_group_ingress_rule" "db_from_app" {
  for_each = {
    api    = aws_security_group.api.id
    worker = aws_security_group.worker.id
  }
  security_group_id            = aws_security_group.db.id
  description                  = "Postgres from ${each.key} tasks"
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
  referenced_security_group_id = each.value
}
