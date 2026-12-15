-- 046: conversation metadata (widget options, transfer state) + widget polls.
-- Agent-activated widget capabilities (customer attachments, screen share)
-- live on conversations.metadata.widgetOptions; the public widget poll
-- endpoint reads them so visitor buttons appear only when an agent enables
-- them for that conversation.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;
