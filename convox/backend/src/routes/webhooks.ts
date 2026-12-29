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
import { decryptCredentials } from '../utils/crypto';
import {
  extractCustomer,
  matchOrCreateContact,
  verifyPaystackSignature,
  verifyPaystackSignedHeader,
  verifyShopifySignature,
  verifyWooSignature,
  verifyStripeSignature,
  verifyBachsSignature,
  verifyPaddleSignature,
  getPlatformIntegrationConfig,
} from '../services/integrations';
import { eventTypeOf } from '../services/integrationRecords';
import { isLeadProvider, ingestLeadWebhook } from '../services/leadIngest';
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

// ── Telegram inbound webhook (push delivery) ───────────────────────────
// Per-channel URL carries the generated secret path segment and Telegram also
// sends X-Telegram-Bot-Api-Secret-Token (setWebhook secret_token). No auth
// header by design; invalid secrets are rejected with 403.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
webhooksRouter.post('/telegram/:channelId/:secret', async (req: Request, res: Response) => {
  const pg: Pool = (req as Request & { app: { locals: { pg: Pool } } }).app.locals.pg;
  const redis = (req as Request & { app: { locals: { redis?: import('redis').RedisClientType } } }).app.locals.redis;
  try {
    const { handleTelegramWebhook } = await import('../services/telegramIngest');
    const headerSecret = req.headers['x-telegram-bot-api-secret-token'];
    const result = await handleTelegramWebhook(
      pg,
      redis,
      String(req.params.channelId),
      String(req.params.secret),
      typeof headerSecret === 'string' ? headerSecret : undefined,
      req.body,
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error || 'Telegram webhook rejected' });
      return;
    }
    res.status(200).json({ ok: true, newMessages: result.newMessages });
  } catch (err) {
    logger.error({ err }, 'Telegram webhook failed');
    res.status(500).json({ error: 'Telegram webhook failed' });
  }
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
    res.type('text/plain').send(challenge);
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
    res.type('text/plain').send(challenge);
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
// Per-workspace receiver: /api/webhooks/integrations/<provider>/<token> where
// <token> is the connection's unguessable webhook_token. Signature-verified
// where the provider signs (Paystack HMAC-SHA512, Shopify/Woo HMAC-SHA256),
// stamped with account + connection, and the customer is matched/created as
// a ConvoCX contact by email/phone (same record as the inbox identity).
// The legacy /<provider> form (no token) still lands, unscoped (account
// NULL) — kept for pre-workspace URLs; super admins can inspect those.
// Meta / lead-platform webhook verification (GET hub.challenge).
// Facebook & Instagram Lead Ads verify the callback URL with hub.verify_token.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
webhooksRouter.get('/integrations/:provider/:token', async (req: Request, res: Response) => {
  const provider = String(req.params.provider || '');
  if (!isLeadProvider(provider) && !['facebook', 'instagram'].includes(provider)) {
    res.status(405).json({ error: 'Webhook verification not supported for this provider' });
    return;
  }
  const pg: Pool = (req as Request & { app: { locals: { pg: Pool } } }).app.locals.pg;
  const token = String(req.params.token || '');
  const mode = req.query['hub.mode'];
  const verify = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  try {
    const { rows } = await pg.query<{ credentials: Record<string, unknown> }>(
      `SELECT credentials FROM workspace_integrations
       WHERE webhook_token = $1::uuid AND provider IN ($2, 'facebook-leads', 'instagram-leads') AND status = 'connected' LIMIT 1`,
      [token, provider],
    );
    const creds = rows[0] ? decryptCredentials(rows[0].credentials ?? {}) : {};
    const expected = String(creds.verifyToken || process.env.FACEBOOK_LEADS_VERIFY_TOKEN || config.meta.webhookVerifyToken || '');
    if (mode === 'subscribe' && typeof verify === 'string' && expected && verify === expected && typeof challenge === 'string') {
      res.type('text/plain').send(challenge);
      return;
    }
    res.status(403).json({ error: 'Webhook verification failed' });
  } catch (err) {
    logger.error({ err, provider }, 'Lead webhook verification failed');
    res.status(500).json({ error: 'Webhook verification failed' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
webhooksRouter.post('/integrations/:provider/:token', async (req: Request, res: Response) => {
  const pg: Pool = (req as Request & { app: { locals: { pg: Pool } } }).app.locals.pg;
  const provider = String(req.params.provider || 'custom').slice(0, 40);
  const token = String(req.params.token || '');
  try {
    const { rows } = await pg.query<{
      id: string; account_id: string; workspace_id: string | null; credentials: Record<string, unknown>; connected_by?: string | null;
    }>(
      `SELECT id, account_id, workspace_id, credentials, connected_by FROM workspace_integrations
       WHERE webhook_token = $1::uuid AND provider = $2 AND status = 'connected' LIMIT 1`,
      [token, provider],
    );
    const conn = rows[0];
    if (!conn) {
      res.status(404).json({ error: 'Unknown integration webhook token' });
      return;
    }
    const creds = decryptCredentials(conn.credentials ?? {});
    const rawBody = (req as unknown as { rawBody?: Buffer }).rawBody?.toString('utf8')
      ?? (typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}));
    if (provider === 'paystack' && creds.signingSecret) {
      // New dashboard scheme: Paystack-Signature header, whsec_ signing secret.
      const sig = req.headers['paystack-signature'] as string | undefined;
      if (!verifyPaystackSignedHeader(rawBody, sig, String(creds.signingSecret))) {
        res.status(401).json({ error: 'Invalid Paystack signature' });
        return;
      }
    } else if (provider === 'paystack' && creds.secretKey) {
      const sig = req.headers['x-paystack-signature'] as string | undefined;
      if (!verifyPaystackSignature(rawBody, sig, String(creds.secretKey))) {
        res.status(401).json({ error: 'Invalid Paystack signature' });
        return;
      }
    } else if (provider === 'stripe' && creds.signingSecret) {
      const sig = req.headers['stripe-signature'] as string | undefined;
      if (!verifyStripeSignature(rawBody, sig, String(creds.signingSecret))) {
        res.status(401).json({ error: 'Invalid Stripe signature' });
        return;
      }
    } else if (provider === 'shopify') {
      const platformCfg = await getPlatformIntegrationConfig(pg, 'shopify');
      const secret = platformCfg.oauthClientSecret;
      const sig = req.headers['x-shopify-hmac-sha256'] as string | undefined;
      if (secret && !verifyShopifySignature(rawBody, sig, secret)) {
        res.status(401).json({ error: 'Invalid Shopify signature' });
        return;
      }
    } else if (provider === 'woocommerce' && creds.consumerSecret) {
      const sig = req.headers['x-wc-webhook-signature'] as string | undefined;
      if (!verifyWooSignature(rawBody, sig, String(creds.consumerSecret))) {
        res.status(401).json({ error: 'Invalid WooCommerce signature' });
        return;
      }
    } else if (provider === 'bachs' && creds.signingSecret) {
      const ok = verifyBachsSignature(rawBody, {
        timestamp: req.headers['x-bachs-timestamp'] as string | undefined,
        signature: req.headers['x-bachs-signature'] as string | undefined,
        signatureV2: req.headers['x-bachs-signature-v2'] as string | undefined,
      }, String(creds.signingSecret));
      if (!ok) {
        res.status(401).json({ error: 'Invalid Bachs signature' });
        return;
      }
    } else if (provider === 'paddle' && creds.signingSecret) {
      const ok = verifyPaddleSignature(
        rawBody,
        req.headers['paddle-signature'] as string | undefined,
        String(creds.signingSecret),
      );
      if (!ok) {
        res.status(401).json({ error: 'Invalid Paddle signature' });
        return;
      }
    } else if (provider === 'flutterwave' && creds.secretHash) {
      // Flutterwave signs with the dashboard secret hash (`verif-hash`).
      const sig = req.headers['verif-hash'] as string | undefined;
      if (!sig || sig !== String(creds.secretHash)) {
        res.status(401).json({ error: 'Invalid Flutterwave signature' });
        return;
      }
    }
    const payloadObj = (req.body && typeof req.body === 'object') ? req.body : {};
    if (isLeadProvider(provider)) {
      const result = await ingestLeadWebhook(pg, {
        id: conn.id,
        account_id: conn.account_id,
        workspace_id: conn.workspace_id,
        credentials: creds,
        connected_by: conn.connected_by ?? null,
      }, provider, payloadObj);
      logger.info({ provider, leads: result.results.length }, 'Lead-platform webhook ingested');
      res.json({ received: true, leads: result.results.length, results: result.results });
      return;
    }
    const customer = extractCustomer(provider, payloadObj);
    const contactId = await matchOrCreateContact(pg, {
      accountId: conn.account_id,
      workspaceId: conn.workspace_id,
      provider,
      customer,
    });
    const eventType =
      (req.headers['x-shopify-topic'] as string | undefined) ??
      eventTypeOf(payloadObj) ??
      undefined;
    const { rows: ins } = await pg.query<{ id: string }>(
      `INSERT INTO integration_events (provider, payload, account_id, connection_id, contact_id, event_type, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW()) RETURNING id`,
      [provider, rawBody.slice(0, 20000), conn.account_id, conn.id, contactId, eventType?.slice(0, 80) ?? null],
    );
    logger.info({ provider, eventId: ins[0]?.id, contactId }, 'Workspace integration webhook received');
    res.json({ received: true, eventId: ins[0]?.id });
  } catch (err) {
    logger.error({ err, provider }, 'Failed to store workspace integration webhook event');
    res.status(500).json({ error: 'Failed to store webhook event' });
  }
});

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
  // Legacy unscoped events are platform-level: super admins only.
  // Workspace deliveries live behind /api/integrations/:provider/events.
  const auth = (req as Request & { auth?: { isSuperAdmin?: boolean } }).auth;
  if (!auth?.isSuperAdmin) {
    res.status(403).json({ error: 'Super admin access required for legacy integration events' });
    return;
  }
  const pg: Pool = (req as Request & { app: { locals: { pg: Pool } } }).app.locals.pg;
  const provider = String(req.params.provider || 'custom').slice(0, 40);
  try {
    const { rows } = await pg.query(
      `SELECT id, provider, payload, created_at FROM integration_events
       WHERE provider = $1 AND account_id IS NULL ORDER BY created_at DESC LIMIT 20`,
      [provider],
    );
    res.json({ events: rows });
  } catch (err) {
    logger.error({ err, provider }, 'Failed to list integration webhook events');
    res.status(500).json({ error: 'Failed to list events' });
  }
});
