-- 069: A/B follow-up variant overrides + automatic winner toggle, and
-- background Listclean batch-clean jobs.
ALTER TABLE outreach_campaigns
  ADD COLUMN IF NOT EXISTS ab_auto_winner BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS ab_followup_subject_b VARCHAR(250),
  ADD COLUMN IF NOT EXISTS ab_followup_body_b TEXT,
  ADD COLUMN IF NOT EXISTS ab_followup2_subject_b VARCHAR(250),
  ADD COLUMN IF NOT EXISTS ab_followup2_body_b TEXT;

CREATE TABLE IF NOT EXISTS outreach_provider_jobs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  provider VARCHAR(40) NOT NULL DEFAULT 'listclean',
  kind VARCHAR(40) NOT NULL DEFAULT 'bulk_clean',
  campaign_id UUID REFERENCES outreach_campaigns(id) ON DELETE SET NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'submitted', -- submitted | processing | completed | failed
  external_id VARCHAR(120),
  email_count INTEGER NOT NULL DEFAULT 0,
  lead_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  emails JSONB NOT NULL DEFAULT '[]'::jsonb,
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_outreach_provider_jobs_scope
  ON outreach_provider_jobs (account_id, workspace_id, created_at DESC);
