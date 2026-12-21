variable "env" {
  type = string
}

variable "instance_id" {
  type = string
}

variable "log_group_name" {
  description = "The box's container log group (postgres logs WAL-G archive failures there)."
  type        = string
}

variable "alarm_email" {
  description = "Address that receives the alarms. Set in the git-ignored tfvars; never committed."
  type        = string

  validation {
    condition     = can(regex("^[^@ ]+@[^@ ]+[.][^@ ]+$", var.alarm_email))
    error_message = "alarm_email must be an e-mail address."
  }
}

variable "disk_used_percent" {
  type    = number
  default = 80
}

variable "memory_used_percent" {
  type    = number
  default = 85
}

variable "cpu_credit_balance_min" {
  description = "Alarm when the CPU credit balance falls below this many credits."
  type        = number
  default     = 30
}
