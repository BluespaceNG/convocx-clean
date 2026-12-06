ALTER TABLE users
  ADD COLUMN IF NOT EXISTS verified BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS verification_token UUID;

CREATE INDEX IF NOT EXISTS idx_users_verification_token ON users(verification_token);
