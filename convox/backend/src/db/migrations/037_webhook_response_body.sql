-- 037: store the receiver's response body (truncated) per delivery attempt
-- so the deliveries viewer can show payload/response like Mixpost's
-- WebhookDeliveries detail pane.
ALTER TABLE webhook_deliveries ADD COLUMN IF NOT EXISTS response_body TEXT;
