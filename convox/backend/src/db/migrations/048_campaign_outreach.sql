-- 048: CSV campaign recipients + per-recipient delivery tracking.
-- Campaigns can upload a CSV of contacts (email/WhatsApp) and send without
-- creating clutter: outreach-only conversations carry metadata.outreach=true
-- and are hidden from the inbox until the recipient replies (inbound message).
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS recipients JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS campaign_recipients (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  campaign_id UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  account_id UUID NOT NULL,
  contact_id UUID,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  name VARCHAR(255),
  email VARCHAR(320),
  phone VARCHAR(60),
  address VARCHAR(320),
  status VARCHAR(20) NOT NULL DEFAULT 'pending', -- pending | sent | failed
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (campaign_id, address)
);
CREATE INDEX IF NOT EXISTS idx_campaign_recipients_campaign ON campaign_recipients(campaign_id, status);
