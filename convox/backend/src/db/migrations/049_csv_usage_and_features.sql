-- 049: CSV import metering + plan features for CSV import and voice calling.
CREATE TABLE IF NOT EXISTS csv_import_usage (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL,
  workspace_id UUID,
  row_count INT NOT NULL DEFAULT 0,
  imported_count INT NOT NULL DEFAULT 0,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_csv_import_usage_ws ON csv_import_usage(workspace_id, created_at DESC);

UPDATE enterprise_plans
SET limits = jsonb_set(limits, '{features}',
  COALESCE((SELECT jsonb_agg(DISTINCT e) FROM (
    SELECT jsonb_array_elements_text(COALESCE(limits->'features', '[]'::jsonb)) AS e
    UNION ALL SELECT 'csv_import'
    UNION ALL SELECT 'voice_calls'
  ) s), '[]'::jsonb))
WHERE tier IN ('growth', 'business', 'unlimited')
  AND limits IS NOT NULL
  AND limits ? 'features'
  AND NOT (COALESCE(limits->'features', '[]'::jsonb) @> '["csv_import", "voice_calls"]'::jsonb);
