-- 063: Outreach email verification status + manual LinkedIn touch logging
-- Stores the last verification result for a lead's business email. DNS MX
-- checks are performed on demand (no paid provider required) and status is
-- cleared whenever the email changes.
ALTER TABLE outreach_leads
  ADD COLUMN IF NOT EXISTS email_status VARCHAR(20),
  ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS email_status_note TEXT;
CREATE INDEX IF NOT EXISTS idx_outreach_leads_email_status
  ON outreach_leads (account_id, workspace_id, email_status);
