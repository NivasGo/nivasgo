output "identity_arn" {
  description = "The only identity the instance role may send as."
  value       = aws_sesv2_email_identity.this.arn
}
