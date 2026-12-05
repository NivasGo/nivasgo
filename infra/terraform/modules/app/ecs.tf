# ECS Fargate: services api, worker (+ ClamAV sidecar), web, admin; scheduled jobs; a one-off migrate task.
# Tasks run as non-root users (the ClamAV sidecar's init starts as root). Network (docs/adr/0030): in the
# lean profile tasks sit in public subnets with a public IP and closed inbound; with NAT, in private subnets.

resource "aws_ecs_cluster" "this" {
  name = var.name

  # Container Insights is a paid CloudWatch feature; off. Service metrics (CPU, memory) remain free.
  setting {
    name  = "containerInsights"
    value = "disabled"
  }
}

resource "aws_cloudwatch_log_group" "this" {
  for_each          = toset(["api", "worker", "web", "admin", "clamav", "job-cleanup", "job-vacancy-ping", "migrate", "db-setup"])
  name              = "/nivasgo/${var.environment}/${each.key}"
  retention_in_days = var.log_retention_days
}

# Private DNS so web/admin reach the API without leaving the VPC: API_URL = http://api.<namespace>:8000.
resource "aws_service_discovery_private_dns_namespace" "this" {
  name = "${var.environment}.nivasgo.internal"
  vpc  = var.vpc_id
}

resource "aws_service_discovery_service" "api" {
  name = "api"

  dns_config {
    namespace_id   = aws_service_discovery_private_dns_namespace.this.id
    routing_policy = "MULTIVALUE"
    dns_records {
      type = "A"
      ttl  = 10
    }
  }
}

locals {
  api_image   = "${aws_ecr_repository.this["api"].repository_url}:${var.image_tag}"
  web_image   = "${aws_ecr_repository.this["web"].repository_url}:${var.image_tag}"
  admin_image = "${aws_ecr_repository.this["admin"].repository_url}:${var.image_tag}"

  # The API image's USER (apps/api/Dockerfile: useradd app). The Next.js images (apps/web/Dockerfile,
  # apps/admin/Dockerfile) run as "node", uid/gid 1000.
  api_user  = "app"
  node_user = "1000:1000"

  # Writable caches on the task-local /tmp volume (WeasyPrint/fontconfig); no .pyc writes.
  python_env = {
    XDG_CACHE_HOME          = "/tmp/.cache"
    PYTHONDONTWRITEBYTECODE = "1"
  }

  # ClamAV (clamd + freshclam) for the worker's malware scanning (docs/adr/0026), in the worker's own task:
  # only the worker talks to clamd, so it needs no service, DNS name or security group. freshclam updates the
  # signatures once a day; the worker reports signatures older than 48 hours on the Integrations page. The
  # image's init starts as root to prepare its directories, then clamd and freshclam run as the clamav user.
  clamav_sidecar = {
    name                   = "clamav"
    image                  = var.clamav_image
    essential              = true
    user                   = "0"
    readonlyRootFilesystem = false # signatures under /var/lib/clamav
    memoryReservation      = var.clamav_memory_reservation
    portMappings           = []
    environment = [
      { name = "CLAMD_STARTUP_TIMEOUT", value = "600" },
      { name = "FRESHCLAM_CHECKS", value = "1" },
    ]
    linuxParameters = { initProcessEnabled = true }
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.this["clamav"].name
        awslogs-region        = var.region
        awslogs-stream-prefix = "clamav"
      }
    }
  }

  common = {
    execution_role_arn = aws_iam_role.execution.arn
    region             = var.region
    cpu_architecture   = var.cpu_architecture
  }
}

module "api" {
  source = "./service"

  name   = "api"
  family = "${var.name}-api"
  image  = local.api_image
  cpu    = var.services.api.cpu
  memory = var.services.api.memory
  user   = local.api_user
  port   = 8000
  # Not the image CMD: that also runs migrations, which need the schema owner (MIGRATION_DATABASE_URL).
  # Migrations run once per deploy in the migrate task instead.
  command                  = ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"]
  readonly_root_filesystem = true
  environment              = local.python_env
  secrets                  = local.task_secrets.api
  execution_role_arn       = local.common.execution_role_arn
  task_role_arn            = aws_iam_role.app_task.arn
  log_group_name           = aws_cloudwatch_log_group.this["api"].name
  region                   = local.common.region
  cpu_architecture         = local.common.cpu_architecture

  cluster_arn          = aws_ecs_cluster.this.arn
  desired_count        = var.services.api.desired_count
  subnet_ids           = var.task_subnet_ids
  assign_public_ip     = var.task_public_ip
  security_group_ids   = [var.security_group_ids.api]
  target_group_arn     = aws_lb_target_group.this["api"].arn
  service_registry_arn = aws_service_discovery_service.api.arn
  autoscaling          = var.api_autoscaling

  depends_on = [aws_lb_listener_rule.host]
}

module "worker" {
  source = "./service"

  name                     = "worker"
  family                   = "${var.name}-worker"
  image                    = local.api_image
  cpu                      = var.services.worker.cpu
  memory                   = var.services.worker.memory
  user                     = local.api_user
  command                  = ["python", "-m", "jobs.send_outbox"]
  readonly_root_filesystem = true
  environment = merge(local.python_env, {
    LOOP            = "1"
    MALWARE_SCANNER = "clamav"
    CLAMAV_HOST     = "localhost" # the ClamAV sidecar in the same task
  })
  sidecars           = [local.clamav_sidecar]
  secrets            = local.task_secrets.worker
  execution_role_arn = local.common.execution_role_arn
  task_role_arn      = aws_iam_role.app_task.arn
  log_group_name     = aws_cloudwatch_log_group.this["worker"].name
  region             = local.common.region
  cpu_architecture   = local.common.cpu_architecture
  stop_timeout       = 60

  cluster_arn        = aws_ecs_cluster.this.arn
  desired_count      = var.services.worker.desired_count
  subnet_ids         = var.task_subnet_ids
  assign_public_ip   = var.task_public_ip
  security_group_ids = [var.security_group_ids.worker]
}

module "web" {
  source = "./service"

  name   = "web"
  family = "${var.name}-web"
  image  = local.web_image
  cpu    = var.services.web.cpu
  memory = var.services.web.memory
  user   = local.node_user
  port   = 3100
  # apps/web/Dockerfile: Next keeps its caches in memory (experimental.isrFlushToDisk = false), so nothing
  # is written under .next; the task-local /tmp volume (service module) is the only writable path.
  readonly_root_filesystem = true
  secrets                  = local.task_secrets.web
  execution_role_arn       = local.common.execution_role_arn
  task_role_arn            = aws_iam_role.no_aws_access.arn
  log_group_name           = aws_cloudwatch_log_group.this["web"].name
  region                   = local.common.region
  cpu_architecture         = local.common.cpu_architecture

  cluster_arn        = aws_ecs_cluster.this.arn
  desired_count      = var.services.web.desired_count
  subnet_ids         = var.task_subnet_ids
  assign_public_ip   = var.task_public_ip
  security_group_ids = [var.security_group_ids.web]
  target_group_arn   = aws_lb_target_group.this["web"].arn

  depends_on = [aws_lb_listener_rule.host]
}

module "admin" {
  source = "./service"

  name   = "admin"
  family = "${var.name}-admin"
  image  = local.admin_image
  cpu    = var.services.admin.cpu
  memory = var.services.admin.memory
  user   = local.node_user
  port   = 3101
  # apps/admin/Dockerfile: same as web.
  readonly_root_filesystem = true
  secrets                  = local.task_secrets.admin
  execution_role_arn       = local.common.execution_role_arn
  task_role_arn            = aws_iam_role.no_aws_access.arn
  log_group_name           = aws_cloudwatch_log_group.this["admin"].name
  region                   = local.common.region
  cpu_architecture         = local.common.cpu_architecture

  cluster_arn        = aws_ecs_cluster.this.arn
  desired_count      = var.services.admin.desired_count
  subnet_ids         = var.task_subnet_ids
  assign_public_ip   = var.task_public_ip
  security_group_ids = [var.security_group_ids.web]
  target_group_arn   = aws_lb_target_group.this["admin"].arn

  depends_on = [aws_lb_listener_rule.host]
}

# --- Scheduled jobs: the API image with the job's command (task definition only, run by the Scheduler) --

locals {
  jobs = {
    "job-cleanup"      = { command = ["python", "-m", "jobs.cleanup"], schedule = var.schedules.cleanup }
    "job-vacancy-ping" = { command = ["python", "-m", "jobs.vacancy_ping"], schedule = var.schedules.vacancy_ping }
  }
}

module "job" {
  source   = "./service"
  for_each = local.jobs

  create_service           = false
  name                     = each.key
  family                   = "${var.name}-${each.key}"
  image                    = local.api_image
  cpu                      = var.job_size.cpu
  memory                   = var.job_size.memory
  user                     = local.api_user
  command                  = each.value.command
  readonly_root_filesystem = true
  environment              = local.python_env
  secrets                  = local.task_secrets.worker
  execution_role_arn       = local.common.execution_role_arn
  task_role_arn            = aws_iam_role.app_task.arn
  log_group_name           = aws_cloudwatch_log_group.this[each.key].name
  region                   = local.common.region
  cpu_architecture         = local.common.cpu_architecture
}

resource "aws_scheduler_schedule" "job" {
  for_each                     = local.jobs
  name                         = "${var.name}-${each.key}"
  schedule_expression          = each.value.schedule
  schedule_expression_timezone = "Asia/Kolkata"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_ecs_cluster.this.arn
    role_arn = aws_iam_role.scheduler.arn

    ecs_parameters {
      task_definition_arn = module.job[each.key].task_definition_arn_without_revision # latest revision
      launch_type         = "FARGATE"
      platform_version    = "LATEST"
      task_count          = 1

      network_configuration {
        subnets          = var.task_subnet_ids
        security_groups  = [var.security_group_ids.worker]
        assign_public_ip = var.task_public_ip
      }
    }

    retry_policy {
      maximum_retry_attempts       = 2
      maximum_event_age_in_seconds = 3600
    }
  }
}

# --- One-off migrate task (run once per deploy, before updating the services) -------------------------
# aws ecs run-task --cluster <cluster> --task-definition <name>-migrate --launch-type FARGATE \
#   --network-configuration "awsvpcConfiguration={subnets=[<task subnets>],securityGroups=[<worker sg>],assignPublicIp=<ENABLED in the lean profile>}"
# (the `migrate_run_task_network` output prints the exact value)

module "migrate" {
  source = "./service"

  create_service           = false
  name                     = "migrate"
  family                   = "${var.name}-migrate"
  image                    = local.api_image
  cpu                      = var.job_size.cpu
  memory                   = var.job_size.memory
  user                     = local.api_user
  command                  = ["python", "-m", "app.migrate"]
  readonly_root_filesystem = true
  environment              = local.python_env
  secrets                  = local.task_secrets.migrate
  execution_role_arn       = local.common.execution_role_arn
  task_role_arn            = aws_iam_role.no_aws_access.arn
  log_group_name           = aws_cloudwatch_log_group.this["migrate"].name
  region                   = local.common.region
  cpu_architecture         = local.common.cpu_architecture
}

# --- One-off db-setup task: ONCE per new database, before the first migrate ----------------------------
# Connects as the RDS master user and makes nivasgo_migrator (MIGRATION_DATABASE_URL) the database owner
# (scripts/db_login_roles.py --setup; docs/runbooks/database-roles.md). The only thing of ours that ever reads
# the RDS-managed master secret, through its own execution role; RDS rotates that password on its own.

module "db_setup" {
  source = "./service"

  create_service           = false
  name                     = "db-setup"
  family                   = "${var.name}-db-setup"
  image                    = local.api_image
  cpu                      = var.job_size.cpu
  memory                   = var.job_size.memory
  user                     = local.api_user
  command                  = ["python", "-m", "scripts.db_login_roles", "--setup"]
  readonly_root_filesystem = true
  environment              = local.python_env
  secrets = merge(local.ssm_env.api, {
    MIGRATION_DATABASE_URL = "${aws_secretsmanager_secret.this["api"].arn}:MIGRATION_DATABASE_URL::"
    DB_MASTER_USER         = "${var.db_master_secret_arn}:username::"
    DB_MASTER_PASSWORD     = "${var.db_master_secret_arn}:password::"
  })
  execution_role_arn = aws_iam_role.db_setup_execution.arn
  task_role_arn      = aws_iam_role.no_aws_access.arn
  log_group_name     = aws_cloudwatch_log_group.this["db-setup"].name
  region             = local.common.region
  cpu_architecture   = local.common.cpu_architecture
}
