-- 023_workspace_avatar.sql — workspace avatar for the workspace settings
-- Details card. Stored as a data URL (resized client-side to 256px before
-- upload, ~<200KB) so no object storage is required yet.

ALTER TABLE accounts ADD COLUMN IF NOT EXISTS avatar_url TEXT;
