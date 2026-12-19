# SES event publishing: every email sent with the configuration set (SES_CONFIGURATION_SET) reports Send, Delivery,
# Bounce, Complaint, Reject, DeliveryDelay and RenderingFailure to an SNS topic in ses_region. The app subscribes
# https://<domain>/api/webhooks/ses (infra task ses-events-subscribe, after the app knows SES_SNS_TOPIC_ARNS) and
# stores each event on the email's outbox row. Events carry recipient addresses: the topic stays in ses_region
# (India, ADR 0030) and only SES in this account may publish to it.

data "aws_caller_identity" "current" {}

locals {
  events_name = "nivasgo-${replace(var.domain, ".", "-")}-ses-events"
}

resource "aws_sesv2_configuration_set" "this" {
  region                 = var.ses_region
  configuration_set_name = local.events_name

  delivery_options {
    tls_policy = "REQUIRE"
  }
}

resource "aws_sns_topic" "events" {
  region = var.ses_region
  name   = local.events_name
}

data "aws_iam_policy_document" "events" {
  statement {
    sid       = "SesPublishesOnlyFromThisAccount"
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.events.arn]
    principals {
      type        = "Service"
      identifiers = ["ses.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [data.aws_caller_identity.current.account_id]
    }
  }
}

resource "aws_sns_topic_policy" "events" {
  region = var.ses_region
  arn    = aws_sns_topic.events.arn
  policy = data.aws_iam_policy_document.events.json
}

resource "aws_sesv2_configuration_set_event_destination" "sns" {
  region                 = var.ses_region
  configuration_set_name = aws_sesv2_configuration_set.this.configuration_set_name
  event_destination_name = "sns"

  event_destination {
    enabled = true
    matching_event_types = [
      "SEND", "DELIVERY", "BOUNCE", "COMPLAINT", "REJECT", "DELIVERY_DELAY", "RENDERING_FAILURE",
    ]
    sns_destination {
      topic_arn = aws_sns_topic.events.arn
    }
  }

  depends_on = [aws_sns_topic_policy.events]
}
