-- 052: AI token-mode usage ledger (per-call token/credit telemetry).
CREATE TABLE IF NOT EXISTS ai_usage_ledger (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    account_id UUID REFERENCES accounts(id) ON DELETE CASCADE,
    workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
    feature VARCHAR(80) NOT NULL,
    mode VARCHAR(20) NOT NULL DEFAULT 'token',
    provider VARCHAR(40) NOT NULL DEFAULT 'openai',
    model VARCHAR(120),
    prompt_tokens INT NOT NULL DEFAULT 0,
    completion_tokens INT NOT NULL DEFAULT 0,
    total_tokens INT NOT NULL DEFAULT 0,
    credits_used INT NOT NULL DEFAULT 0,
    success BOOLEAN NOT NULL DEFAULT TRUE,
    error TEXT,
    latency_ms INT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_ledger_scope ON ai_usage_ledger(account_id, workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_usage_ledger_feature ON ai_usage_ledger(feature);
