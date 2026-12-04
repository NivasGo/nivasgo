# Internet-facing ALB, reachable only from Cloudflare (security group). HTTPS only; host-header routing.
# No ALB access logs (they need an S3 bucket and cost per GB); Cloudflare and app logs cover requests.

resource "aws_lb" "this" {
  name                       = var.name
  load_balancer_type         = "application"
  internal                   = false
  subnets                    = var.public_subnet_ids
  security_groups            = [var.security_group_ids.alb]
  drop_invalid_header_fields = true
  idle_timeout               = 60
  enable_deletion_protection = var.alb_deletion_protection
}

locals {
  target_groups = {
    api   = { port = 8000, health_path = "/v1/health", matcher = "200" }
    web   = { port = 3100, health_path = "/healthz", matcher = "200" } # the one path open without the origin header
    admin = { port = 3101, health_path = "/healthz", matcher = "200" }
  }
}

resource "aws_lb_target_group" "this" {
  for_each             = local.target_groups
  name                 = "${var.name}-${each.key}"
  port                 = each.value.port
  protocol             = "HTTP"
  target_type          = "ip"
  vpc_id               = var.vpc_id
  deregistration_delay = 30

  health_check {
    path                = each.value.health_path
    matcher             = each.value.matcher
    interval            = 15
    timeout             = 5
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }
}

resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.this.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = var.certificate_arn

  # Unknown Host header: nothing to serve.
  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      message_body = "Not found"
      status_code  = "404"
    }
  }
}

resource "aws_lb_listener_rule" "host" {
  for_each     = { api = 10, admin = 20, web = 30 }
  listener_arn = aws_lb_listener.https.arn
  priority     = each.value

  condition {
    host_header {
      values = [var.hostnames[each.key]]
    }
  }

  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.this[each.key].arn
  }
}
