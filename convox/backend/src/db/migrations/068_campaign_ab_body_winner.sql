-- 068: A/B Email 1 body variant + winner selection.
ALTER TABLE outreach_campaigns
  ADD COLUMN IF NOT EXISTS ab_body_b TEXT,
  ADD COLUMN IF NOT EXISTS ab_winner VARCHAR(1);
