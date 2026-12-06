-- Add account_id to conversations for direct multi-tenant scoping
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_conversations_account_id ON conversations(account_id);
