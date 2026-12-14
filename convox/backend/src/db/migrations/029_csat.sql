-- 029: CSAT survey responses (Chatwoot CSAT parity).
CREATE TABLE IF NOT EXISTS csat_responses (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  account_id UUID,
  workspace_id UUID,
  rating INT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  feedback TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (conversation_id)
);
CREATE INDEX IF NOT EXISTS idx_csat_account ON csat_responses(account_id);
CREATE INDEX IF NOT EXISTS idx_csat_workspace ON csat_responses(workspace_id);
