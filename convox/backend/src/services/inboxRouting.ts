/**
 * Growth Phase 3C — shared-mailbox inbound routing + out-of-office auto-reply.
 *
 * Inbound email on a shared mailbox is assigned to the agent who owns the
 * matching lead/contact when the conversation is unassigned. If that agent
 * (or the workspace globally) has an active calendar block with OOO auto-reply
 * enabled, the customer gets one auto-reply with the agent's identity (shared
 * mailbox address, agent display name) and the optional backup contact.
 */
import type { Pool } from 'pg';
import { logger } from '../config/logger';
import { decryptCredentials } from '../utils/crypto';
import { sendEmailReply, type EmailChannelRow, type EmailInboundEvent } from './emailIngest';
import { getActiveBlocksForUser, type CalendarBlockRow } from './calendarBlocks';
import { resolveUserDisplayName } from './senderIdentity';
import { autoReplyBlockReason, mailboxAddresses, normalizeReplyEmail as normalizeEmail } from './replyGuards';

const OOO_THROTTLE_HOURS = 12;

/**
 * Route an inbound shared-mailbox email to the lead/contact owner if the
 * conversation is not already assigned. Returns the effective assignee id.
 */
export async function routeInboundEmailConversation(
  pg: Pool,
  event: Pick<EmailInboundEvent, 'accountId' | 'workspaceId' | 'conversationId' | 'fromEmail'>,
): Promise<{ assignedTo: string | null; routed: boolean }> {
  const fromEmail = normalizeEmail(event.fromEmail);
  if (!event.conversationId) return { assignedTo: null, routed: false };
  try {
    const { rows } = await pg.query<{ id: string; assigned_to: string | null; owner_id: string | null }>(
      `SELECT c.id, c.assigned_to,
              COALESCE(
                (SELECT l.owner_id FROM outreach_leads l
                 WHERE l.account_id = c.account_id
                   AND l.workspace_id IS NOT DISTINCT FROM c.workspace_id
                   AND l.owner_id IS NOT NULL
                   AND (
                     l.conversation_id = c.id
                     OR ($3::text <> '' AND lower(l.contact_email) = $3)
                   )
                 ORDER BY (l.conversation_id = c.id) DESC, l.updated_at DESC LIMIT 1),
                (SELECT ct.owner_id FROM contacts ct
                 WHERE ct.account_id = c.account_id
                   AND ct.workspace_id IS NOT DISTINCT FROM c.workspace_id
                   AND ct.owner_id IS NOT NULL
                   AND $3::text <> ''
                   AND lower(ct.email) = $3
                 ORDER BY ct.updated_at DESC LIMIT 1)
              ) AS owner_id
       FROM conversations c
       WHERE c.id = $1::uuid AND c.account_id = $2
       LIMIT 1`,
      [event.conversationId, event.accountId, fromEmail],
    );
    const row = rows[0];
    if (!row) return { assignedTo: null, routed: false };
    if (row.assigned_to) return { assignedTo: row.assigned_to, routed: false };
    if (!row.owner_id) return { assignedTo: null, routed: false };
    const updated = await pg.query<{ id: string }>(
      `UPDATE conversations SET assigned_to = $2::uuid, updated_at = NOW()
       WHERE id = $1::uuid AND account_id = $3 AND assigned_to IS NULL
       RETURNING id`,
      [row.id, row.owner_id, event.accountId],
    );
    return { assignedTo: row.owner_id, routed: Boolean(updated.rows[0]) };
  } catch (err) {
    logger.warn({ err, conversationId: event.conversationId }, 'Inbound email routing failed');
    return { assignedTo: null, routed: false };
  }
}

function formatReturnDate(block: CalendarBlockRow): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
      timeZone: block.timezone || 'UTC',
    }).format(new Date(block.end_at));
  } catch {
    return new Date(block.end_at).toISOString();
  }
}

function buildAutoReplyBody(block: CalendarBlockRow, agentName: string, backupName: string | null): string {
  const returnText = formatReturnDate(block);
  const template = block.auto_reply_message?.trim();
  if (template) {
    return template
      .replace(/\{\{\s*agent_name\s*\}\}/gi, agentName)
      .replace(/\{\{\s*return_date\s*\}\}/gi, returnText)
      .replace(/\{\{\s*backup_name\s*\}\}/gi, backupName || '');
  }
  return `Hi,\n\nThanks for your message. I'm currently out of the office${returnText ? ` until ${returnText}` : ''} and will reply when I'm back.${backupName ? `\n\nFor anything urgent, please contact ${backupName}.` : ''}\n\nYour message has been received and will be picked up as soon as possible.\n\nBest,\n${agentName}`;
}

export interface OooReplyResult {
  sent: boolean;
  blockId?: string;
  reason?: string;
}

/**
 * Send an out-of-office auto-reply once per conversation per 12h when the
 * assigned agent (or global workspace) has an active block with auto-reply
 * enabled. Never replies to automated senders, itself or its own mailbox.
 */
export async function handleOutOfOfficeAutoReply(
  pg: Pool,
  event: EmailInboundEvent,
): Promise<OooReplyResult> {
  const fromEmail = normalizeEmail(event.fromEmail);
  const earlyBlock = autoReplyBlockReason({
    fromEmail, subject: event.subject, autoSubmitted: event.autoSubmitted,
    precedence: event.precedence, autoResponseSuppress: event.autoResponseSuppress, listId: event.listId,
  });
  if (earlyBlock) return { sent: false, reason: earlyBlock };
  if (!event.conversationId || !event.channelId) return { sent: false, reason: 'missing-context' };
  try {
    const channelRes = await pg.query<EmailChannelRow>(
      `SELECT id, name, credentials, account_id, workspace_id, platform_metadata
       FROM channels WHERE id = $1::uuid AND account_id = $2 AND platform = 'email' LIMIT 1`,
      [event.channelId, event.accountId],
    );
    const channel = channelRes.rows[0];
    if (!channel) return { sent: false, reason: 'channel-not-found' };
    let mailboxEmail = '';
    let ownAddresses: string[] = [];
    try {
      const creds = decryptCredentials(channel.credentials) as Record<string, unknown>;
      ownAddresses = mailboxAddresses(creds);
      mailboxEmail = normalizeEmail(typeof creds.email === 'string' ? creds.email : '') || ownAddresses[0] || '';
    } catch { /* still continue; sender loop guard falls back to conversation throttle */ }
    const selfOrAutomated = autoReplyBlockReason({
      fromEmail, subject: event.subject, autoSubmitted: event.autoSubmitted,
      precedence: event.precedence, autoResponseSuppress: event.autoResponseSuppress,
      listId: event.listId, mailboxEmails: ownAddresses,
    });
    if (selfOrAutomated) return { sent: false, reason: selfOrAutomated };

    const convoRes = await pg.query<{
      id: string; external_id: string | null; subject: string | null; status: string;
      metadata: Record<string, unknown> | null; participant_data: Record<string, unknown> | null;
      assigned_to: string | null;
    }>(
      `SELECT id, external_id, subject, status, metadata, participant_data, assigned_to
       FROM conversations
       WHERE id = $1::uuid AND account_id = $2 AND workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
      [event.conversationId, event.accountId, event.workspaceId],
    );
    const convo = convoRes.rows[0];
    if (!convo) return { sent: false, reason: 'conversation-not-found' };
    if (convo.status === 'resolved') return { sent: false, reason: 'resolved' };
    const meta = (convo.metadata ?? {}) as Record<string, unknown>;
    const lastReplyAt = typeof meta.lastOooReplyAt === 'string' ? new Date(meta.lastOooReplyAt).getTime() : 0;
    if (lastReplyAt && Date.now() - lastReplyAt < OOO_THROTTLE_HOURS * 3_600_000) {
      return { sent: false, reason: 'throttled' };
    }
    // Throttle by recipient across separate conversations too. Without this,
    // a self-delivered auto-reply (or a new thread from the same sender) can
    // bypass the per-conversation timestamp and loop forever.
    const recipientThrottle = await pg.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE c.channel_id = $1::uuid AND c.account_id = $2
         AND m.direction = 'outbound'
         AND m.metadata->>'ooo' = 'true'
         AND lower(c.participant_data->>'email') = $3
         AND m.created_at > NOW() - ($4::int * INTERVAL '1 hour')`,
      [event.channelId, event.accountId, fromEmail, OOO_THROTTLE_HOURS],
    );
    if ((recipientThrottle.rows[0]?.count ?? 0) > 0) return { sent: false, reason: 'recipient-throttled' };

    let assignee = convo.assigned_to;
    if (!assignee) {
      const routed = await routeInboundEmailConversation(pg, event);
      assignee = routed.assignedTo;
    }
    const blocks = await getActiveBlocksForUser(pg, {
      accountId: event.accountId, workspaceId: event.workspaceId, userId: assignee, at: new Date(),
    });
    const block = blocks.find((b) => b.auto_reply_enabled === true);
    if (!block) return { sent: false, reason: 'no-active-block' };

    const agentName = (assignee ? await resolveUserDisplayName(pg, event.accountId, assignee) : null)
      || (block.user_id ? (block.user_name || null) : null)
      || 'The team';
    const backupName = block.backup_user_id
      ? (block.backup_user_name || await resolveUserDisplayName(pg, event.accountId, block.backup_user_id))
      : null;
    const body = buildAutoReplyBody(block, agentName, backupName);
    const baseSubject = (convo.subject || event.subject || 'Out of office').replace(/^\s*(?:re:\s*)+/i, '').trim();
    const subjectLine = `Auto: ${baseSubject || 'Your message'}`.slice(0, 500);

    const sent = await sendEmailReply(
      pg,
      channel,
      { id: convo.id, external_id: convo.external_id, subject: convo.subject },
      { to: fromEmail, body, subject: subjectLine, senderName: agentName, automated: true },
    );

    // Record the outbound auto-reply in the same Inbox thread (marked so
    // response-time metrics and reply balancing can ignore it).
    await pg.query(
      `INSERT INTO messages (conversation_id, direction, body, metadata, sender_data, workspace_id, delivered_at, external_id, created_at)
       VALUES ($1::uuid, 'outbound', $2, $3::jsonb, $4::jsonb, $5, NOW(), $6, NOW())`,
      [
        convo.id, body,
        JSON.stringify({ autoReply: true, ooo: true, oooBlockId: block.id, autoReplyAt: new Date().toISOString() }),
        JSON.stringify({ name: agentName, email: mailboxEmail || undefined, type: 'system' }),
        event.workspaceId, sent.gmailMessageId || null,
      ],
    ).catch(() => undefined);
    await pg.query(
      `UPDATE conversations SET
         metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb,
         last_message_at = NOW(), updated_at = NOW()
       WHERE id = $1::uuid`,
      [convo.id, JSON.stringify({ lastOooReplyAt: new Date().toISOString() })],
    ).catch(() => undefined);
    await pg.query(
      `INSERT INTO outreach_activities (account_id, workspace_id, type, detail, metadata)
       VALUES ($1, $2, 'ooo.replied', $3, $4::jsonb)`,
      [
        event.accountId, event.workspaceId,
        `Out-of-office auto-reply sent to ${fromEmail} (${block.title})`.slice(0, 500),
        JSON.stringify({
          conversationId: convo.id, blockId: block.id, blockKind: block.kind,
          assignee: assignee ?? null, agentName, backupName,
        }),
      ],
    ).catch(() => undefined);
    return { sent: true, blockId: block.id };
  } catch (err) {
    logger.warn({ err, conversationId: event.conversationId }, 'Out-of-office auto-reply failed');
    return { sent: false, reason: 'error' };
  }
}
