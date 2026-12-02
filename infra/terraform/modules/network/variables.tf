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
  description = "NAT gateways: 1 (staging; cheaper, but egress depends on one AZ) or az_count (production; one per AZ). Each NAT gateway is billed per hour plus per GB processed."
  type        = number
  default     = 1

  validation {
    condition     = var.nat_gateway_count >= 1
    error_message = "At least one NAT gateway is needed: private tasks reach ECR, Secrets Manager and the SMS/WhatsApp/payment providers through it."
  }
}

variable "alb_ingress_ipv4_cidrs" {
  description = "IPv4 ranges allowed to reach the ALB on 443. Pass Cloudflare's published ranges (data.cloudflare_ip_ranges) so nobody can bypass the Cloudflare WAF by calling the origin directly."
  type        = list(string)
}
