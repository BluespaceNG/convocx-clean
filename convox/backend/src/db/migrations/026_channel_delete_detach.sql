-- Mixpost parity: deleting a social account removes the account row; its
-- conversations/messages stay (history is never destroyed). ConvoCX channels
-- previously CASCADE-deleted conversations on channel delete — detach
-- instead so history survives like Mixpost.
ALTER TABLE conversations DROP CONSTRAINT IF EXISTS conversations_channel_id_fkey;
ALTER TABLE conversations
  ADD CONSTRAINT conversations_channel_id_fkey
  FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE SET NULL;
