/**
 * Per-channel out-of-hours auto-replies.
 *
 * Fires (fire-and-forget) after inbound ingest when ALL hold:
 *  - the channel has platform_metadata.autoReply.enabled with a message
 *  - office hours are configured for the workspace and `now` is outside them
 *  - no auto-reply was already sent on this conversation in the last 4h
 * The reply goes out through the channel's real send path (WhatsApp,
 * Telegram, Messenger/Instagram, email) or is stored locally (website).
 * Messages are stamped metadata.autoReply = true so response-time /
 * needs-reply accounting excludes them (see officeHours.ts).
 */
import type { Pool } from 'pg';
import type { RedisClientType } from 'redis';
import { logger } from '../config/logger';
import { decryptCredentials } from '../utils/crypto';
import { getOfficeHours, officeHoursState } from './officeHours';

export interface AutoReplyContext {
  conversationId: string;
  accountId: string;
  workspaceId: string | null;
  channelId: string | null;
}

interface ChannelRow {
  id: string;
  name: string;
  platform: string;
  credentials: Record<string, unknown>;
  platform_metadata: Record<string, unknown> | null;
  account_id: string;
  workspace_id: string | null;
}

async function deliverAutoReply(
  pg: Pool,
  channel: ChannelRow,
  conversation: { id: string; external_id: string | null; subject: string | null; participant_data: Record<string, unknown> },
  message: string,
): Promise<boolean> {
  const pd = (conversation.participant_data ?? {}) as Record<string, unknown>;
  const platform = channel.platform;
  try {
    if (platform === 'whatsapp') {
      const to = String(pd.phone ?? pd.providerId ?? pd.external_id ?? String(conversation.external_id ?? '').split(':').pop() ?? '');
      if (!to || to === 'undefined') return false;
      const { sendWhatsAppReply } = await import('./whatsappIngest');
      const reply = await sendWhatsAppReply(
        pg,
        { id: channel.id, name: channel.name, credentials: channel.credentials, account_id: channel.account_id, workspace_id: channel.workspace_id, created_by: null },
        { id: conversation.id },
        { to, body: message },
      );
      return !reply.error;
    }
    if (platform === 'telegram') {
      const chatId = String(pd.external_id ?? pd.providerId ?? String(conversation.external_id ?? '').replace(/^telegram:/, ''));
      if (!chatId || chatId === 'telegram:') return false;
      const creds = decryptCredentials(channel.credentials ?? {}) as Record<string, string>;
      const token = typeof creds.botToken === 'string' ? creds.botToken.trim() : '';
      if (!token) return false;
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: message }),
      });
      return res.ok;
    }
    if (platform === 'facebook' || platform === 'instagram') {
      const creds = decryptCredentials(channel.credentials ?? {}) as Record<string, string>;
      const token = creds.pageAccessToken ?? creds.accessToken ?? '';
      const recipientId = String(conversation.external_id ?? '').split(':')[2] ?? '';
      if (!token || !recipientId) return false;
      const { sendMessengerMessage, sendInstagramMessage } = await import('./metaGraph');
      if (platform === 'facebook') {
        const r = await sendMessengerMessage(token, recipientId, message);
        return !r.error;
      }
      const meta = (channel.platform_metadata ?? {}) as Record<string, unknown>;
      const pageId = String(meta.instagramAccountId ?? meta.pageId ?? '');
      if (!pageId) return false;
      const standalone = creds.instagramLogin === 'true' || creds.connectionMethod === 'instagram_login';
      const r = await sendInstagramMessage(pageId, token, recipientId, message, { standalone });
      return !r.error;
    }
    if (platform === 'email') {
      const to = typeof pd.email === 'string' ? pd.email : '';
      if (!to) return false;
      const { sendEmailReply } = await import('./emailIngest');
      await sendEmailReply(
        pg,
        channel as never,
        { id: conversation.id, external_id: conversation.external_id, subject: conversation.subject },
        { to, body: message },
      );
      return true;
    }
    // website + others: local insert only (visitor sees it via widget poll).
    return true;
  } catch (err) {
    logger.warn({ err, channelId: channel.id, platform }, 'Auto-reply delivery failed');
    return false;
  }
}

export async function maybeAutoReply(
  pg: Pool,
  redis: RedisClientType | undefined,
  ctx: AutoReplyContext,
): Promise<{ sent: boolean; reason?: string }> {
  try {
    if (!ctx.channelId) return { sent: false, reason: 'no-channel' };
    const chRes = await pg.query<ChannelRow>(
      'SELECT id, name, platform, credentials, platform_metadata, account_id, workspace_id FROM channels WHERE id = $1',
      [ctx.channelId],
    );
    const channel = chRes.rows[0];
    if (!channel) return { sent: false, reason: 'channel-missing' };
    // Effective out-of-hours message:
    //  - channel exception mode 'disabled'  → no auto-reply on this channel
    //  - channel exception mode 'custom'    → this channel's own message
    //  - default (no mode / 'default')      → workspace-wide out-of-hours
    //    auto-reply (applies to every channel uniformly)
    // Legacy per-channel { enabled: true, message } (no mode) stays a custom
    // override for backward compatibility.
    const chCfg = (channel.platform_metadata?.autoReply ?? null) as {
      mode?: unknown; enabled?: unknown; message?: unknown;
    } | null;
    let message = '';
    if (chCfg?.mode === 'disabled') return { sent: false, reason: 'channel-disabled' };
    if (chCfg?.mode === 'custom' || (!chCfg?.mode && chCfg?.enabled === true)) {
      message = typeof chCfg?.message === 'string' ? chCfg.message.trim() : '';
    } else {
      try {
        const globalRow = await pg.query<{ value: unknown }>(
          "SELECT value FROM workspace_settings WHERE workspace_id = $1 AND key = 'outOfHoursReply' LIMIT 1",
          [ctx.workspaceId],
        );
        let raw: unknown = globalRow.rows[0]?.value;
        if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { raw = null; } }
        const globalCfg = (raw && typeof raw === 'object' ? raw : {}) as { enabled?: unknown; message?: unknown };
        if (globalCfg.enabled === true && typeof globalCfg.message === 'string') message = globalCfg.message.trim();
      } catch { /* no workspace default */ }
    }
    if (!message) return { sent: false, reason: 'disabled' };
    const hours = officeHoursState(await getOfficeHours(pg, ctx.workspaceId));
    if (!hours.configured) return { sent: false, reason: 'no-office-hours' };
    if (hours.within) return { sent: false, reason: 'within-hours' };

    const convoRes = await pg.query<{ id: string; external_id: string | null; subject: string | null; participant_data: Record<string, unknown>; status: string }>(
      'SELECT id, external_id, subject, participant_data, status FROM conversations WHERE id = $1',
      [ctx.conversationId],
    );
    const conversation = convoRes.rows[0];
    if (!conversation || conversation.status === 'resolved') return { sent: false, reason: 'resolved' };

    const recent = await pg.query<{ count: string }>(
      `SELECT COUNT(*)::int AS count FROM messages
       WHERE conversation_id = $1 AND direction = 'outbound'
         AND metadata->>'autoReply' = 'true'
         AND created_at > NOW() - INTERVAL '4 hours'`,
      [ctx.conversationId],
    );
    if (parseInt(recent.rows[0]?.count ?? '0', 10) > 0) return { sent: false, reason: 'throttled' };

    const delivered = await deliverAutoReply(pg, channel, conversation, message);
    if (!delivered) return { sent: false, reason: 'delivery-failed' };

    const inserted = await pg.query<{ id: string }>(
      `INSERT INTO messages (conversation_id, direction, body, metadata, sender_data, workspace_id, delivered_at)
       VALUES ($1, 'outbound', $2, $3, $4, $5, NOW()) RETURNING id`,
      [
        ctx.conversationId,
        message,
        JSON.stringify({ autoReply: true, autoReplyAt: new Date().toISOString() }),
        JSON.stringify({ name: 'Auto-reply', type: 'system' }),
        ctx.workspaceId,
      ],
    );
    await pg.query('UPDATE conversations SET last_message_at = NOW(), updated_at = NOW() WHERE id = $1', [ctx.conversationId]);
    if (redis) {
      const evt = JSON.stringify({
        type: 'new_message',
        message: { id: inserted.rows[0].id, conversation_id: ctx.conversationId, direction: 'outbound', body: message, metadata: { autoReply: true }, created_at: new Date().toISOString() },
      });
      await Promise.all([
        redis.publish(`conversation:${ctx.conversationId}:messages`, evt).catch(() => undefined),
        redis.publish(`account:${ctx.accountId}:updates`, evt).catch(() => undefined),
      ]);
    }
    logger.info({ conversationId: ctx.conversationId, channelId: ctx.channelId }, 'Out-of-hours auto-reply sent');
    return { sent: true };
  } catch (err) {
    logger.warn({ err, conversationId: ctx.conversationId }, 'Auto-reply evaluation failed');
    return { sent: false, reason: 'error' };
  }
}
