-- Rename legacy channel-inbox column to Portal naming (CON-472)
-- Idempotent across all provisioning histories (CON-848):
--   * legacy DB (chatwoot_inbox_id only)  -> rename to portal_inbox_id
--   * post-rename DB (portal_inbox_id)    -> no-op
--   * mid-rename DB (BOTH columns exist, e.g. staging seeded pre-rename and
--     later re-ran 004 which re-added portal_inbox_id) -> drop the legacy
--     column; portal_inbox_id is canonical and may already hold the value.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'channels' AND column_name = 'chatwoot_inbox_id'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'channels' AND column_name = 'portal_inbox_id'
  ) THEN
    ALTER TABLE channels RENAME COLUMN chatwoot_inbox_id TO portal_inbox_id;
  ELSIF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'channels' AND column_name = 'chatwoot_inbox_id'
  ) AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'channels' AND column_name = 'portal_inbox_id'
  ) THEN
    -- Both columns present: preserve any legacy value into the canonical column,
    -- then drop the stale one. RENAME would collide here (error 42701).
    UPDATE channels SET portal_inbox_id = chatwoot_inbox_id
      WHERE portal_inbox_id IS NULL AND chatwoot_inbox_id IS NOT NULL;
    ALTER TABLE channels DROP COLUMN chatwoot_inbox_id;
  END IF;
END $$;