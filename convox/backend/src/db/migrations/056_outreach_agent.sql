-- 056: Growth / outreach agent (Phase 1).
-- Campaign lists, researched/qualified leads, editable 3-email sequences and
-- an activity feed. Leads link to CRM contacts + Inbox conversations; replies
-- detected by email ingest update the lead status and stop follow-ups.
CREATE TABLE IF NOT EXISTS outreach_campaigns (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  name VARCHAR(160) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'active', -- active | paused | archived
  channel_id UUID REFERENCES channels(id) ON DELETE SET NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_outreach_campaigns_scope ON outreach_campaigns(account_id, workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS outreach_leads (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  campaign_id UUID NOT NULL REFERENCES outreach_campaigns(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  company_name VARCHAR(255) NOT NULL,
  domain VARCHAR(255),
  website_url VARCHAR(500),
  contact_name VARCHAR(255),
  contact_title VARCHAR(255),
  contact_email VARCHAR(320),
  location VARCHAR(255),
  industry VARCHAR(120),
  source VARCHAR(80) NOT NULL DEFAULT 'import',
  source_ref VARCHAR(500),
  status VARCHAR(30) NOT NULL DEFAULT 'new',
  -- new | researching | qualified | rejected | approved | contacted | replied | unsubscribed
  score INTEGER,
  fit_reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  research JSONB NOT NULL DEFAULT '{}'::jsonb,
  research_error TEXT,
  is_hot BOOLEAN NOT NULL DEFAULT FALSE,
  approved_at TIMESTAMPTZ,
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  replied_at TIMESTAMPTZ,
  last_reply_at TIMESTAMPTZ,
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_outreach_leads_scope ON outreach_leads(account_id, workspace_id, status, last_activity_at DESC);
CREATE INDEX IF NOT EXISTS idx_outreach_leads_campaign ON outreach_leads(campaign_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_outreach_leads_email ON outreach_leads(account_id, lower(contact_email));
CREATE INDEX IF NOT EXISTS idx_outreach_leads_domain ON outreach_leads(account_id, lower(domain));
CREATE INDEX IF NOT EXISTS idx_outreach_leads_conversation ON outreach_leads(conversation_id);

CREATE TABLE IF NOT EXISTS outreach_drafts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  lead_id UUID NOT NULL REFERENCES outreach_leads(id) ON DELETE CASCADE,
  step INTEGER NOT NULL CHECK (step BETWEEN 1 AND 3),
  kind VARCHAR(30) NOT NULL DEFAULT 'email',
  subject VARCHAR(255) NOT NULL,
  body TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'draft', -- draft | approved | sent | skipped
  approved_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  provider_message_id VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (lead_id, step)
);
CREATE INDEX IF NOT EXISTS idx_outreach_drafts_lead ON outreach_drafts(lead_id, step);

CREATE TABLE IF NOT EXISTS outreach_activities (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  campaign_id UUID REFERENCES outreach_campaigns(id) ON DELETE SET NULL,
  lead_id UUID REFERENCES outreach_leads(id) ON DELETE SET NULL,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  type VARCHAR(60) NOT NULL,
  detail TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_outreach_activities_scope ON outreach_activities(account_id, workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_outreach_activities_lead ON outreach_activities(lead_id, created_at DESC);
