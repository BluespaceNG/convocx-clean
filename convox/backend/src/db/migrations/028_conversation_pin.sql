-- 028: conversation pinning (Chatwoot "pin to top" parity).
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS is_pinned BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS idx_conversations_pinned ON conversations(account_id, is_pinned);
