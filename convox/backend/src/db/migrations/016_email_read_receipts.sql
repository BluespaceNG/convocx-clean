-- ConvoCX CON-840 — read receipts (FR-2.3) + Gmail thread/message cursors.
--  * conversations.last_read_at — last time an agent read the thread (drives
--    unread counts + read-receipt metadata for the P1-T6 inbox UI).
--  * messages.read_at — per-message read state for read receipts.
-- Idempotent: ADD COLUMN IF NOT EXISTS + trigger guards.

ALTER TABLE conversations ADD COLUMN IF NOT EXISTS last_read_at TIMESTAMPTZ;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_conversations_last_read_at ON conversations(last_read_at);
CREATE INDEX IF NOT EXISTS idx_messages_read_at ON messages(read_at);