/** Shared active-workspace-member check used by meetings, calendar blocks and reassignment. */
import type { Db } from './conversations';

export async function isActiveWorkspaceUser(
  pg: Db,
  accountId: string,
  workspaceId: string | null,
  userId: string,
): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(userId)) return false;
  try {
    const { rows } = await pg.query<{ id: string }>(
      `SELECT u.id FROM users u JOIN accounts a ON a.id = u.account_id
       WHERE u.id = $3::uuid AND u.account_id = $1
         AND COALESCE(u.status, 'active') = 'active'
         AND (
           $2::uuid IS NULL
           OR a.workspace_id IS NOT DISTINCT FROM $2::uuid
           OR u.workspace_id IS NOT DISTINCT FROM $2::uuid
           OR EXISTS (
             SELECT 1 FROM workspace_members wm
             WHERE wm.user_id = u.id AND wm.workspace_id = $2::uuid AND wm.status = 'active'
           )
         )
       LIMIT 1`,
      [accountId, workspaceId, userId],
    );
    return rows.length > 0;
  } catch {
    return false;
  }
}
