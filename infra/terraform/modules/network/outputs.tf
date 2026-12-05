output "vpc_id" {
  value = aws_vpc.this.id
}

output "public_subnet_ids" {
  value = aws_subnet.public[*].id
}

output "private_subnet_ids" {
  value = aws_subnet.private[*].id
}

output "task_subnet_ids" {
  description = "Where ECS tasks run: public subnets without NAT (lean), private subnets with NAT."
  value       = var.nat_gateway_count == 0 ? aws_subnet.public[*].id : aws_subnet.private[*].id
}

output "task_public_ip" {
  description = "Whether ECS tasks get a public IP (true without NAT: they need it to reach ECR, Secrets Manager and providers)."
  value       = var.nat_gateway_count == 0
}

output "security_group_ids" {
  description = "Security group ids by role: alb, api, web (web + admin), worker (worker with its ClamAV sidecar, jobs, migrate), db."
  value = {
    alb    = aws_security_group.alb.id
    api    = aws_security_group.api.id
    web    = aws_security_group.web.id
    worker = aws_security_group.worker.id
    db     = aws_security_group.db.id
  }
}
