output "hostnames" {
  value = var.hostnames
}

output "urls" {
  value = { for k, h in var.hostnames : k => "https://${h}" }
}
