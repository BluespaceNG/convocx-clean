-- 054: Business phone / call logging, recordings, transcripts, AI summaries,
-- QA scorecards/reviews and AI customer memories.

CREATE TABLE IF NOT EXISTS phone_numbers (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  provider VARCHAR(30) NOT NULL DEFAULT 'twilio',
  phone_number VARCHAR(50) NOT NULL,
  friendly_name VARCHAR(160),
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  forwarding_to VARCHAR(50),
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_phone_numbers_scope ON phone_numbers(account_id, workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_phone_numbers_number ON phone_numbers(phone_number);

CREATE TABLE IF NOT EXISTS calls (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  phone_number_id UUID REFERENCES phone_numbers(id) ON DELETE SET NULL,
  provider VARCHAR(30) NOT NULL DEFAULT 'twilio',
  provider_call_id VARCHAR(160),
  direction VARCHAR(20) NOT NULL DEFAULT 'inbound',
  from_number VARCHAR(50),
  to_number VARCHAR(50),
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  agent_id UUID REFERENCES users(id) ON DELETE SET NULL,
  queue_name VARCHAR(120),
  status VARCHAR(30) NOT NULL DEFAULT 'ringing',
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  answered_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  duration_seconds INT NOT NULL DEFAULT 0,
  talk_seconds INT NOT NULL DEFAULT 0,
  voicemail BOOLEAN NOT NULL DEFAULT FALSE,
  recording_available BOOLEAN NOT NULL DEFAULT FALSE,
  disposition VARCHAR(80),
  notes TEXT,
  transferred_to VARCHAR(80),
  transfer_mode VARCHAR(20),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_calls_provider_call
  ON calls(provider, provider_call_id) WHERE provider_call_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_calls_scope ON calls(account_id, workspace_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_calls_contact ON calls(contact_id);
CREATE INDEX IF NOT EXISTS idx_calls_agent ON calls(agent_id);

CREATE TABLE IF NOT EXISTS call_recordings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  call_id UUID NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  provider VARCHAR(30) NOT NULL DEFAULT 'twilio',
  provider_recording_id VARCHAR(160),
  storage_key TEXT,
  url TEXT,
  mime_type VARCHAR(80) NOT NULL DEFAULT 'audio/mpeg',
  duration_seconds INT,
  file_size BIGINT,
  consent_recorded BOOLEAN NOT NULL DEFAULT TRUE,
  status VARCHAR(20) NOT NULL DEFAULT 'ready',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_call_recordings_provider
  ON call_recordings(provider, provider_recording_id) WHERE provider_recording_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_call_recordings_call ON call_recordings(call_id);

CREATE TABLE IF NOT EXISTS call_transcripts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  call_id UUID NOT NULL UNIQUE REFERENCES calls(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'ready',
  language VARCHAR(20) NOT NULL DEFAULT 'en',
  transcript TEXT,
  segments JSONB NOT NULL DEFAULT '[]'::jsonb,
  provider VARCHAR(40) NOT NULL DEFAULT 'manual',
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_call_transcripts_scope ON call_transcripts(account_id, workspace_id);

CREATE TABLE IF NOT EXISTS call_summaries (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  call_id UUID NOT NULL UNIQUE REFERENCES calls(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  summary TEXT NOT NULL,
  outcome VARCHAR(80),
  sentiment VARCHAR(30),
  next_steps JSONB NOT NULL DEFAULT '[]'::jsonb,
  follow_up_task_id UUID REFERENCES crm_tasks(id) ON DELETE SET NULL,
  model VARCHAR(120),
  mode VARCHAR(20) NOT NULL DEFAULT 'rules',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_call_summaries_scope ON call_summaries(account_id, workspace_id);

CREATE TABLE IF NOT EXISTS qa_scorecards (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  name VARCHAR(160) NOT NULL,
  description TEXT,
  criteria JSONB NOT NULL DEFAULT '[]'::jsonb,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_qa_scorecards_scope ON qa_scorecards(account_id, workspace_id, active);

CREATE TABLE IF NOT EXISTS qa_reviews (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  call_id UUID NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  scorecard_id UUID REFERENCES qa_scorecards(id) ON DELETE SET NULL,
  reviewer_id UUID REFERENCES users(id) ON DELETE SET NULL,
  scores JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_score NUMERIC(5,2),
  status VARCHAR(20) NOT NULL DEFAULT 'completed',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_qa_reviews_call ON qa_reviews(call_id);
CREATE INDEX IF NOT EXISTS idx_qa_reviews_scope ON qa_reviews(account_id, workspace_id, status);

CREATE TABLE IF NOT EXISTS ai_memories (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  contact_id UUID REFERENCES contacts(id) ON DELETE CASCADE,
  company_id UUID REFERENCES companies(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  call_id UUID REFERENCES calls(id) ON DELETE SET NULL,
  source VARCHAR(30) NOT NULL DEFAULT 'manual',
  source_id VARCHAR(160),
  kind VARCHAR(30) NOT NULL DEFAULT 'fact',
  content TEXT NOT NULL,
  confidence NUMERIC(4,3) NOT NULL DEFAULT 0.800,
  content_hash VARCHAR(64) NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_memories_scope ON ai_memories(account_id, workspace_id, active, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_memories_contact ON ai_memories(contact_id, active);
CREATE INDEX IF NOT EXISTS idx_ai_memories_company ON ai_memories(company_id, active);
CREATE INDEX IF NOT EXISTS idx_ai_memories_hash ON ai_memories(account_id, COALESCE(workspace_id::text, ''), COALESCE(contact_id::text, ''), content_hash);
