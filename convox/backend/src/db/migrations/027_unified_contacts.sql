-- Unified contacts (Chatwoot Contact + ContactInbox parity, learn-only).
-- 013 already owns contacts/contact_channels (workspace-scoped, updated_at
-- trigger). This migration only adds what the unified-contact feature needs
-- on top: account link, additional_attributes, notes, macros, is_private.

ALTER TABLE contacts ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS additional_attributes JSONB NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS idx_contacts_account ON contacts(account_id);
CREATE INDEX IF NOT EXISTS idx_contacts_account_email ON contacts(account_id, email) WHERE email IS NOT NULL AND email <> '';
CREATE INDEX IF NOT EXISTS idx_contacts_account_phone ON contacts(account_id, phone) WHERE phone IS NOT NULL AND phone <> '';

-- contact_identities: account-scoped alias over 013's contact_channels.
-- Kept as the canonical identity table for the new API; rows mirror
-- contact_channels so both readers agree.
CREATE TABLE IF NOT EXISTS contact_identities (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  channel_id UUID REFERENCES channels(id) ON DELETE SET NULL,
  source_id VARCHAR(255) NOT NULL,
  provider VARCHAR(50) NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (channel_id, source_id)
);
CREATE INDEX IF NOT EXISTS idx_contact_identities_contact ON contact_identities(contact_id);

-- Private notes live on messages (LibreDesk parity: is_private flag).
ALTER TABLE messages ADD COLUMN IF NOT EXISTS is_private BOOLEAN NOT NULL DEFAULT FALSE;

-- Macros: saved reply + action bundle applied in one click (Chatwoot/LibreDesk parity).
CREATE TABLE IF NOT EXISTS macros (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE CASCADE,
  name VARCHAR(200) NOT NULL,
  reply_body TEXT NOT NULL DEFAULT '',
  actions JSONB NOT NULL DEFAULT '[]',
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_macros_account ON macros(account_id);

-- Contact notes timeline (Chatwoot ContactNotes parity).
CREATE TABLE IF NOT EXISTS contact_notes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  author_id UUID REFERENCES users(id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_contact_notes_contact ON contact_notes(contact_id);
