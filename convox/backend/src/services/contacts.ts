import type { Pool } from 'pg';
import { logger } from '../config/logger';

/**
 * Unified contacts (Chatwoot Contact+ContactInbox parity, LibreDesk ResolveContact parity).
 * Learn-only from both codebases — no code copied. One person across channels:
 * contacts hold the person; contact_identities link each (channel, source_id).
 * Resolution order: explicit identity → email → phone → name; else create.
 * Conversations are NOT rewritten on merge (history stays); the contact view
 * aggregates across identities.
 */

export interface ContactRow {
  id: string;
  account_id: string | null;
  workspace_id: string;
  name: string;
  email: string | null;
  phone: string | null;
  avatar_url: string | null;
  additional_attributes?: Record<string, unknown>;
  custom_attributes: Record<string, unknown>;
}

export interface ContactIdentity {
  channelId: string | null;
  sourceId: string;
  provider: string;
}

export function identityOfConversation(convo: {
  channel_id?: string | null;
  platform?: string | null;
  channel_platform?: string | null;
  participant_data?: Record<string, unknown> | null;
  external_id?: string | null;
}): ContactIdentity | null {
  const p = (convo.participant_data ?? {}) as Record<string, unknown>;
  const provider = String(convo.platform ?? convo.channel_platform ?? '');
  const sourceId =
    (typeof p.providerId === 'string' && p.providerId) ||
    (typeof p.senderId === 'string' && p.senderId) ||
    (typeof p.phone === 'string' && p.phone) ||
    (typeof p.email === 'string' && p.email) ||
    String(convo.external_id ?? '');
  if (!sourceId) return null;
  return { channelId: convo.channel_id ?? null, sourceId, provider };
}

function personOf(participant: Record<string, unknown>): { name: string; email: string | null; phone: string | null } {
  const email = typeof participant.email === 'string' && participant.email.includes('@') ? participant.email.toLowerCase() : null;
  const phone = typeof participant.phone === 'string' && participant.phone ? participant.phone : null;
  const name = typeof participant.name === 'string' && participant.name
    ? participant.name
    : email ?? phone ?? 'Unknown contact';
  return { name, email, phone };
}

export async function resolveContactForConversation(
  pg: Pool,
  accountId: string,
  workspaceId: string | null,
  conversationId: string,
): Promise<ContactRow | null> {
  const convo = await pg.query<{
    channel_id: string | null;
    external_id: string | null;
    participant_data: Record<string, unknown> | null;
    channel_platform: string | null;
  }>(
    `SELECT c.channel_id, c.external_id, c.participant_data, ch.platform AS channel_platform
     FROM conversations c LEFT JOIN channels ch ON ch.id = c.channel_id
     WHERE c.id = $1 LIMIT 1`,
    [conversationId],
  );
  const row = convo.rows[0];
  if (!row) return null;
  const participant = (row.participant_data ?? {}) as Record<string, unknown>;
  const identity = identityOfConversation({
    channel_id: row.channel_id,
    channel_platform: row.channel_platform,
    participant_data: participant,
    external_id: row.external_id,
  });

  // 1. Explicit identity already linked.
  if (identity) {
    const linked = await pg.query<ContactRow>(
      `SELECT ct.* FROM contacts ct
       JOIN contact_identities ci ON ci.contact_id = ct.id
       WHERE (ct.workspace_id IS NOT DISTINCT FROM $4::uuid OR ct.account_id = $1) AND ci.channel_id IS NOT DISTINCT FROM $2 AND ci.source_id = $3
       LIMIT 1`,
      [accountId, identity.channelId, identity.sourceId, workspaceId],
    );
    if (linked.rows[0]) return linked.rows[0];
  }

  // 2/3. Email then phone match.
  const person = personOf(participant);
  if (person.email) {
    const byEmail = await pg.query<ContactRow>(
      'SELECT * FROM contacts WHERE (account_id = $1 OR (account_id IS NULL AND workspace_id IS NOT DISTINCT FROM $3::uuid)) AND LOWER(email) = $2 LIMIT 1',
      [accountId, person.email, workspaceId],
    );
    if (byEmail.rows[0]) {
      await linkIdentity(pg, byEmail.rows[0].id, identity);
      return byEmail.rows[0];
    }
  }
  if (person.phone) {
    const digits = person.phone.replace(/\D/g, '');
    const byPhone = digits
      ? await pg.query<ContactRow>(
          `SELECT * FROM contacts
           WHERE (account_id = $1 OR (account_id IS NULL AND workspace_id IS NOT DISTINCT FROM $3::uuid))
             AND regexp_replace(COALESCE(phone, ''), '\\D', '', 'g') = $2
           LIMIT 1`,
          [accountId, digits, workspaceId],
        )
      : { rows: [] as ContactRow[] };
    if (byPhone.rows[0]) {
      await linkIdentity(pg, byPhone.rows[0].id, identity);
      return byPhone.rows[0];
    }
  }

  // 4. Create (workspace falls back: convo -> account -> earliest workspace row).
  const convoWs = await pg.query<{ workspace_id: string | null }>(
    'SELECT workspace_id FROM conversations WHERE id = $1', [conversationId],
  );
  let wsId = workspaceId ?? convoWs.rows[0]?.workspace_id ?? null;
  if (!wsId) {
    const accWs = await pg.query<{ workspace_id: string | null }>(
      'SELECT workspace_id FROM accounts WHERE id = $1', [accountId],
    );
    wsId = accWs.rows[0]?.workspace_id ?? null;
  }
  if (!wsId) {
    const anyWs = await pg.query<{ id: string }>(
      'SELECT id FROM workspaces WHERE account_id = $1 ORDER BY created_at ASC LIMIT 1', [accountId],
    );
    wsId = anyWs.rows[0]?.id ?? null;
  }
  if (!wsId) return null;
  const created = await pg.query<ContactRow>(
    `INSERT INTO contacts (account_id, workspace_id, name, email, phone)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [accountId, wsId, person.name.slice(0, 255), person.email, person.phone],
  );
  const contact = created.rows[0];
  await linkIdentity(pg, contact.id, identity);
  return contact;
}

async function linkIdentity(pg: Pool, contactId: string, identity: ContactIdentity | null): Promise<void> {
  if (!identity || !identity.channelId) return;
  try {
    await pg.query(
      `INSERT INTO contact_identities (contact_id, channel_id, source_id, provider)
       VALUES ($1, $2, $3, $4) ON CONFLICT (channel_id, source_id) DO NOTHING`,
      [contactId, identity.channelId, identity.sourceId, identity.provider],
    );
  } catch (err) {
    logger.warn({ err, contactId }, 'Failed to link contact identity');
  }
}

/** Manual merge: move all identities from source contact to target, delete source. */
export async function mergeContacts(pg: Pool, accountId: string, workspaceId: string | null, targetId: string, sourceId: string): Promise<ContactRow | null> {
  if (targetId === sourceId) return null;
  const target = await pg.query<ContactRow>('SELECT * FROM contacts WHERE id = $1 AND (workspace_id IS NOT DISTINCT FROM $3::uuid OR account_id = $2)', [targetId, accountId, workspaceId]);
  const source = await pg.query<ContactRow>('SELECT * FROM contacts WHERE id = $1 AND (workspace_id IS NOT DISTINCT FROM $3::uuid OR account_id = $2)', [sourceId, accountId, workspaceId]);
  if (!target.rows[0] || !source.rows[0]) return null;
  await pg.query('UPDATE contact_identities SET contact_id = $1 WHERE contact_id = $2', [targetId, sourceId]);
  await pg.query('UPDATE contact_notes SET contact_id = $1 WHERE contact_id = $2', [targetId, sourceId]);
  await pg.query('UPDATE crm_tasks SET contact_id = $1 WHERE contact_id = $2', [targetId, sourceId]);
  await pg.query('UPDATE calls SET contact_id = $1 WHERE contact_id = $2', [targetId, sourceId]);
  // Fill blanks on target from source.
  const s = source.rows[0];
  await pg.query(
    `UPDATE contacts SET name = CASE WHEN name = '' OR name = 'Unknown contact' THEN $2 ELSE name END,
      email = COALESCE(email, $3), phone = COALESCE(phone, $4), avatar_url = COALESCE(avatar_url, $5),
      updated_at = NOW() WHERE id = $1`,
    [targetId, s.name, s.email, s.phone, s.avatar_url],
  );
  await pg.query('DELETE FROM contacts WHERE id = $1', [sourceId]);
  const updated = await pg.query<ContactRow>('SELECT * FROM contacts WHERE id = $1', [targetId]);
  return updated.rows[0] ?? null;
}
