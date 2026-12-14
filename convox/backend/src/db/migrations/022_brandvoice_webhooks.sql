-- 022_brandvoice_webhooks.sql — workspace settings KV (brand voice, AI
-- behaviour) + outgoing webhooks (AllPost-parity) with a deliveries log.

CREATE TABLE IF NOT EXISTS workspace_settings (
  workspace_id UUID NOT NULL,
  key VARCHAR(100) NOT NULL,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (workspace_id, key)
);

CREATE TABLE IF NOT EXISTS outgoing_webhooks (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL,
  workspace_id UUID,
  name VARCHAR(160) NOT NULL,
  url TEXT NOT NULL,
  method VARCHAR(10) NOT NULL DEFAULT 'POST',
  content_type VARCHAR(60) NOT NULL DEFAULT 'application/json',
  max_attempts INT NOT NULL DEFAULT 3,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  secret TEXT,
  events TEXT[] NOT NULL DEFAULT '{}',
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS outgoing_webhooks_ws_idx ON outgoing_webhooks (workspace_id, active);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  webhook_id UUID REFERENCES outgoing_webhooks(id) ON DELETE CASCADE,
  event VARCHAR(60) NOT NULL,
  payload TEXT,
  status VARCHAR(20) NOT NULL, -- delivered | failed
  response_code INT,
  error TEXT,
  attempt INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS webhook_deliveries_webhook_idx ON webhook_deliveries (webhook_id, created_at DESC);
