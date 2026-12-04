variable "name" {
  description = "Container and service name (api, worker, web, admin, job-cleanup, migrate...)."
  type        = string
}

variable "family" {
  description = "Task definition family, e.g. nivasgo-staging-api."
  type        = string
}

variable "image" {
  description = "Full image reference (ECR repository URL and immutable tag)."
  type        = string
}

variable "cpu" {
  description = "Fargate vCPU units (1024 = 1 vCPU)."
  type        = number
}

variable "memory" {
  description = "Fargate memory in MiB."
  type        = number
}

variable "cpu_architecture" {
  description = "X86_64 or ARM64 (ARM64/Graviton is ~20% cheaper; images must then be built for linux/arm64)."
  type        = string
  default     = "X86_64"
}

variable "command" {
  description = "Command overriding the image CMD; null keeps the image's."
  type        = list(string)
  default     = null
}

variable "user" {
  description = "Non-root user the container runs as."
  type        = string
}

variable "port" {
  description = "Container port, or null for tasks that serve no traffic."
  type        = number
  default     = null
}

variable "readonly_root_filesystem" {
  description = "Read-only root filesystem; /tmp is always a writable task-local volume."
  type        = bool
  default     = true
}

variable "environment" {
  description = "Plain, non-secret, non-configurable environment (e.g. XDG_CACHE_HOME). Settings go in ssm_parameters, secrets in secrets."
  type        = map(string)
  default     = {}
}

variable "secrets" {
  description = "Environment variable name => Secrets Manager or SSM parameter ARN, injected by ECS at task start."
  type        = map(string)
  default     = {}
}

variable "execution_role_arn" {
  type = string
}

variable "task_role_arn" {
  description = "IAM role the container's code acts as, or null for none (ClamAV needs no AWS access)."
  type        = string
  default     = null
}

variable "log_group_name" {
  type = string
}

variable "region" {
  type = string
}

variable "create_service" {
  description = "false for task definitions run on demand or on a schedule (jobs, migrate)."
  type        = bool
  default     = true
}

variable "cluster_arn" {
  type    = string
  default = null
}

variable "desired_count" {
  description = "Initial task count. Later changes come from autoscaling or `aws ecs update-service` (Terraform ignores drift)."
  type        = number
  default     = 1
}

variable "subnet_ids" {
  type    = list(string)
  default = []
}

variable "security_group_ids" {
  type    = list(string)
  default = []
}

variable "target_group_arn" {
  description = "ALB target group, or null."
  type        = string
  default     = null
}

variable "service_registry_arn" {
  description = "Cloud Map service for private DNS (api.<namespace>), or null."
  type        = string
  default     = null
}

variable "autoscaling" {
  description = "Target-tracking autoscaling on average CPU, or null for a fixed count."
  type = object({
    min_capacity       = number
    max_capacity       = number
    cpu_target_percent = number
  })
  default = null
}

variable "stop_timeout" {
  description = "Seconds between SIGTERM and SIGKILL (lets requests and the outbox loop finish)."
  type        = number
  default     = 30
}

variable "assign_public_ip" {
  description = "Give the task a public IP (lean network profile without NAT; its security groups still accept nothing from the internet)."
  type        = bool
  default     = false
}

variable "sidecars" {
  description = <<-EOT
    Extra containers in the same task (they share its network: localhost). Each one is a complete ECS
    container definition object (name, image, essential, user, environment, logConfiguration, ...). The task
    cpu/memory must cover the main container and every sidecar.
  EOT
  type        = list(any)
  default     = []
}
