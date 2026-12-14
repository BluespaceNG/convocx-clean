/**
 * Default-workspace provisioning.
 *
 * Root cause of a class of 500s (labels/contacts/workspace-settings on
 * fresh accounts): registration created the account + user but never a
 * `workspaces` row, so `auth.workspaceId` (COALESCE of user/account
 * workspace_id) was NULL and every NOT-NULL workspace_id insert failed.
 *
 * ensureDefaultWorkspace: adopt the account's earliest workspaces row if
 * one exists, else create it; backfill accounts.workspace_id. Safe to
 * call inside an open transaction (uses the caller's client).
 */
import type { Pool, PoolClient } from 'pg';

type Queryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

export async function ensureDefaultWorkspace(
  db: Queryable,
  accountId: string,
  accountName: string,
): Promise<string> {
  const existing = await db.query<{ id: string }>(
    'SELECT id FROM workspaces WHERE account_id = $1 ORDER BY created_at ASC LIMIT 1',
    [accountId],
  );
  if (existing.rows[0]) {
    const wsId = existing.rows[0].id;
    await db.query(
      'UPDATE accounts SET workspace_id = $2 WHERE id = $1 AND workspace_id IS NULL',
      [accountId, wsId],
    );
    return wsId;
  }
  const created = await db.query<{ id: string }>(
    `INSERT INTO workspaces (name, account_id) VALUES ($1, $2) RETURNING id`,
    [accountName.slice(0, 160), accountId],
  );
  const wsId = created.rows[0].id;
  await db.query('UPDATE accounts SET workspace_id = $2 WHERE id = $1', [accountId, wsId]);
  return wsId;
}
