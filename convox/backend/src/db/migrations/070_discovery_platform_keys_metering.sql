-- 070: platform-managed discovery fallback metering + managed_discovery plan flag.
CREATE TABLE IF NOT EXISTS discovery_usage (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  provider VARCHAR(40) NOT NULL,
  source VARCHAR(20) NOT NULL, -- workspace | platform | server
  action VARCHAR(40) NOT NULL DEFAULT 'search',
  query_count INTEGER NOT NULL DEFAULT 1,
  results_count INTEGER NOT NULL DEFAULT 0,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_discovery_usage_scope
  ON discovery_usage (account_id, workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_discovery_usage_managed
  ON discovery_usage (account_id, workspace_id, source, created_at DESC)
  WHERE source IN ('platform', 'server');

-- Paid tiers include platform-managed discovery fallback by default; Starter
-- stays workspace-key or OpenStreetMap only. Per-workspace limits_override
-- can add/remove managed_discovery or override discoverySearches.
UPDATE enterprise_plans
SET limits = jsonb_set(
  COALESCE(limits, '{}'::jsonb),
  '{features}',
  (COALESCE(limits->'features', '[]'::jsonb) || '["managed_discovery"]'::jsonb),
  true
)
WHERE tier IN ('growth', 'business', 'unlimited')
  AND NOT (COALESCE(limits->'features', '[]'::jsonb) ? 'managed_discovery');
