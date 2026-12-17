// ConvoCX web chat widget public routes (FR-3.2.1)
//
// Public, unauthenticated surface for the embeddable web chat widget:
//   GET  /api/widget/config?siteKey=...   -> branding config for the launcher
//   POST /api/widget/messages             -> ingest a visitor message into the
//                                            unified inbox conversation queue
//
// These endpoints intentionally carry NO auth middleware. Tenant isolation is
// enforced by the widget site key (per-workspace secret bound to a live
// 'website' channel) and by the SECURITY DEFINER ingest function, which only
// ever writes into the workspace that owns the key. The same Redis publish
// channel used by the agent inbox keeps the unified inbox live.
import { Router, Request, Response } from 'express';
import type { Pool } from 'pg';
import type { RedisClientType } from 'redis';
import { z } from 'zod';
import { logger } from '../config/logger';
import { getPlanLimits, hasPlanFeature } from '../services/planLimits';
import { validate } from '../validation';
import {
  ingestWidgetMessage,
  getWidgetConfig,
  getWidgetArticles,
  getWidgetConversationState,
  signVisitorToken,
  verifyVisitorToken,
  type VisitorTokenPayload,
} from '../services/widget';
import { scanAttachment } from '../services/attachmentScanner';
import { realtimeKitConfigured, loadRealtimeKitConfig, createRealtimeKitMeeting, addRealtimeKitParticipant } from '../services/realtimeKit';
import { randomUUID } from 'crypto';
import { storeAttachmentBestEffort } from '../services/objectStore';
import { lookupIpGeo } from '../services/geoIp';
import { getCsatConfig } from '../services/csat';
import { evaluateAutomation } from '../services/automation';
import { maybeAutoReply } from '../services/autoReply';
import { notifyNewInboundMessage } from '../services/push';
import { maybeWidgetAiReply } from '../services/widgetAi';
import { transferWidgetToEmailTicket } from '../services/widgetTransfer';

export const widgetRouter: Router = Router();

// Rate-limit posture: the global generalLimiter (app index) already covers
// this router. Keep the public surface minimal and dependency-free.

const widgetConfigQuerySchema = z.object({
  siteKey: z.string().min(8, 'siteKey is required').max(256),
});

export const widgetConfigQuery = widgetConfigQuerySchema;

const widgetMessageSchema = z.object({
  siteKey: z.string().min(8, 'siteKey is required').max(256),
  visitor: z
    .object({
      name: z.string().max(200).optional(),
      email: z.string().email().max(320).optional(),
      phone: z.string().max(60).optional(),
      externalId: z.string().max(320).optional(),
    })
    .passthrough()
    .optional(),
  body: z.string().max(5000),
  metadata: z.record(z.string(), z.unknown()).optional(),
  attachments: z
    .array(
      z.object({
        filename: z.string().min(1).max(200),
        contentType: z.string().max(120),
        dataBase64: z.string().min(1).max(15_000_000),
      }),
    )
    .max(5)
    .optional(),
});

function cleanVisitor(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string' && v.trim()) out[k.slice(0, 40)] = v.trim().slice(0, 320);
  }
  return out;
}

function bearerVisitor(req: Request): VisitorTokenPayload | null {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  return token ? verifyVisitorToken(token) : null;
}

/**
 * Private system note for widget lifecycle events (chat ended / transferred
 * to email). Renders in the inbox thread as a full-width private-note card
 * (date-separator style) and is excluded from the visitor poll. Publishes
 * Redis events so open inbox sessions update immediately — no reload, and
 * (for ended chats) no CSAT: this path resolves via direct SQL, bypassing
 * the agent-resolve CSAT hook on purpose.
 */
async function insertWidgetSystemNote(
  pg: Pool,
  redis: RedisClientType,
  ctx: { conversationId: string; accountId: string; workspaceId: string | null; body: string; kind: string },
): Promise<void> {
  // Dedupe: repeated End / transfer clicks must not stack identical notes.
  const dup = await pg
    .query(
      `SELECT 1 FROM messages
       WHERE conversation_id = $1 AND is_private = true
         AND metadata->>'kind' = $2 AND body = $3 LIMIT 1`,
      [ctx.conversationId, ctx.kind, ctx.body],
    )
    .catch(() => ({ rows: [] as unknown[] }));
  if (dup.rows.length > 0) return;
  const { rows } = await pg.query(
    `INSERT INTO messages (conversation_id, direction, body, sender_data, metadata, workspace_id, is_private)
     VALUES ($1, 'outbound', $2, $3::jsonb, $4::jsonb, $5, true)
     RETURNING *`,
    [
      ctx.conversationId,
      ctx.body,
      JSON.stringify({ name: 'System', source: 'widget' }),
      JSON.stringify({ widgetSystem: true, kind: ctx.kind }),
      ctx.workspaceId,
    ],
  );
  const message = rows[0];
  const event = JSON.stringify({ type: 'new_message', message });
  const convoEvent = JSON.stringify({
    type: 'conversation_updated',
    conversation: { id: ctx.conversationId, last_message_preview: ctx.body.slice(0, 120), last_message_at: new Date().toISOString(), status: ctx.kind === 'chat-ended' ? 'resolved' : undefined },
  });
  await Promise.all([
    redis.publish(`conversation:${ctx.conversationId}:messages`, event),
    redis.publish(`conversation:${ctx.conversationId}:updates`, convoEvent),
    redis.publish(`account:${ctx.accountId}:updates`, convoEvent),
  ].map((pr) => pr.catch((e) => logger.error({ err: e }, 'Widget lifecycle Redis publish failed'))));
}

export const widgetMessage = widgetMessageSchema;

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
widgetRouter.get('/config', validate(widgetConfigQuerySchema, 'query'), async (req: Request, res: Response) => {
  try {
    const pg = req.app.locals.pg as Pool;
    const config = await getWidgetConfig(pg, req.query.siteKey as string);
    if (!config || !config.enabled) {
      res.status(404).json({ error: 'Widget not found or disabled' });
      return;
    }
    res.json({ config });
  } catch (err) {
    logger.error({ err }, 'Failed to load widget config');
    res.status(500).json({ error: 'Failed to load widget config' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
widgetRouter.post('/messages', validate(widgetMessageSchema), async (req: Request, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const redis: RedisClientType = req.app.locals.redis;

  try {
    const { siteKey, metadata } = req.body;
    const body = String(req.body.body ?? '');
    const visitor = cleanVisitor(req.body.visitor);
    const rawAttachments = (req.body.attachments ?? []) as Array<{ filename: string; contentType: string; dataBase64: string }>;
    if (!body.trim() && rawAttachments.length === 0) {
      res.status(422).json({ error: 'message body is required' });
      return;
    }
    // Attachments: agent enables them per conversation (metadata.widgetOptions).
    // A first-ever message (no visitor token yet) may attach once — e.g. a
    // screenshot of the problem — but continuing conversations need the
    // agent's enable. Every file is malware-scanned before storage.
    // Pre-chat enforcement (server-side): a NEW conversation (no valid
    // visitor token) must complete the workspace's pre-chat form when it is
    // enabled — the widget UI hides the composer until then, and API clients
    // cannot bypass it either.
    if (!bearerVisitor(req)) {
      const cfg = await getWidgetConfig(pg, siteKey).catch(() => null);
      if (cfg?.preChat?.enabled) {
        const missing = cfg.preChat.fields
          .filter((f) => f.required && !String(visitor[f.key] ?? '').trim())
          .map((f) => f.label);
        const emailField = cfg.preChat.fields.find((f) => f.key === 'email');
        const emailValue = String(visitor.email ?? '');
        if (emailField && emailValue && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emailValue)) missing.push('valid email address');
        if (missing.length > 0) {
          res.status(422).json({
            error: `Please complete the pre-chat form first (missing: ${missing.join(', ')}).`,
            code: 'PRECHAT_REQUIRED',
            missing,
          });
          return;
        }
      }
    }
    const scanned: Array<{ filename: string; contentType: string; buffer: Buffer }> = [];
    if (rawAttachments.length > 0) {
      const existing = bearerVisitor(req);
      if (existing) {
        const st = await getWidgetConversationState(pg, existing).catch(() => null);
        if (st && !st.options.allowAttachments) {
          res.status(403).json({ error: 'File attachments are not enabled in this chat yet — ask our team to enable them.', code: 'ATTACHMENTS_NOT_ENABLED' });
          return;
        }
      }
      for (const att of rawAttachments) {
        const buffer = Buffer.from(att.dataBase64, 'base64');
        if (buffer.length > 10 * 1024 * 1024) {
          res.status(422).json({ error: `Attachment "${att.filename}" is larger than 10 MB`, code: 'ATTACHMENT_TOO_LARGE' });
          return;
        }
        const verdict = await scanAttachment({ name: att.filename, contentType: att.contentType, buffer });
        if (verdict.status === 'blocked') {
          res.status(422).json({ error: `Attachment "${att.filename}" was blocked: ${verdict.reasons.join('; ')}`, code: 'ATTACHMENT_BLOCKED' });
          return;
        }
        scanned.push({ filename: att.filename, contentType: att.contentType, buffer });
      }
    }
    // Server-observed visitor IP — feeds location discovery below.
    const visitorIp =
      ((req.headers['cf-connecting-ip'] as string | undefined) ??
        (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() ??
        req.socket.remoteAddress) || null;
    const ingest = await ingestWidgetMessage(pg, {
      siteKey,
      visitor,
      body,
      metadata: {
        ...(metadata ?? {}),
        ipAddress: visitorIp,
      },
    });

    // Location discovery (fire-and-forget): resolve the visitor IP to a
    // city/region/country and stamp it on the conversation + contact card
    // (only fills an empty location — never overwrites a manual entry).
    void (async () => {
      try {
        const visitorPhone = (visitor as { phone?: string } | undefined)?.phone;
        if (visitorPhone) {
          await pg.query(
            `UPDATE conversations
             SET participant_data = COALESCE(participant_data, '{}'::jsonb) || $2::jsonb
             WHERE id = $1`,
            [ingest.conversation_id, JSON.stringify({ phone: visitorPhone })],
          );
        }
        const ip = visitorIp;
        const geo = await lookupIpGeo(ip ?? null);
        if (!geo) return;
        await pg.query(
          `UPDATE conversations
           SET participant_data = COALESCE(participant_data, '{}'::jsonb) || $2::jsonb
           WHERE id = $1`,
          [ingest.conversation_id, JSON.stringify({ geoLocation: geo, ...(ip ? { ipAddress: ip } : {}) })],
        );
        // Contact profile location lives in additional_attributes (the only
        // place ContactPanel/CRM reads location + geo; contacts has NO
        // location column). Ensure the contact exists first — resolveContact
        // creates it from participant identity/email when missing — then
        // merge geo (country flag) + location (only fills a blank value).
        const { resolveContactForConversation } = await import('../services/contacts');
        const contact = await resolveContactForConversation(pg, ingest.account_id, ingest.workspace_id, ingest.conversation_id)
          .catch(() => null);
        if (contact?.id) {
          await pg.query(
            `UPDATE contacts
             SET additional_attributes = COALESCE(additional_attributes, '{}'::jsonb)
                   || jsonb_build_object('geo', $2::jsonb)
                   || CASE WHEN COALESCE(additional_attributes->>'location', '') = ''
                           THEN jsonb_build_object('location', $3::text) ELSE '{}'::jsonb END,
                 updated_at = NOW()
             WHERE id = $1`,
            [contact.id, JSON.stringify(geo), geo.label],
          );
        }
      } catch (err) {
        logger.warn({ err }, 'Widget IP location enrichment failed');
      }
    })();

    void evaluateAutomation(pg, {
      conversationId: ingest.conversation_id, accountId: ingest.account_id, workspaceId: ingest.workspace_id,
      channelId: null, body,
    }).catch(() => undefined);
    void notifyNewInboundMessage(pg, {
      conversationId: ingest.conversation_id, accountId: ingest.account_id, workspaceId: ingest.workspace_id,
      senderName: visitor?.name || 'Website visitor', snippet: body,
    }).catch(() => undefined);
    void (async () => {
      let widgetChannelId: string | null = null;
      try {
        const ch = await pg.query<{ id: string }>(
          "SELECT id FROM channels WHERE workspace_id = $1 AND is_active = true AND platform = 'website' LIMIT 1",
          [ingest.workspace_id],
        );
        widgetChannelId = ch.rows[0]?.id ?? null;
      } catch { /* channel lookup is best-effort for auto-reply */ }
      await maybeAutoReply(pg, redis, {
        conversationId: ingest.conversation_id, accountId: ingest.account_id, workspaceId: ingest.workspace_id,
        channelId: widgetChannelId,
      }).catch(() => undefined);
    })();

    // Notify the unified inbox the same way agent-side sends do, keyed by the
    // workspace's account so every connected agent session updates live.
    const inboundCreatedAt = new Date().toISOString();
    const msgEvent = JSON.stringify({
      type: 'new_message',
      message: {
        id: ingest.message_id,
        conversation_id: ingest.conversation_id,
        direction: 'inbound',
        body,
        sender_data: { name: visitor?.name ?? '', source: 'widget' },
        created_at: inboundCreatedAt,
      },
    });
    // A visitor message on a resolved conversation reopens it so agents see
    // it in the open queue (widget ingest otherwise leaves status untouched).
    let reopened = false;
    try {
      const reopenedRow = await pg.query<{ id: string }>(
        "UPDATE conversations SET status = 'open', updated_at = NOW() WHERE id = $1 AND status = 'resolved' RETURNING id",
        [ingest.conversation_id],
      );
      reopened = reopenedRow.rows.length > 0;
    } catch { /* status reopen is best-effort */ }
    const convoEvent = JSON.stringify({
      type: 'conversation_updated',
      conversation: {
        id: ingest.conversation_id,
        last_message_preview: body.slice(0, 120),
        last_message_at: new Date().toISOString(),
        ...(reopened ? { status: 'open' } : {}),
      },
    });

    await Promise.all([
      redis.publish(`conversation:${ingest.conversation_id}:messages`, msgEvent),
      redis.publish(`conversation:${ingest.conversation_id}:updates`, convoEvent),
      redis.publish(`account:${ingest.account_id}:updates`, convoEvent),
    ].map((p) => p.catch((e) => logger.error({ err: e }, 'Widget Redis publish failed'))));

    if (scanned.length > 0) {
      const stored: Array<Awaited<ReturnType<typeof storeAttachmentBestEffort>>> = [];
      for (const att of scanned) {
        const safeName = att.filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
        const key = `widget/${ingest.conversation_id}/${ingest.message_id}-${safeName}`;
        const fallback = `data:${att.contentType};base64,${att.buffer.toString('base64')}`;
        stored.push(await storeAttachmentBestEffort(key, att.buffer, att.contentType, fallback, att.filename));
      }
      try {
        await pg.query(
          `UPDATE messages SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('attachments', $2::jsonb) WHERE id = $1`,
          [ingest.message_id, JSON.stringify(stored)],
        );
        // Push the stored attachment URLs to open inbox sessions immediately
        // (don't wait for a manual refresh to show the paperclip/preview).
        const updatedMessage = {
          id: ingest.message_id,
          conversation_id: ingest.conversation_id,
          direction: 'inbound',
          body,
          sender_data: { name: visitor?.name ?? '', source: 'widget' },
          metadata: { attachments: stored },
          created_at: inboundCreatedAt,
        };
        const updatedEvent = JSON.stringify({ type: 'message_updated', message: updatedMessage });
        await Promise.all([
          redis.publish(`conversation:${ingest.conversation_id}:messages`, updatedEvent),
          redis.publish(`account:${ingest.account_id}:updates`, updatedEvent),
        ].map((p) => p.catch((e) => logger.warn({ err: e }, 'Widget attachment update publish failed'))));
      } catch (err: unknown) {
        logger.warn({ err }, 'Widget attachment metadata update failed');
      }
    }
    // Custom pre-chat fields (business-specific) onto the conversation record.
    const customFields = Object.fromEntries(
      Object.entries(visitor).filter(([k]) => !['name', 'email', 'phone', 'externalId'].includes(k)),
    );
    if (Object.keys(customFields).length > 0) {
      await pg.query(
        `UPDATE conversations
         SET participant_data = COALESCE(participant_data, '{}'::jsonb) ||
             jsonb_build_object('customFields', $2::jsonb)
         WHERE id = $1`,
        [ingest.conversation_id, JSON.stringify(customFields)],
      ).catch(() => undefined);
    }

    // Optional AI assistant reply (website channel opted in + ai_assist plan
    // + credits + configured OpenAI key). Fire-and-forget so the visitor's
    // message is acknowledged immediately; the reply appears via the normal
    // conversation poll.
    void maybeWidgetAiReply(pg, redis, {
      siteKey,
      conversationId: ingest.conversation_id,
      accountId: ingest.account_id,
      workspaceId: ingest.workspace_id,
      visitor: visitor ?? {},
      message: body,
    }).catch((err) => logger.warn({ err }, 'Widget AI reply failed'));

    res.status(201).json({
      ok: true,
      conversation_id: ingest.conversation_id,
      message_id: ingest.message_id,
      visitorToken: signVisitorToken(ingest.conversation_id, siteKey),
    });
  } catch (err: unknown) {
    const statusCode = (err as { statusCode?: number }).statusCode ?? 500;
    logger.warn({ err }, `Widget message ingest failed (${statusCode})`);
    res.status(statusCode).json({ error: (err as Error).message || 'Widget message ingest failed' });
  }
});
// ── Visitor conversation actions (poll / end / transfer / help) ──────────
// All require the signed visitor token issued on first message (Bearer).

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
widgetRouter.get('/conversation', async (req: Request, res: Response) => {
  const payload = bearerVisitor(req);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or missing visitor token' });
    return;
  }
  const pg = req.app.locals.pg as Pool;
  try {
    const state = await getWidgetConversationState(pg, payload);
    if (!state) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    res.json(state);
  } catch (err) {
    logger.error({ err }, 'Widget conversation poll failed');
    res.status(500).json({ error: 'Failed to load conversation' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
widgetRouter.post('/end', async (req: Request, res: Response) => {
  const payload = bearerVisitor(req);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or missing visitor token' });
    return;
  }
  const pg = req.app.locals.pg as Pool;
  try {
    const state = await getWidgetConversationState(pg, payload);
    if (!state) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    const conv = await pg.query<{ account_id: string; workspace_id: string | null }>(
      'SELECT account_id, workspace_id FROM conversations WHERE id = $1 LIMIT 1',
      [payload.cid],
    );
    await pg.query("UPDATE conversations SET status = 'resolved', updated_at = NOW() WHERE id = $1", [payload.cid]);
    const redis = req.app.locals.redis as RedisClientType;
    const csatCfg = await getCsatConfig(pg, conv.rows[0]?.workspace_id ?? null);
    await insertWidgetSystemNote(pg, redis, {
      conversationId: payload.cid,
      accountId: conv.rows[0]?.account_id ?? '',
      workspaceId: conv.rows[0]?.workspace_id ?? null,
      body: csatCfg.enabled
        ? 'Chat ended by the customer from the website widget. A CSAT rating was invited in the widget.'
        : 'Chat ended by the customer from the website widget. CSAT is disabled for this workspace, so no rating was invited.',
      kind: 'chat-ended',
    }).catch((err) => logger.warn({ err }, 'End-chat system note failed'));
    res.json({ ended: true, csatAvailable: csatCfg.enabled });
  } catch (err) {
    logger.error({ err }, 'Widget end-chat failed');
    res.status(500).json({ error: 'Failed to end chat' });
  }
});

const transferEmailSchema = z.object({
  email: z.string().email().max(320).optional(),
  name: z.string().max(200).optional(),
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
widgetRouter.post('/transfer-email', validate(transferEmailSchema), async (req: Request, res: Response) => {
  const payload = bearerVisitor(req);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or missing visitor token' });
    return;
  }
  const pg = req.app.locals.pg as Pool;
  const { email, name } = req.body as { email?: string; name?: string };
  try {
    const state = await getWidgetConversationState(pg, payload);
    if (!state) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    const convRow = await pg.query<{
      account_id: string;
      workspace_id: string | null;
      participant_data: Record<string, unknown> | null;
      subject: string | null;
    }>(
      'SELECT account_id, workspace_id, participant_data, subject FROM conversations WHERE id = $1 LIMIT 1',
      [payload.cid],
    );
    const originalPd = (convRow.rows[0]?.participant_data ?? {}) as Record<string, unknown>;
    const prechatEmail = typeof originalPd.email === 'string'
      && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(originalPd.email.trim())
      ? originalPd.email.trim().toLowerCase()
      : '';
    const submittedEmail = typeof email === 'string' && email.trim()
      ? email.trim().toLowerCase()
      : '';
    const normalizedEmail = submittedEmail || prechatEmail;
    if (!normalizedEmail) {
      res.status(422).json({
        error: 'An email address is required to continue by email.',
        code: 'EMAIL_REQUIRED',
      });
      return;
    }
    const prechatName = typeof originalPd.name === 'string' ? originalPd.name.trim() : '';
    const chosenName = (typeof name === 'string' ? name.trim() : '') || prechatName;
    await pg.query(
      `UPDATE conversations
       SET participant_data = COALESCE(participant_data, '{}'::jsonb) ||
           jsonb_build_object('email', $2::text, 'transferredToEmail', true, 'transferEmail', $2::text) ||
           CASE WHEN $3::text IS NOT NULL AND $3::text <> '' THEN jsonb_build_object('name', $3::text) ELSE '{}'::jsonb END,
           metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('transferredToEmail', $2::text, 'transferredAt', to_jsonb(NOW())),
           updated_at = NOW()
       WHERE id = $1`,
      [payload.cid, normalizedEmail, chosenName || null],
    );
    const accountId = convRow.rows[0]?.account_id ?? '';
    const workspaceId = convRow.rows[0]?.workspace_id ?? null;
    // Keep the CRM contact email in sync with the address the customer
    // verified for the email continuation (even when pre-chat had another).
    let contact: { id: string; name?: string | null } | null = null;
    try {
      const { resolveContactForConversation } = await import('../services/contacts');
      contact = await resolveContactForConversation(pg, accountId, workspaceId, payload.cid);
      if (contact?.id) {
        await pg.query(
          `UPDATE contacts
           SET email = $2::text,
               name = CASE WHEN COALESCE(name, '') IN ('', 'Unknown contact', 'Website visitor') AND $3::text <> '' THEN $3::text ELSE name END,
               updated_at = NOW()
           WHERE id = $1`,
          [contact.id, normalizedEmail, chosenName],
        );
        contact = {
          ...contact,
          name: chosenName || contact.name || normalizedEmail,
        };
      }
    } catch (err) {
      logger.warn({ err }, 'Transfer contact email sync failed');
    }
    // Email the full transcript and open a linked email ticket on the
    // workspace's connected email channel (platform SMTP fallback).
    const transfer = await transferWidgetToEmailTicket(pg, req.app.locals.redis as RedisClientType | undefined, {
      conversationId: payload.cid,
      accountId,
      workspaceId,
      email: normalizedEmail,
      name: chosenName || undefined,
      contactId: contact?.id ?? null,
      contactName: contact?.name ?? null,
    });
    if (transfer.ticketId) {
      await pg.query(
        `UPDATE conversations
         SET metadata = COALESCE(metadata, '{}'::jsonb) ||
             jsonb_build_object('transferEmailTicketId', $2::text, 'transferEmailChannelId', $3::text)
         WHERE id = $1`,
        [payload.cid, transfer.ticketId, transfer.ticketChannelId],
      ).catch(() => undefined);
    }
    const redis = req.app.locals.redis as RedisClientType;
    const noteBody = transfer.emailTicketCreated
      ? `Customer moved the chat to email (${normalizedEmail}). The full conversation transcript was emailed and a new email ticket was opened (${transfer.ticketSubject}) linked to this contact — continue the conversation from that email thread.`
      : transfer.emailSent
        ? `Customer moved the chat to email (${normalizedEmail}). The full conversation transcript was emailed — reply to that email to continue.`
        : `Customer asked to continue by email (${normalizedEmail}), but no connected email channel or platform SMTP is configured, so the transcript could not be sent yet.`;
    await insertWidgetSystemNote(pg, redis, {
      conversationId: payload.cid,
      accountId,
      workspaceId,
      body: noteBody,
      kind: 'email-transfer',
    }).catch((err) => logger.warn({ err }, 'Transfer system note failed'));
    res.json({
      transferred: true,
      emailSent: transfer.emailSent,
      emailTicketCreated: transfer.emailTicketCreated,
      ticketId: transfer.ticketId,
      ticketSubject: transfer.ticketSubject,
      emailedTo: normalizedEmail,
    });
  } catch (err) {
    logger.error({ err }, 'Widget transfer-to-email failed');
    res.status(500).json({ error: 'Failed to transfer to email' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
widgetRouter.get('/articles', async (req: Request, res: Response) => {
  const siteKey = String(req.query.siteKey ?? '');
  if (siteKey.length < 8) {
    res.status(422).json({ error: 'siteKey is required' });
    return;
  }
  const pg = req.app.locals.pg as Pool;
  try {
    const articles = await getWidgetArticles(pg, siteKey);
    res.json({ articles });
  } catch (err) {
    logger.error({ err }, 'Widget articles failed');
    res.status(500).json({ error: 'Failed to load articles' });
  }
});

// POST /request-call — visitor asks for a RealtimeKit voice/video call.
// Creates/reuses the meeting, records an incoming call-request message so the
// agent inbox shows an Answer/Decline banner, and returns once queued.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
widgetRouter.post('/request-call', async (req: Request, res: Response) => {
  const payload = bearerVisitor(req);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or missing visitor token' });
    return;
  }
  const pg = req.app.locals.pg as Pool;
  try {
    const planRow = await pg.query<{ plan: string; account_id: string }>(
      `SELECT a.plan, c.account_id FROM conversations c JOIN accounts a ON a.id = c.account_id WHERE c.id = $1 LIMIT 1`,
      [payload.cid],
    );
    if (planRow.rows[0]) {
      const limits = await getPlanLimits(pg, planRow.rows[0].plan, planRow.rows[0].account_id);
      if (!hasPlanFeature(limits, 'voice_calls')) {
        res.status(402).json({ error: 'Voice and video calls are not included in this workspace’s plan.', code: 'FEATURE_NOT_INCLUDED', feature: 'voice_calls' });
        return;
      }
    }
    const rkCfg = await loadRealtimeKitConfig(pg);
    if (!realtimeKitConfigured(rkCfg)) {
      res.status(503).json({
        error: 'Voice/video calls are not configured on this server yet — a super admin adds Cloudflare RealtimeKit under Services → Platform apps.',
        code: 'REALTIMEKIT_NOT_CONFIGURED',
      });
      return;
    }
    const state = await getWidgetConversationState(pg, payload);
    if (!state) { res.status(404).json({ error: 'Conversation not found' }); return; }
    const convRes = await pg.query<{
      id: string; account_id: string; workspace_id: string | null; subject: string | null;
      participant_data: Record<string, unknown> | null; metadata: Record<string, unknown> | null; platform: string;
    }>(
      `SELECT c.id, c.account_id, c.workspace_id, c.subject, c.participant_data, c.metadata, ch.platform
       FROM conversations c JOIN channels ch ON ch.id = c.channel_id
       WHERE c.id = $1 AND ch.platform = 'website' AND ch.platform_metadata->>'widgetKey' = $2 LIMIT 1`,
      [payload.cid, payload.sk],
    );
    const conv = convRes.rows[0];
    if (!conv) { res.status(404).json({ error: 'Conversation not found' }); return; }
    const meta = (conv.metadata ?? {}) as { videoMeeting?: { meetingId?: string } };
    let meetingId = meta.videoMeeting?.meetingId;
    if (!meetingId) {
      meetingId = await createRealtimeKitMeeting(conv.subject ? `ConvoCX call — ${conv.subject}` : 'ConvoCX voice/video call', rkCfg);
      await pg.query(
        `UPDATE conversations
         SET metadata = COALESCE(metadata, '{}'::jsonb)
             || jsonb_build_object('videoMeeting', jsonb_build_object('meetingId', $2::text, 'createdAt', to_jsonb(NOW())))
             || jsonb_build_object('widgetOptions', COALESCE(metadata->'widgetOptions', '{}'::jsonb) || '{"allowScreenShare": true}'::jsonb),
             updated_at = NOW()
         WHERE id = $1`,
        [conv.id, meetingId],
      );
    }
    const callRequestId = randomUUID();
    const participantName = String(conv.participant_data?.name ?? 'Website visitor').slice(0, 120);
    const inserted = await pg.query<{ id: string }>(
      `INSERT INTO messages (conversation_id, external_id, direction, body, metadata, sender_data, workspace_id)
       VALUES ($1, $2, 'inbound', $3, $4::jsonb, $5::jsonb, $6) RETURNING id`,
      [
        conv.id,
        `callrequest:${callRequestId}`,
        '📞 Customer requested a voice/video call',
        JSON.stringify({ callRequest: { callRequestId, status: 'ringing', meetingId, createdAt: new Date().toISOString() } }),
        JSON.stringify({ name: participantName, type: 'contact' }),
        conv.workspace_id,
      ],
    );
    await pg.query('UPDATE conversations SET last_message_at = NOW(), updated_at = NOW() WHERE id = $1', [conv.id]);
    const redis = req.app.locals.redis as RedisClientType | undefined;
    if (redis) {
      const evt = JSON.stringify({
        type: 'new_message',
        message: {
          id: inserted.rows[0]?.id, conversation_id: conv.id, direction: 'inbound',
          body: '📞 Customer requested a voice/video call',
          metadata: { callRequest: { callRequestId, status: 'ringing', meetingId } },
          created_at: new Date().toISOString(),
        },
      });
      await Promise.all([
        redis.publish(`conversation:${conv.id}:messages`, evt).catch(() => undefined),
        redis.publish(`account:${conv.account_id}:updates`, evt).catch(() => undefined),
      ]);
    }
    res.status(201).json({ ok: true, meetingId, callRequestId });
  } catch (err) {
    logger.error({ err }, 'Widget request-call failed');
    res.status(502).json({ error: err instanceof Error ? err.message : 'Could not request a call', code: 'REALTIMEKIT_FAILED' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
widgetRouter.post('/join-video', async (req: Request, res: Response) => {
  const payload = bearerVisitor(req);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or missing visitor token' });
    return;
  }
  const pg = req.app.locals.pg as Pool;
  // Voice/video calls are a plan feature; check the conversation's workspace plan.
  try {
    const planRow = await pg.query<{ plan: string; account_id: string }>(
      `SELECT a.plan, c.account_id FROM conversations c JOIN accounts a ON a.id = c.account_id WHERE c.id = $1 LIMIT 1`,
      [payload.cid],
    );
    if (planRow.rows[0]) {
      const limits = await getPlanLimits(pg, planRow.rows[0].plan, planRow.rows[0].account_id);
      if (!hasPlanFeature(limits, 'voice_calls')) {
        res.status(402).json({ error: 'Voice and video calls are not included in this workspace’s plan.', code: 'FEATURE_NOT_INCLUDED', feature: 'voice_calls' });
        return;
      }
    }
  } catch { /* fall through to config check */ }
  const rkCfg = await loadRealtimeKitConfig(pg);
  if (!realtimeKitConfigured(rkCfg)) {
    res.status(503).json({ error: 'Video calls are not configured on this server yet.', code: 'REALTIMEKIT_NOT_CONFIGURED' });
    return;
  }
  try {
    const state = await getWidgetConversationState(pg, payload);
    if (!state?.videoMeetingId) {
      res.status(403).json({ error: 'No video call is active in this chat yet — ask our team to start one.', code: 'VIDEO_NOT_STARTED' });
      return;
    }
    if (!state.options.allowScreenShare) {
      res.status(403).json({ error: 'Video and screen sharing are not enabled in this chat yet.', code: 'VIDEO_NOT_ENABLED' });
      return;
    }
    const { rows } = await pg.query<{ participant_data: Record<string, unknown> | null }>(
      'SELECT participant_data FROM conversations WHERE id = $1 LIMIT 1',
      [payload.cid],
    );
    const name = String(rows[0]?.participant_data?.name ?? 'Visitor').slice(0, 120);
    const participant = await addRealtimeKitParticipant(state.videoMeetingId, {
      customParticipantId: `visitor-${payload.cid}`,
      name,
      presetName: rkCfg.presetParticipant,
    }, rkCfg);
    res.json({ meetingId: state.videoMeetingId, authToken: participant.authToken });
  } catch (err) {
    logger.error({ err }, 'Widget join-video failed');
    res.status(502).json({ error: err instanceof Error ? err.message : 'Could not join the video call', code: 'REALTIMEKIT_FAILED' });
  }
});

// CSAT rating from the widget (customer-ended chats invite a rating in-widget).
const widgetCsatSchema = z.object({
  rating: z.number().int().min(1).max(5),
  feedback: z.string().max(1000).optional(),
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
widgetRouter.post('/csat', validate(widgetCsatSchema), async (req: Request, res: Response) => {
  const payload = bearerVisitor(req);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or missing visitor token' });
    return;
  }
  const pg = req.app.locals.pg as Pool;
  const { rating, feedback } = req.body as { rating: number; feedback?: string };
  try {
    const { rows } = await pg.query<{ account_id: string; workspace_id: string | null }>(
      'SELECT account_id, workspace_id FROM conversations WHERE id = $1 LIMIT 1',
      [payload.cid],
    );
    const conv = rows[0];
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    const csatCfg = await getCsatConfig(pg, conv.workspace_id);
    if (!csatCfg.enabled) {
      res.status(403).json({ error: 'CSAT is disabled for this workspace', code: 'CSAT_DISABLED' });
      return;
    }
    await pg.query(
      `INSERT INTO csat_responses (conversation_id, account_id, workspace_id, rating, feedback)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (conversation_id) DO UPDATE SET rating = $4, feedback = $5`,
      [payload.cid, conv.account_id, conv.workspace_id, rating, feedback?.trim() || null],
    );
    res.json({ recorded: true });
  } catch (err) {
    logger.error({ err }, 'Widget CSAT submit failed');
    res.status(500).json({ error: 'Failed to record rating' });
  }
});
