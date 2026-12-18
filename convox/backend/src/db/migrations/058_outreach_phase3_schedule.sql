-- 058: Growth Agent Phase 3A — follow-up scheduling, calendar + send windows.
-- Campaigns gain a timezone, allowed weekday send window and auto follow-up
-- delay. Drafts gain a scheduled_at timestamp (worker sends due approved
-- drafts), schedule error/lock bookkeeping so overlapping workers are safe.
ALTER TABLE outreach_campaigns
  ADD COLUMN IF NOT EXISTS timezone VARCHAR(64) NOT NULL DEFAULT 'UTC',
  ADD COLUMN IF NOT EXISTS send_window_start VARCHAR(5) NOT NULL DEFAULT '09:00',
  ADD COLUMN IF NOT EXISTS send_window_end VARCHAR(5) NOT NULL DEFAULT '17:00',
  ADD COLUMN IF NOT EXISTS send_days INTEGER[] NOT NULL DEFAULT ARRAY[1,2,3,4,5],
  ADD COLUMN IF NOT EXISTS follow_up_delay_days INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS auto_followups BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE outreach_drafts
  ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS scheduled_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS schedule_error TEXT,
  ADD COLUMN IF NOT EXISTS schedule_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS schedule_lock_until TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_outreach_drafts_scheduled
  ON outreach_drafts (scheduled_at)
  WHERE status = 'approved' AND scheduled_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_outreach_drafts_scheduled_lead
  ON outreach_drafts (lead_id, step)
  WHERE scheduled_at IS NOT NULL;
