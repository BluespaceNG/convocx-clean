/**
 * Outbound-initiated conversations (the inbox "+ New conversation" flow).
 *
 * Creates a conversation on a channel and delivers the first message through
 * that channel's real send path:
 *  - email (Gmail OAuth)  → Gmail API send, threads on the Gmail thread id
 *  - email (custom IMAP)  → SMTP send via nodemailer
 *  - whatsapp             → Cloud API text message
 *  - telegram             → Bot API sendMessage (needs the customer to have
 *                           started the bot; chat_id from the recipient)
 *  - website              → local insert (the widget customer sees it)
 *  - facebook/instagram   → 422: Meta requires the customer to message first
 */
import { Router, Response } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AuthenticatedRequest } from '../middleware/types';
import type { Db } from '../services/conversations';
import { logger } from '../config/logger';
import { dispatchWebhook } from './outgoingWebhooks';
import { validate } from '../validation';
import { decryptCredentials } from '../utils/crypto';
import { sendGmailMessage } from '../services/gmail';
import { refreshTokenForChannel } from '../services/emailIngest';
import { sendImapEmail } from '../services/imapIngest';
import { sendWhatsAppMessage } from '../services/whatsapp';
import { authMiddleware } from '../middleware/auth';
import { getPlanLimits } from '../services/planLimits';

export const conversationsCreateRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
conversationsCreateRouter.use(authMiddleware(true));

const createSchema = z.object({
  channelId: z.string().uuid(),
  recipient: z
    .object({
      name: z.string().max(160).optional(),
      email: z.string().email().optional(),
      phone: z.string().max(40).optional(),
      externalId: z.string().max(255).optional(),
    })
    .optional(),
  subject: z.string().max(500).optional(),
  body: z.string().min(1),
  template: z.object({
    name: z.string().min(1).max(255),
    language: z.string().max(32).optional(),
    components: z.array(z.record(z.string(), z.unknown())).optional(),
  }).optional(),
});

interface ChannelRow {
  id: string;
  name: string;
  platform: string;
  credentials: Record<string, unknown>;
  account_id: string;
  workspace_id: string | null;
  created_by: string | null;
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
conversationsCreateRouter.post('/', validate(createSchema), async (req: AuthenticatedRequest, res: Response) => {
  const auth = req.auth!;
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);
  const { channelId, recipient = {}, subject, body, template } = req.body as {
    channelId: string;
    recipient?: { name?: string; email?: string; phone?: string; externalId?: string };
    subject?: string;
    body: string;
    template?: { name: string; language?: string; components?: Array<Record<string, unknown>> };
  };

  try {
    const channelResult = await pg.query<ChannelRow>(
      'SELECT id, name, platform, credentials, account_id, workspace_id, NULL::uuid AS created_by FROM channels WHERE id = $1 AND account_id = $2',
      [channelId, auth.accountId],
    );
    if (channelResult.rows.length === 0) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }
    const channel = channelResult.rows[0];
    const platform = channel.platform;

    // Conversations-per-day plan limit (new outbound conversations only —
    // inbound replies are never blocked). Counts every conversation created
    // in the last 24h for this workspace, matching the Usage view.
    const planLimits = await getPlanLimits(req.app.locals.pg as Pool, auth.plan.tier, auth.accountId);
    if (planLimits.conversationsPerDay !== Infinity) {
      const today = await pg.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM conversations
         WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2
           AND created_at > NOW() - INTERVAL '1 day'`,
        [auth.accountId, auth.workspaceId ?? null],
      );
      const usedToday = today.rows[0]?.count ?? 0;
      if (usedToday >= planLimits.conversationsPerDay) {
        res.status(402).json({
          error: `Your ${auth.plan.tier} plan allows up to ${planLimits.conversationsPerDay} new conversation(s) per day. Upgrade your plan to start more.`,
          code: 'PLAN_CONVERSATION_LIMIT',
        });
        return;
      }
    }
    const displayName = recipient.name || recipient.email || recipient.phone || 'Customer';

    // ── Per-platform delivery of the first message ─────────────────────
    let externalId: string | null = null;
    let outboundExternalId: string | null = null;

    if (platform === 'email') {
      const creds = decryptCredentials(channel.credentials) as Record<string, string>;
      const to = recipient.email ?? '';
      if (!to) {
        res.status(422).json({ error: 'An email address is required to start an email conversation' });
        return;
      }
      const subjectLine = subject?.trim() || '(no subject)';
      if (creds.refreshToken) {
        // Gmail OAuth channel
        const accessToken = await refreshTokenForChannel(channel as Parameters<typeof refreshTokenForChannel>[0]);
        const sent = await sendGmailMessage(accessToken, { from: creds.email, to, subject: subjectLine, textBody: body });
        externalId = sent.threadId;
        outboundExternalId = sent.id;
      } else {
        // Custom IMAP/SMTP channel
        const sent = await sendImapEmail(channel, { to, subject: subjectLine, body });
        externalId = sent.messageId || `smtp-${Date.now()}`;
      }
    } else if (platform === 'whatsapp') {
      const to = recipient.phone || '';
      if (!to) {
        res.status(422).json({ error: 'A phone number is required to start a WhatsApp conversation' });
        return;
      }
      // A brand-new WhatsApp conversation has no inbound message, so it is
      // always outside the 24h customer-service window: Meta only accepts an
      // approved template as the first message. Require one explicitly
      // instead of letting the Cloud API reject free-form text (131047).
      if (!template?.name) {
        res.status(422).json({
          error: 'Starting a WhatsApp conversation requires an approved template message (the 24-hour window only opens after the customer writes first). Pick a template to send.',
          code: 'WHATSAPP_TEMPLATE_REQUIRED',
        });
        return;
      }
      const creds = decryptCredentials(channel.credentials) as Record<string, string>;
      const result = await sendWhatsAppMessage(
        creds.phoneNumberId ?? '',
        creds.accessToken ?? '',
        to,
        { template: { name: template.name, language: { code: template.language || 'en_US' }, components: template.components } },
      );
      if (result.error) {
        res.status(502).json({ error: result.error });
        return;
      }
      externalId = `wa-${to.replace(/[^0-9]/g, '')}`;
      outboundExternalId = result.messageId ?? null;
    } else if (platform === 'telegram') {
      const chatId = recipient.externalId || recipient.phone || '';
      if (!chatId) {
        res.status(422).json({ error: 'Telegram needs the customer chat ID — the customer must have started your bot first' });
        return;
      }
      const creds = decryptCredentials(channel.credentials) as Record<string, string>;
      const apiRes = await fetch(`https://api.telegram.org/bot${creds.botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: body }),
      });
      if (!apiRes.ok) {
        const errText = await apiRes.text();
        logger.warn({ errText, chatId }, 'Telegram outbound failed');
        res.status(502).json({ error: 'Telegram send failed — check the bot token and that the customer has started the bot' });
        return;
      }
      externalId = `tg-${chatId}`;
    } else if (platform === 'website') {
      externalId = `web-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
    } else {
      // facebook, instagram, tiktok, twitter, linkedin, sms, voice
      res.status(422).json({
        error: `${platform} cannot start a conversation with a new customer — the customer must message you first on that channel. Use WhatsApp, email, Telegram or a website widget instead.`,
        code: 'CHANNEL_CANNOT_INITIATE',
      });
      return;
    }

    // ── Persist conversation + first message ───────────────────────────
    const participant: Record<string, unknown> = { name: displayName };
    if (recipient.email) participant.email = recipient.email;
    if (recipient.phone) participant.phone = recipient.phone;
    if (recipient.externalId) participant.external_id = recipient.externalId;

    const convoResult = await pg.query(
      `INSERT INTO conversations (
         channel_id, external_id, subject, status, priority,
         participant_data, last_message_at, account_id, workspace_id
       ) VALUES ($1, $2, $3, 'open', 'normal', $4, NOW(), $5, $6)
       RETURNING id`,
      [channel.id, externalId, subject ?? null, JSON.stringify(participant), auth.accountId, auth.workspaceId],
    );
    const conversationId = convoResult.rows[0].id as string;

    const msgResult = await pg.query(
      `INSERT INTO messages (
         conversation_id, external_id, direction, body, metadata, sender_data, workspace_id, delivered_at
       ) VALUES ($1, $2, 'outbound', $3, $4, $5, $6, NOW())
       RETURNING id`,
      [
        conversationId,
        outboundExternalId,
        body,
        JSON.stringify({ firstMessage: true }),
        JSON.stringify({ name: 'You', type: 'agent' }),
        auth.workspaceId,
      ],
    );

    logger.info({ conversationId, platform, channelId: channel.id }, 'Outbound conversation created');
    // Fire-and-forget webhook (conversation.created).
    void dispatchWebhook(
      (req.app.locals.pg as Pool),
      auth.accountId,
      auth.workspaceId,
      'conversation.created',
      { conversationId, channelId: channel.id, platform, recipient: participant, subject: subject ?? null },
    ).catch(() => {});

    res.status(201).json({
      conversation: {
        id: conversationId,
        channel_id: channel.id,
        channel_name: channel.name,
        channel_platform: platform,
        subject: subject ?? null,
        status: 'open',
      },
      messageId: msgResult.rows[0].id,
    });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to create conversation');
    res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to create conversation' });
  }
});
