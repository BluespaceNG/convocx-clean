-- 064: Growth bounce tracking. Hard bounce notifications mark the lead
-- bounced, invalidate email verification and add a suppression; soft bounces
-- are recorded without suppressing or stopping the sequence.
ALTER TABLE outreach_leads
  ADD COLUMN IF NOT EXISTS bounced_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS bounce_type VARCHAR(20),
  ADD COLUMN IF NOT EXISTS bounce_note TEXT;

CREATE INDEX IF NOT EXISTS idx_outreach_leads_bounced
  ON outreach_leads (account_id, workspace_id, bounced_at DESC)
  WHERE bounced_at IS NOT NULL;
