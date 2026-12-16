/**
 * Website widget "continue by email" transfer.
 *
 * Sends the full public conversation transcript to the customer's email and,
 * when the workspace has a connected email channel (Gmail OAuth or custom
 * IMAP/SMTP), opens a new email conversation/ticket on that channel linked to
 * the same CRM contact so replies continue in the unified inbox.
 */
import type { Pool } from 'pg';
import type { RedisClientType } from 'redis';
import nodemailer from 'nodemailer';
import { logger } from '../config/logger';
import { sendEmailReply } from './emailIngest';
import { decryptCredentials } from '../utils/crypto';

interface TranscriptMessageRow {
  direction: string;
  body: string | null;
  created_at: string;
  sender_data: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
}

interface EmailChannelRow {
  id: string;
  name: string;
  credentials: Record<string, unknown>;
  account_id: string;
  workspace_id: string | null;
}

export interface WidgetEmailTicketInput {
  conversationId: string;
  accountId: string;
  workspaceId: string | null;
  email: string;
  name?: string;
  contactId?: string | null;
  contactName?: string | null;
}

export interface WidgetEmailTicketResult {
  emailSent: boolean;
  emailTicketCreated: boolean;
  ticketId: string | null;
  ticketChannelId: string | null;
  ticketSubject: string | null;
  transcriptBody: string;
}

function formatStamp(value: unknown): string {
  const date = new Date(String(value ?? ''));
  if (Number.isNaN(date.getTime())) return '';
  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

function attachmentNames(metadata: Record<string, unknown> | null): string[] {
  const list = metadata?.attachments;
  if (!Array.isArray(list)) return [];
  return list
    .map((a) => (a && typeof a === 'object' ? String((a as { name?: unknown }).name ?? '').trim() : ''))
    .filter(Boolean);
}

export function buildWidgetTranscript(
  messages: TranscriptMessageRow[],
  opts: { workspaceName: string; customerName?: string | null },
): string {
  const customerLabel = opts.customerName?.trim() || 'Customer';
  const lines: string[] = [];
  for (const m of messages) {
    const stamp = formatStamp(m.created_at);
    const senderData = (m.sender_data ?? {}) as { name?: unknown };
    const senderName = typeof senderData.name === 'string' && senderData.name.trim()
      ? senderData.name.trim()
      : '';
    const label = m.direction === 'inbound'
      ? customerLabel
      : (senderName && senderName !== 'You' ? senderName : opts.workspaceName);
    const names = attachmentNames(m.metadata);
    const body = String(m.body ?? '').trim();
    const attachmentLine = names.length ? `[Attachment: ${names.join(', ')}]` : '';
    const text = [body, attachmentLine].filter(Boolean).join('\n');
    if (!text) continue;
    lines.push(`[${stamp}] ${label}:\n${text}`);
  }
  return lines.join('\n\n');
}

function buildEmailBody(opts: {
  workspaceName: string;
  recipientName?: string | null;
  transcript: string;
}): string {
  const greeting = opts.recipientName?.trim() ? `Hi ${opts.recipientName.trim()},` : 'Hi,';
  const transcript = opts.transcript.trim() || '(No messages were exchanged yet.)';
  return `${greeting}

Your chat with ${opts.workspaceName} has been moved to email so you can continue the conversation here. Below is the full conversation so far.

--- Conversation transcript ---
${transcript}
---

Reply to this email to continue. Your reply will reach our team in this same thread.

— ${opts.workspaceName}`;
}

async function sendViaPlatformSmtp(email: string, subject: string, body: string): Promise<boolean> {
  if (!process.env.SMTP_HOST) return false;
  try {
    const port = Number(process.env.SMTP_PORT ?? 587);
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      requireTLS: port !== 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD ?? '' } : undefined,
      connectionTimeout: 10_000,
    });
    await transporter.sendMail({
      from: process.env.MAIL_FROM || 'AllPost x ConvoCX <no-reply@convocx.com>',
      to: email,
      subject,
      text: body,
    });
    return true;
  } catch (err) {
    logger.warn({ err }, 'Widget transfer email failed via platform SMTP');
    return false;
  }
}

export async function transferWidgetToEmailTicket(
  pg: Pool,
  redis: RedisClientType | undefined,
  input: WidgetEmailTicketInput,
): Promise<WidgetEmailTicketResult> {
  const email = input.email.trim().toLowerCase();
  const result: WidgetEmailTicketResult = {
    emailSent: false,
    emailTicketCreated: false,
    ticketId: null,
    ticketChannelId: null,
    ticketSubject: null,
    transcriptBody: '',
  };

  let workspaceName = 'our team';
  try {
    const ws = await pg.query<{ name: string; channel_name: string | null }>(
      `SELECT a.name, ch.name AS channel_name
       FROM conversations c
       JOIN accounts a ON a.id = c.account_id
       LEFT JOIN channels ch ON ch.id = c.channel_id
       WHERE c.id = $1 LIMIT 1`,
      [input.conversationId],
    );
    if (ws.rows[0]?.name?.trim()) workspaceName = ws.rows[0].name.trim();
    else if (ws.rows[0]?.channel_name?.trim()) workspaceName = ws.rows[0].channel_name.trim();
  } catch { /* fallback workspace label */ }

  const subject = `Your conversation with ${workspaceName}`.slice(0, 500);
  const msgs = await pg.query<TranscriptMessageRow>(
    `SELECT direction, body, created_at, sender_data, metadata
     FROM messages
     WHERE conversation_id = $1 AND COALESCE(is_private, false) = false
     ORDER BY created_at ASC, id ASC`,
    [input.conversationId],
  ).catch(() => ({ rows: [] as TranscriptMessageRow[] }));
  const transcript = buildWidgetTranscript(msgs.rows, {
    workspaceName,
    customerName: input.name || input.contactName || null,
  });
  const emailBody = buildEmailBody({
    workspaceName,
    recipientName: input.name || input.contactName || null,
    transcript,
  });
  result.transcriptBody = emailBody;
  result.ticketSubject = subject;

  // Prefer the workspace's connected email channel so the customer's reply
  // threads straight back into a live inbox ticket.
  let channel: EmailChannelRow | null = null;
  try {
    const ch = await pg.query<EmailChannelRow>(
      `SELECT id, name, credentials, account_id, workspace_id
       FROM channels
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
         AND platform = 'email' AND is_active = true
         AND COALESCE((platform_metadata->>'borrowed')::boolean, false) = false
         AND COALESCE(connection_status, 'connected') <> 'unauthorized'
       ORDER BY created_at ASC LIMIT 1`,
      [input.accountId, input.workspaceId],
    );
    channel = ch.rows[0] ?? null;
  } catch (err) {
    logger.warn({ err, conversationId: input.conversationId }, 'Email channel lookup failed for widget transfer');
  }

  if (channel) {
    const recipientName = (input.name || input.contactName || email).trim();
    const participant = {
      name: recipientName,
      email,
      transferFromConversationId: input.conversationId,
      source: 'email-transfer',
    };
    let newConversationId: string | null = null;
    try {
      const created = await pg.query<{ id: string }>(
        `INSERT INTO conversations (
           channel_id, external_id, subject, status, priority,
           participant_data, last_message_at, account_id, workspace_id, metadata
         ) VALUES ($1, NULL, $2, 'open', 'normal', $3, NOW(), $4, $5, $6)
         RETURNING id`,
        [
          channel.id,
          subject,
          JSON.stringify(participant),
          input.accountId,
          input.workspaceId,
          JSON.stringify({ emailTransfer: true, transferredFromConversationId: input.conversationId }),
        ],
      );
      newConversationId = created.rows[0].id;
      const sent = await sendEmailReply(
        pg as never,
        channel as never,
        { id: newConversationId, external_id: null, subject: null },
        { to: email, body: emailBody, subject },
      );
      let creds: Record<string, string> = {};
      try {
        creds = decryptCredentials(channel.credentials) as Record<string, string>;
      } catch { /* decryption handled by sendEmailReply */ }
      const threadKey = creds.refreshToken
        ? sent.gmailThreadId
        : Buffer.from(sent.gmailMessageId || `transfer-${newConversationId}`).toString('base64url').slice(0, 120);
      const messageMeta = {
        messageId: sent.gmailMessageId,
        threadId: threadKey,
        emailTransfer: true,
        transcript: true,
        to: email,
        subject,
        transferredFromConversationId: input.conversationId,
      };
      await pg.query(
        `UPDATE conversations
         SET external_id = $2,
             metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb,
             updated_at = NOW()
         WHERE id = $1`,
        [newConversationId, threadKey, JSON.stringify({ threadId: threadKey, transferredFromConversationId: input.conversationId })],
      );
      const inserted = await pg.query<{ id: string }>(
        `INSERT INTO messages (
           conversation_id, external_id, direction, body, html_body,
           metadata, sender_data, workspace_id, delivered_at, created_at
         ) VALUES ($1, $2, 'outbound', $3, NULL, $4, $5, $6, NOW(), NOW())
         RETURNING id`,
        [
          newConversationId,
          sent.gmailMessageId || null,
          emailBody,
          JSON.stringify(messageMeta),
          JSON.stringify({ name: workspaceName, email: creds.email || '', type: 'agent' }),
          input.workspaceId,
        ],
      );
      if (input.contactId) {
        await pg.query(
          `INSERT INTO contact_identities (contact_id, channel_id, source_id, provider)
           VALUES ($1, $2, $3, 'email')
           ON CONFLICT (channel_id, source_id) DO UPDATE
             SET contact_id = EXCLUDED.contact_id, provider = 'email'`,
          [input.contactId, channel.id, email],
        ).catch((err) => logger.warn({ err }, 'Email transfer contact identity link failed'));
      }
      result.emailSent = true;
      result.emailTicketCreated = true;
      result.ticketId = newConversationId;
      result.ticketChannelId = channel.id;
      if (redis) {
        const nowIso = new Date().toISOString();
        const conversationEvent = JSON.stringify({
          type: 'conversation_updated',
          conversation: {
            id: newConversationId,
            channel_id: channel.id,
            channel_name: channel.name,
            channel_platform: 'email',
            subject,
            status: 'open',
            priority: 'normal',
            participant_data: participant,
            last_message_preview: emailBody.replace(/\s+/g, ' ').slice(0, 120),
            last_message_at: nowIso,
            created_at: nowIso,
            updated_at: nowIso,
            account_id: input.accountId,
            workspace_id: input.workspaceId,
          },
        });
        const messageEvent = JSON.stringify({
          type: 'new_message',
          message: {
            id: inserted.rows[0].id,
            conversation_id: newConversationId,
            external_id: sent.gmailMessageId || null,
            direction: 'outbound',
            body: emailBody,
            metadata: messageMeta,
            sender_data: { name: workspaceName, email: creds.email || '', type: 'agent' },
            delivered_at: nowIso,
            created_at: nowIso,
          },
        });
        await Promise.all([
          redis.publish(`conversation:${newConversationId}:updates`, conversationEvent),
          redis.publish(`conversation:${newConversationId}:messages`, messageEvent),
          redis.publish(`account:${input.accountId}:updates`, conversationEvent),
        ].map((p) => p.catch((e) => logger.warn({ err: e }, 'Email transfer Redis publish failed'))));
      }
    } catch (err) {
      logger.warn({ err, conversationId: input.conversationId }, 'Email channel ticket/send failed — trying platform SMTP');
      if (newConversationId) {
        await pg.query('DELETE FROM conversations WHERE id = $1', [newConversationId]).catch(() => undefined);
      }
    }
  }

  if (!result.emailSent) {
    result.emailSent = await sendViaPlatformSmtp(email, subject, emailBody);
  }
  return result;
}
