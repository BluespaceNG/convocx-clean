-- 043: inbound automation rules (route messages by content/tone/channel
-- to a team, agent, label, priority, or resolve). Evaluated post-ingest
-- by services/automation.ts; conditions/actions are jsonb for flexibility.
CREATE TABLE IF NOT EXISTS automation_rules (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    workspace_id UUID REFERENCES workspaces(id) ON DELETE CASCADE,
    name VARCHAR(160) NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT true,
    channel_id UUID REFERENCES channels(id) ON DELETE SET NULL,
    conditions JSONB NOT NULL DEFAULT '{}'::jsonb,  -- {keywords:[], tone:null|'negative'|'positive'|'neutral'}
    actions JSONB NOT NULL DEFAULT '[]'::jsonb,     -- [{type:'assign_team'|'assign_user'|'add_label'|'set_priority'|'resolve', ...}]
    hits INT NOT NULL DEFAULT 0,
    last_matched_at TIMESTAMPTZ,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_automation_rules_ws ON automation_rules(workspace_id, enabled);
