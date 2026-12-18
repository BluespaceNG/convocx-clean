/**
 * Shared-mailbox agent identity.
 *
 * The email channel stays one shared mailbox address (e.g.
 * team@allpost.co); outbound messages use that address as From but show the
 * assigned agent's display name (`"Agent Name" <team@allpost.co>`). Resolving
 * the name from the live assignment means it changes automatically when a
 * supervisor reassigns the customer/conversation to another agent.
 */
import type { Db } from './conversations';

/** Build `"Display Name" <mailbox@domain>` with basic header-injection guards. */
export function formatSenderAddress(name: string | null | undefined, email: string): string {
  const cleanName = String(name ?? '').replace(/[\r\n"<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  const cleanEmail = String(email ?? '').trim();
  if (!cleanName || !cleanEmail) return cleanEmail;
  return `"${cleanName}" <${cleanEmail}>`;
}

export async function resolveUserDisplayName(
  pg: Db,
  accountId: string,
  userId: string | null | undefined,
): Promise<string | null> {
  if (!userId || !/^[0-9a-f-]{36}$/i.test(userId)) return null;
  try {
    const { rows } = await pg.query<{ display_name: string | null; email: string | null }>(
      'SELECT display_name, email FROM users WHERE id = $1::uuid AND account_id = $2 LIMIT 1',
      [userId, accountId],
    );
    const name = (rows[0]?.display_name || '').trim() || (rows[0]?.email || '').trim();
    return name || null;
  } catch {
    return null;
  }
}

/**
 * Resolve the agent display name for a conversation:
 *   conversation assignee -> lead owner -> contact owner (via lead) -> contact
 *   owner matched by participant email.
 */
export async function resolveConversationSenderName(
  pg: Db,
  opts: { accountId: string; conversationId: string },
): Promise<string | null> {
  if (!/^[0-9a-f-]{36}$/i.test(opts.conversationId)) return null;
  try {
    const { rows } = await pg.query<{ sender_name: string | null }>(
      `SELECT COALESCE(
         (SELECT NULLIF(BTRIM(u.display_name), '')
          FROM users u
          WHERE u.id = c.assigned_to AND u.account_id = c.account_id),
         (SELECT NULLIF(BTRIM(u.display_name), '')
          FROM outreach_leads l JOIN users u ON u.id = l.owner_id
          WHERE l.conversation_id = c.id AND l.account_id = c.account_id AND l.owner_id IS NOT NULL
          ORDER BY l.updated_at DESC LIMIT 1),
         (SELECT NULLIF(BTRIM(u.display_name), '')
          FROM outreach_leads l JOIN contacts ct ON ct.id = l.contact_id JOIN users u ON u.id = ct.owner_id
          WHERE l.conversation_id = c.id AND l.account_id = c.account_id AND ct.owner_id IS NOT NULL
          ORDER BY l.updated_at DESC LIMIT 1),
         (SELECT NULLIF(BTRIM(u.display_name), '')
          FROM contacts ct JOIN users u ON u.id = ct.owner_id
          WHERE ct.account_id = c.account_id
            AND ct.workspace_id IS NOT DISTINCT FROM c.workspace_id
            AND ct.owner_id IS NOT NULL
            AND lower(ct.email) = lower(COALESCE(c.participant_data->>'email', ''))
          ORDER BY ct.updated_at DESC LIMIT 1)
       ) AS sender_name
       FROM conversations c
       WHERE c.id = $1::uuid AND c.account_id = $2
       LIMIT 1`,
      [opts.conversationId, opts.accountId],
    );
    const name = (rows[0]?.sender_name ?? '').trim();
    return name || null;
  } catch {
    return null;
  }
}
