ALTER TABLE conversations ADD COLUMN IF NOT EXISTS is_archived BOOLEAN DEFAULT FALSE;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS is_starred BOOLEAN DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_conversations_is_archived ON conversations(is_archived);
CREATE INDEX IF NOT EXISTS idx_conversations_is_starred ON conversations(is_starred);
CREATE INDEX IF NOT EXISTS idx_conversations_archived_starred ON conversations(account_id, is_archived, is_starred);
