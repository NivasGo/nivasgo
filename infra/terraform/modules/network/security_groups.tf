# Who may talk to whom:
#   Cloudflare --443--> ALB --8000--> api ; ALB --3100/3101--> web/admin
#   web/admin --8000--> api (server-side BFF calls through private service discovery, never the internet)
#   api, worker/jobs/migrate --5432--> RDS
#   worker --localhost:3310--> its ClamAV sidecar (same task; no network rule needed)
# App tasks may reach the internet only on HTTPS (SMS, WhatsApp, payments, SES, S3, ECR, Secrets Manager,
# ClamAV signature mirrors): directly with their public IP (lean, no NAT) or through NAT. Nothing on the
# internet can open a connection to a task: every ingress rule below references another security group.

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

# --- Outbound for app tasks ------------------------------------------------------------------------------
# DNS goes to the VPC resolver, which security groups do not filter.

resource "aws_vpc_security_group_egress_rule" "https_out" {
  for_each = {
    api    = aws_security_group.api.id
    web    = aws_security_group.web.id
    worker = aws_security_group.worker.id
  }
  security_group_id = each.value
  description       = "HTTPS to providers and AWS APIs"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_vpc_security_group_egress_rule" "to_db" {
  for_each = {
    api    = aws_security_group.api.id
    worker = aws_security_group.worker.id
  }
  security_group_id            = each.value
  description                  = "Postgres"
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
  referenced_security_group_id = aws_security_group.db.id
}

resource "aws_vpc_security_group_egress_rule" "web_to_api" {
  security_group_id            = aws_security_group.web.id
  description                  = "Server-side calls to the API (API_URL)"
  ip_protocol                  = "tcp"
  from_port                    = 8000
  to_port                      = 8000
  referenced_security_group_id = aws_security_group.api.id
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
