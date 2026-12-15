import { Router, Response } from 'express';
import { Request } from 'express';
import type { Pool } from 'pg';
import { logger } from '../config/logger';
import { authMiddleware } from '../middleware/auth';
import { config } from '../config';
import {
  parseMetaWebhookEvents,
  findMetaChannel,
  ingestMetaEvent,
  applyMetaReaction,
  applyMetaReceipt,
} from '../services/metaWebhook';
import {
  parseWhatsAppWebhookEvents,
  parseWhatsAppStatusEvents,
  parseWhatsAppCallEvents,
  ingestWhatsAppCallEvent,
  findWhatsAppChannel,
  ingestWhatsAppEvent,
} from '../services/whatsappWebhook';

export const webhooksRouter: Router = Router();

// LEGAL CLEAN-ROOM: external inbox provider removed.
// The legacy /portal path now returns 410 Gone so old provider configs
// fail loudly instead of silently succeeding. Native provider webhooks
// (Meta/WhatsApp/Telegram/TikTok) are served as separate routes under
// /api/webhooks/<provider> with HMAC verification per provider.

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
webhooksRouter.post('/portal', async (_req: Request, res: Response) => {
  logger.warn('Legacy /webhooks/portal called after provider removal');
  res.status(410).json({
    error: 'External inbox provider removed. Use native inbox APIs.',
    code: 'PROVIDER_REMOVED',
  });
});

// ── Meta (Messenger + Instagram) inbound ───────────────────────────────
// No Bearer here by design: Meta calls with HMAC (X-Hub-Signature-256 over
// the raw body, app secret) instead. The human half lives in App Dashboard →
// Webhooks → object Page (+ Instagram) → callback URL
// https://<host>/api/webhooks/meta + the META_WEBHOOK_VERIFY_TOKEN value.
// Until subscribed + verified, DMs never leave Meta (CON-839 covers the
// non-test-user half of that).

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
webhooksRouter.get('/meta', (req: Request, res: Response) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (
    mode === 'subscribe' &&
    typeof token === 'string' &&
    token &&
    token === config.meta.webhookVerifyToken &&
    typeof challenge === 'string'
  ) {
    res.status(200).send(challenge);
    return;
  }
  res.status(403).json({ error: 'Webhook verification failed' });
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
webhooksRouter.post('/meta', async (req: Request, res: Response) => {
  const pg: Pool = (req as Request & { app: { locals: { pg: Pool } } }).app.locals.pg;
  const redis = (req as Request & { app: { locals: { redis?: import('redis').RedisClientType } } }).app.locals.redis;
  try {
    const rawBody = (req as unknown as Record<string, unknown>).rawBody as Buffer | undefined;
    const signature = req.headers['x-hub-signature-256'] as string | undefined;
    const { verifyMetaWebhookSignature } = await import('../services/metaGraph');
    if (!rawBody || !verifyMetaWebhookSignature(rawBody, signature)) {
      res.status(401).json({ error: 'Invalid webhook signature' });
      return;
    }
    const events = parseMetaWebhookEvents(req.body);
    // Meta retries until 200 — acknowledge first, ingest after.
    res.status(200).json({ received: true, events: events.length });
    for (const event of events) {
      try {
        const pageId = event.pageId;
        const channel = await findMetaChannel(pg, pageId);
        if (!channel) {
          logger.warn({ pageId }, 'Meta event for unknown page — channel not connected?');
          continue;
        }
        if (event.kind === 'message') {
          const result = await ingestMetaEvent(pg, redis, channel, event);
          if (result.created) {
            logger.info({ channelId: channel.id, messageId: result.messageId }, 'Meta inbound message ingested');
          }
        } else if (event.kind === 'reaction') {
          const applied = await applyMetaReaction(pg, redis, channel, event);
          if (applied) logger.info({ channelId: channel.id, mid: event.mid }, 'Meta reaction applied');
        } else {
          await applyMetaReceipt(pg, channel, event);
          logger.info({ channelId: channel.id, receipt: event.receipt }, 'Meta receipt applied');
        }
      } catch (err) {
        logger.error({ err, pageId: event.pageId }, 'Meta event ingest failed');
      }
    }
  } catch (err) {
    logger.error({ err }, 'Meta webhook handling failed');
    // Still 200 if headers not sent? No — errors here are ours, not Meta's.
    if (!res.headersSent) res.status(500).json({ error: 'Webhook handling failed' });
  }
});

// ── WhatsApp Cloud API inbound ─────────────────────────────────────────
// Same verify-token/HMAC contract as /meta (one Meta app, one secret), but a
// separate object subscription: App Dashboard → Webhooks → WhatsApp Business
// Account → callback URL https://<host>/api/webhooks/whatsapp. Until this is
// subscribed, WhatsApp DMs never leave Meta — the embedded connect alone only
// provisions sending.

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
webhooksRouter.get('/whatsapp', (req: Request, res: Response) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (
    mode === 'subscribe' &&
    typeof token === 'string' &&
    token &&
    token === config.meta.webhookVerifyToken &&
    typeof challenge === 'string'
  ) {
    res.status(200).send(challenge);
    return;
  }
  res.status(403).json({ error: 'Webhook verification failed' });
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
webhooksRouter.post('/whatsapp', async (req: Request, res: Response) => {
  const pg: Pool = (req as Request & { app: { locals: { pg: Pool } } }).app.locals.pg;
  const redis = (req as Request & { app: { locals: { redis?: import('redis').RedisClientType } } }).app.locals.redis;
  try {
    const rawBody = (req as unknown as Record<string, unknown>).rawBody as Buffer | undefined;
    const signature = req.headers['x-hub-signature-256'] as string | undefined;
    const { verifyMetaWebhookSignature } = await import('../services/metaGraph');
    if (!rawBody || !verifyMetaWebhookSignature(rawBody, signature)) {
      res.status(401).json({ error: 'Invalid webhook signature' });
      return;
    }
    const events = parseWhatsAppWebhookEvents(req.body);
    const statusEvents = parseWhatsAppStatusEvents(req.body);
    const callEvents = parseWhatsAppCallEvents(req.body);
    res.status(200).json({ received: true, events: events.length + statusEvents.length + callEvents.length });
    // Outbound receipts (WhatsApp statuses: sent/delivered/read) — Chatwoot
    // read-receipt parity on the message timeline.
    for (const st of statusEvents) {
      try {
        if (st.status === 'delivered') {
          await pg.query(
            "UPDATE messages SET delivered_at = COALESCE(delivered_at, to_timestamp($2)) WHERE external_id = $1 AND direction = 'outbound' AND delivered_at IS NULL",
            [st.messageId, Math.floor(st.timestamp / 1000)],
          );
        } else if (st.status === 'read') {
          await pg.query(
            "UPDATE messages SET read_at = COALESCE(read_at, to_timestamp($2)), delivered_at = COALESCE(delivered_at, to_timestamp($2)) WHERE external_id = $1 AND direction = 'outbound'",
            [st.messageId, Math.floor(st.timestamp / 1000)],
          );
        }
      } catch (err) {
        logger.warn({ err, wamid: st.messageId }, 'WhatsApp status update failed');
      }
    }
    for (const event of events) {
      try {
        const channel = await findWhatsAppChannel(pg, event);
        if (!channel) {
          logger.warn({ phoneNumberId: event.phoneNumberId }, 'WhatsApp event for unknown number — channel not connected?');
          continue;
        }
        const result = await ingestWhatsAppEvent(pg, redis, channel, event);
        if (result.created) {
          logger.info({ channelId: channel.id, messageId: result.messageId }, 'WhatsApp inbound message ingested');
        }
      } catch (err) {
        logger.error({ err, phoneNumberId: event.phoneNumberId }, 'WhatsApp event ingest failed');
      }
    }
    for (const call of callEvents) {
      try {
        const channel = await findWhatsAppChannel(pg, { phoneNumberId: call.phoneNumberId } as never);
        if (!channel) continue;
        const result = await ingestWhatsAppCallEvent(pg, redis, channel, call);
        logger.info({ channelId: channel.id, callId: call.callId, status: call.status, created: result.created }, 'WhatsApp call event ingested');
      } catch (err) {
        logger.error({ err, callId: call.callId }, 'WhatsApp call ingest failed');
      }
    }
  } catch (err) {
    logger.error({ err }, 'WhatsApp webhook handling failed');
    if (!res.headersSent) res.status(500).json({ error: 'Webhook handling failed' });
  }
});

// ── Integration webhook sink (WooCommerce, Shopify, Paystack, …) ─────
// Generic receiver for integration providers configured on the Integrations
// page. Every delivery is stored so the UI can show a live deliveries log
// and providers can be verified against real traffic. HMAC verification is
// provider-specific and applied downstream once credentials exist.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
webhooksRouter.post('/integrations/:provider', async (req: Request, res: Response) => {
  const pg: Pool = (req as Request & { app: { locals: { pg: Pool } } }).app.locals.pg;
  const provider = String(req.params.provider || 'custom').slice(0, 40);
  try {
    const event = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
    const { rows } = await pg.query<{ id: string }>(
      `INSERT INTO integration_events (provider, payload, created_at)
       VALUES ($1, $2, NOW()) RETURNING id`,
      [provider, event.slice(0, 20000)],
    );
    logger.info({ provider, eventId: rows[0]?.id }, 'Integration webhook received');
    // Providers expect a quick 200 — Paystack sends {status:true}-style checks.
    res.json({ received: true, eventId: rows[0]?.id });
  } catch (err) {
    logger.error({ err, provider }, 'Failed to store integration webhook event');
    res.status(500).json({ error: 'Failed to store webhook event' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
webhooksRouter.get('/integrations/:provider/events', authMiddleware(true), async (req: Request, res: Response) => {
  const pg: Pool = (req as Request & { app: { locals: { pg: Pool } } }).app.locals.pg;
  const provider = String(req.params.provider || 'custom').slice(0, 40);
  try {
    const { rows } = await pg.query(
      `SELECT id, provider, payload, created_at FROM integration_events
       WHERE provider = $1 ORDER BY created_at DESC LIMIT 20`,
      [provider],
    );
    res.json({ events: rows });
  } catch (err) {
    logger.error({ err, provider }, 'Failed to list integration webhook events');
    res.status(500).json({ error: 'Failed to list events' });
  }
});
