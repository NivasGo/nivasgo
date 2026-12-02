output "vpc_id" {
  value = aws_vpc.this.id
}

output "public_subnet_ids" {
  value = aws_subnet.public[*].id
}

output "private_subnet_ids" {
  value = aws_subnet.private[*].id
}

output "security_group_ids" {
  description = "Security group ids by role: alb, api, web (web + admin), worker (worker, jobs, migrate), db."
  value = {
    alb    = aws_security_group.alb.id
    api    = aws_security_group.api.id
    web    = aws_security_group.web.id
    worker = aws_security_group.worker.id
    clamav = aws_security_group.clamav.id
    db     = aws_security_group.db.id
  }
}
