-- 067: Growth campaign A/B subject tests for Email 1.
ALTER TABLE outreach_campaigns
  ADD COLUMN IF NOT EXISTS ab_test_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS ab_subject_b VARCHAR(250),
  ADD COLUMN IF NOT EXISTS ab_split_percent INTEGER NOT NULL DEFAULT 50;

ALTER TABLE outreach_leads
  ADD COLUMN IF NOT EXISTS ab_variant VARCHAR(1);

ALTER TABLE outreach_drafts
  ADD COLUMN IF NOT EXISTS ab_subject_a VARCHAR(250);

CREATE INDEX IF NOT EXISTS idx_outreach_leads_ab_variant
  ON outreach_leads (account_id, workspace_id, ab_variant)
  WHERE ab_variant IS NOT NULL;
