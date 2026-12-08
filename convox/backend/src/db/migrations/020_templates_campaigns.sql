-- 020_templates_campaigns.sql — workspace message templates (email / SMS /
-- WhatsApp-outside-24h / canned replies) and broadcast campaigns with
-- segments (label-based groups).

CREATE TABLE IF NOT EXISTS message_templates (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL,
  workspace_id UUID,
  platform VARCHAR(20) NOT NULL DEFAULT 'inline', -- inline | email | sms | whatsapp
  category VARCHAR(60) NOT NULL DEFAULT 'General',
  name VARCHAR(160) NOT NULL,
  subject VARCHAR(255),
  body TEXT NOT NULL,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS message_templates_account_idx ON message_templates (account_id, workspace_id, category);

CREATE TABLE IF NOT EXISTS campaigns (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL,
  workspace_id UUID,
  name VARCHAR(160) NOT NULL,
  channel_id UUID REFERENCES channels(id) ON DELETE SET NULL,
  template_id UUID REFERENCES message_templates(id) ON DELETE SET NULL,
  segment_label_id UUID REFERENCES labels(id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'draft', -- draft | sent | failed
  total INT NOT NULL DEFAULT 0,
  sent INT NOT NULL DEFAULT 0,
  failed INT NOT NULL DEFAULT 0,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS campaigns_account_idx ON campaigns (account_id, workspace_id, created_at DESC);
