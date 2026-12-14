-- 038: Assigned team (department) on conversations — routing to a shared
-- inbox team, sets from Conversation Actions in the inbox.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS team_id UUID REFERENCES teams(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_conversations_team ON conversations(team_id);
