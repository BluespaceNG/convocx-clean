-- 045_workspace_integrations.sql — per-workspace integration connections.
--
-- Integrations used to be ONE global platform_settings config shared by every
-- workspace (one webhook URL, one deliveries log, super-admin only). A shop's
-- Shopify/WooCommerce/Paystack belongs to ONE workspace, so connections are
-- now per-account: credentials encrypted at rest, a per-connection webhook
-- token in the ingest URL, and events stamped with account + connection +
-- the matched ConvoCX contact (identity linking by email/phone).
--
-- Plan gate: the 'integrations' feature is appended to stored plan features
-- for growth/business/unlimited (built-in defaults in code carry it too);
-- starter workspaces get FEATURE_NOT_INCLUDED on connect.

CREATE TABLE IF NOT EXISTS workspace_integrations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  provider VARCHAR(40) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'connected',
  credentials JSONB NOT NULL DEFAULT '{}'::jsonb,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  webhook_token UUID NOT NULL DEFAULT uuid_generate_v4(),
  connected_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, provider)
);
CREATE INDEX IF NOT EXISTS idx_ws_integrations_account ON workspace_integrations(account_id);
CREATE INDEX IF NOT EXISTS idx_ws_integrations_token ON workspace_integrations(webhook_token);

ALTER TABLE integration_events ADD COLUMN IF NOT EXISTS account_id UUID;
ALTER TABLE integration_events ADD COLUMN IF NOT EXISTS connection_id UUID;
ALTER TABLE integration_events ADD COLUMN IF NOT EXISTS contact_id UUID;
ALTER TABLE integration_events ADD COLUMN IF NOT EXISTS event_type VARCHAR(80);
CREATE INDEX IF NOT EXISTS idx_integration_events_account ON integration_events(account_id, created_at DESC);

-- Backfill the plan feature on stored tier rows (absent rows use code defaults).
UPDATE enterprise_plans
SET limits = jsonb_set(limits, '{features}',
  to_jsonb(ARRAY(
    SELECT DISTINCT e FROM (
      SELECT jsonb_array_elements_text(COALESCE(limits->'features', '[]'::jsonb)) AS e
      UNION ALL SELECT 'integrations'
    ) s)))
WHERE tier IN ('growth', 'business', 'unlimited')
  AND limits IS NOT NULL
  AND (limits->'features') IS NOT NULL
  AND NOT (COALESCE(limits->'features', '[]'::jsonb) @> '"integrations"'::jsonb);
