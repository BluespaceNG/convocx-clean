-- 030: backfill default workspaces for accounts created before
-- registration provisioned one (fresh accounts had workspace_id NULL,
-- which 500'd every NOT-NULL workspace_id insert: labels, contacts…).
-- 1. Adopt an existing workspaces row for accounts that have one.
UPDATE accounts a SET workspace_id = w.id
FROM workspaces w
WHERE a.workspace_id IS NULL AND w.account_id = a.id
  AND w.id = (SELECT id FROM workspaces WHERE account_id = a.id ORDER BY created_at ASC LIMIT 1);
-- 2. Create a default workspace for the remaining accounts.
INSERT INTO workspaces (name, account_id)
SELECT a.name, a.id FROM accounts a
WHERE a.workspace_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM workspaces w WHERE w.account_id = a.id);
-- 3. Point those accounts at their workspace.
UPDATE accounts a SET workspace_id = w.id
FROM workspaces w
WHERE a.workspace_id IS NULL AND w.account_id = a.id;
-- 4. Users inherit their account's workspace when they have none.
UPDATE users u SET workspace_id = a.workspace_id
FROM accounts a
WHERE u.workspace_id IS NULL AND u.account_id = a.id AND a.workspace_id IS NOT NULL;
