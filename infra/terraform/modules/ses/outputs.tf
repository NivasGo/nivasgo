output "identity_arn" {
  description = "The only identity the instance role may send as."
  value       = aws_sesv2_email_identity.this.arn
}

output "configuration_set_name" {
  description = "SES_CONFIGURATION_SET: emails sent with it report their delivery events."
  value       = aws_sesv2_configuration_set.this.configuration_set_name
}

output "configuration_set_arn" {
  description = "The box may send with this configuration set."
  value       = aws_sesv2_configuration_set.this.arn
}

output "events_topic_arn" {
  description = "SES_SNS_TOPIC_ARNS: the only topic /webhooks/ses accepts."
  value       = aws_sns_topic.events.arn
}
