# ClamAV (clamd) for the worker's malware scanning of uploads (docs/adr/0026). Reachable only from the worker
# (security group, port 3310) at clamav.<namespace>. freshclam inside the container updates the signatures
# once a day (FRESHCLAM_CHECKS=1); the worker reports signatures older than 48 hours to the Integrations page.
#
# The image's init script starts as root to prepare its directories; clamd and freshclam themselves run as the
# clamav user. It writes its signature database under /var/lib/clamav, so the root filesystem is writable.
# Cost: one Fargate task, 0.5 vCPU / 3 GB, always on (see docs/runbooks/go-live-config.md).

resource "aws_service_discovery_service" "clamav" {
  name = "clamav"

  dns_config {
    namespace_id   = aws_service_discovery_private_dns_namespace.this.id
    routing_policy = "MULTIVALUE"
    dns_records {
      type = "A"
      ttl  = 10
    }
  }
}

module "clamav" {
  source = "./service"

  name                     = "clamav"
  family                   = "${var.name}-clamav"
  image                    = var.clamav_image
  cpu                      = var.services.clamav.cpu
  memory                   = var.services.clamav.memory
  user                     = "0"
  port                     = 3310
  readonly_root_filesystem = false
  environment              = { FRESHCLAM_CHECKS = "1", CLAMD_STARTUP_TIMEOUT = "600" }
  secrets                  = {}
  execution_role_arn       = local.common.execution_role_arn
  task_role_arn            = null # no AWS access at all
  log_group_name           = aws_cloudwatch_log_group.this["clamav"].name
  region                   = local.common.region
  cpu_architecture         = local.common.cpu_architecture

  cluster_arn          = aws_ecs_cluster.this.arn
  desired_count        = var.services.clamav.desired_count
  subnet_ids           = var.private_subnet_ids
  security_group_ids   = [var.security_group_ids.clamav]
  service_registry_arn = aws_service_discovery_service.clamav.arn
}
