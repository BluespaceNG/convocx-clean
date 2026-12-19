-- 066: Growth multi-mailbox rotation + warm-up.
-- Campaigns can send through multiple connected mailboxes. Each mailbox has
-- an optional warm-up ramp (daily cap grows over time) and drafts record the
-- mailbox that actually sent them for rotation/analytics and warm-up caps.
CREATE TABLE IF NOT EXISTS outreach_campaign_mailboxes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  campaign_id UUID NOT NULL REFERENCES outreach_campaigns(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  warmup_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  warmup_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  warmup_start_limit INTEGER NOT NULL DEFAULT 5,
  warmup_step INTEGER NOT NULL DEFAULT 5,
  warmup_max INTEGER NOT NULL DEFAULT 30,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (campaign_id, channel_id)
);
CREATE INDEX IF NOT EXISTS idx_outreach_campaign_mailboxes_campaign
  ON outreach_campaign_mailboxes (campaign_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_outreach_campaign_mailboxes_channel
  ON outreach_campaign_mailboxes (channel_id);

-- Backfill existing single-mailbox campaigns.
INSERT INTO outreach_campaign_mailboxes (campaign_id, account_id, workspace_id, channel_id)
SELECT id, account_id, workspace_id, channel_id
FROM outreach_campaigns
WHERE channel_id IS NOT NULL
ON CONFLICT (campaign_id, channel_id) DO NOTHING;

ALTER TABLE outreach_drafts
  ADD COLUMN IF NOT EXISTS channel_id UUID REFERENCES channels(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_outreach_drafts_channel_sent
  ON outreach_drafts (channel_id, sent_at DESC)
  WHERE status = 'sent' AND channel_id IS NOT NULL;
