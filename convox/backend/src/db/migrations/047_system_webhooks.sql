-- 047: app-level (system) webhooks live in outgoing_webhooks with
-- account_id IS NULL. The original table declared account_id NOT NULL,
-- so every Admin Console "Create webhook" insert failed. Make it nullable
-- so system webhooks can exist alongside workspace webhooks.
ALTER TABLE outgoing_webhooks ALTER COLUMN account_id DROP NOT NULL;
