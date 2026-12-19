-- 065: API token rotation + optional expiry.
-- Tokens may now carry expires_at (NULL = no expiry). Auth middleware rejects
-- expired tokens; rotation revokes the old token and issues a replacement with
-- rotated_from pointing at its predecessor.
ALTER TABLE api_tokens
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rotated_from UUID REFERENCES api_tokens(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_api_tokens_expires
  ON api_tokens (expires_at)
  WHERE revoked_at IS NULL AND expires_at IS NOT NULL;
