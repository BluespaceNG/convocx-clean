-- 035: AI credits metering.
-- One counter row per workspace per calendar month; each AI-assist call
-- (suggest / summarise / autocomplete) consumes 1 credit, checked against
-- the plan's aiCredits limit (enterprise_plans.limits, null = unlimited).
-- Mirrors Mixpost Enterprise's AICredits resource, adapted to the inbox:
-- credits renew monthly with the calendar month, not the billing cycle.
CREATE TABLE IF NOT EXISTS ai_credit_usage (
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    month VARCHAR(7) NOT NULL,             -- YYYY-MM (UTC)
    credits_used INT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (workspace_id, month)
);
