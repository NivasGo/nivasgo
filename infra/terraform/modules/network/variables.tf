variable "name" {
  description = "Name prefix for every resource, e.g. \"nivasgo-staging\"."
  type        = string
}

variable "vpc_cidr" {
  description = "VPC address range. A /16 leaves room for more subnets later."
  type        = string
  default     = "10.40.0.0/16"
}

variable "az_count" {
  description = "Availability zones to spread subnets over (2 is the minimum for an ALB and Multi-AZ RDS)."
  type        = number
  default     = 2
}

variable "nat_gateway_count" {
  description = "0 (lean default): no NAT; tasks get public IPs in the public subnets with inbound closed. 1 or az_count: tasks in private subnets behind NAT (billed per hour and per GB; see docs/ops/aws-cost-estimate.md)."
  type        = number
  default     = 0

  validation {
    condition     = var.nat_gateway_count >= 0 && var.nat_gateway_count <= var.az_count
    error_message = "Between 0 and az_count NAT gateways."
  }
}

variable "alb_ingress_ipv4_cidrs" {
  description = "IPv4 ranges allowed to reach the ALB on 443. Pass Cloudflare's published ranges (data.cloudflare_ip_ranges) so nobody can bypass the Cloudflare WAF by calling the origin directly."
  type        = list(string)
}
