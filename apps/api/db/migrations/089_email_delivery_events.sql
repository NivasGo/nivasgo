-- SES event publishing (configuration set -> SNS -> /webhooks/ses): each email outbox row keeps the furthest SES
-- event for its message, so "sent" (SES accepted it) and "delivered" (the receiving server took it) differ.
ALTER TABLE notifications_outbox
    ADD COLUMN delivery_event text
        CHECK (delivery_event IN ('Send', 'DeliveryDelay', 'Delivery', 'Complaint', 'Bounce', 'Reject',
                                  'RenderingFailure')),
    ADD COLUMN delivery_event_at timestamptz;

CREATE INDEX outbox_provider_message ON notifications_outbox (provider_message_id)
    WHERE provider_message_id IS NOT NULL;
