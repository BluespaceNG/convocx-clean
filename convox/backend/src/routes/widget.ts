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
import { validate } from '../validation';
import { ingestWidgetMessage, getWidgetConfig } from '../services/widget';
import { lookupIpLocation } from '../services/geoIp';
import { evaluateAutomation } from '../services/automation';
import { maybeAutoReply } from '../services/autoReply';
import { notifyNewInboundMessage } from '../services/push';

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
    .optional(),
  body: z.string().min(1, 'message body is required').max(5000),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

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
    const { siteKey, visitor, body, metadata } = req.body;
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
        const location = await lookupIpLocation(ip ?? null);
        if (!location) return;
        await pg.query(
          `UPDATE conversations
           SET participant_data = COALESCE(participant_data, '{}'::jsonb) || $2::jsonb
           WHERE id = $1`,
          [ingest.conversation_id, JSON.stringify({ geoLocation: location, ...(ip ? { ipAddress: ip } : {}) })],
        );
        await pg.query(
          `UPDATE contacts SET location = $2, updated_at = NOW()
           WHERE (location IS NULL OR location = '')
             AND id IN (
               SELECT ci.contact_id FROM contact_identities ci
               JOIN conversations c ON c.channel_id = ci.channel_id
               WHERE c.id = $1
             )`,
          [ingest.conversation_id, location],
        );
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
    const msgEvent = JSON.stringify({
      type: 'new_message',
      message: {
        id: ingest.message_id,
        conversation_id: ingest.conversation_id,
        direction: 'inbound',
        body,
        sender_data: { name: visitor?.name ?? '', source: 'widget' },
        created_at: new Date().toISOString(),
      },
    });
    const convoEvent = JSON.stringify({
      type: 'conversation_updated',
      conversation: {
        id: ingest.conversation_id,
        last_message_preview: body.slice(0, 120),
        last_message_at: new Date().toISOString(),
      },
    });

    await Promise.all([
      redis.publish(`conversation:${ingest.conversation_id}:messages`, msgEvent),
      redis.publish(`conversation:${ingest.conversation_id}:updates`, convoEvent),
      redis.publish(`account:${ingest.account_id}:updates`, convoEvent),
    ].map((p) => p.catch((e) => logger.error({ err: e }, 'Widget Redis publish failed'))));

    res.status(201).json({
      ok: true,
      conversation_id: ingest.conversation_id,
      message_id: ingest.message_id,
    });
  } catch (err: unknown) {
    const statusCode = (err as { statusCode?: number }).statusCode ?? 500;
    logger.warn({ err }, `Widget message ingest failed (${statusCode})`);
    res.status(statusCode).json({ error: (err as Error).message || 'Widget message ingest failed' });
  }
});