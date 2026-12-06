-- Channel status tracking and Portal integration
-- Tracks connection status, links Portal inboxes, and scopes channels to accounts

ALTER TABLE channels ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE channels ADD COLUMN IF NOT EXISTS connection_status VARCHAR(20) NOT NULL DEFAULT 'disconnected';
ALTER TABLE channels ADD COLUMN IF NOT EXISTS portal_inbox_id INTEGER;
ALTER TABLE channels ADD COLUMN IF NOT EXISTS connection_error TEXT;
ALTER TABLE channels ADD COLUMN IF NOT EXISTS last_connected_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_channels_account_id ON channels(account_id);
CREATE INDEX IF NOT EXISTS idx_channels_connection_status ON channels(connection_status);
