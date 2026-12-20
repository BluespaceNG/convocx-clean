-- 071: soft-bounce tracking + automatic pause after repeated transient bounces.
ALTER TABLE outreach_leads
  ADD COLUMN IF NOT EXISTS soft_bounce_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_soft_bounce_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS bounce_paused_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_outreach_leads_bounce_paused
  ON outreach_leads (account_id, workspace_id, bounce_paused_at)
  WHERE bounce_paused_at IS NOT NULL;
