-- 036: Mixpost-Enterprise parity from the 2026-12 parity audit.
-- Per-workspace limit overrides (their WorkspaceLimits): jsonb merged over
-- the plan-tier limits in enterprise_plans.limits (null = unlimited,
-- absent = inherit plan). AI credits grant: extra monthly AI credits
-- granted on top of the plan/override limit (their AICredits balance).
-- Trial end: explicit trial_ends_at so supers can end/extend trials
-- (previously computed as account_created_at + 14d with no override).
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS limits_override JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS ai_credits_grant INT NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ;
