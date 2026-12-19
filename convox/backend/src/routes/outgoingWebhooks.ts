/**
 * Outgoing webhooks (AllPost-parity) — CRUD + dispatch.
 *
 * Workspaces register callback URLs and pick events; the dispatcher POSTs
 * JSON payloads signed with the webhook's secret (X-ConvoCX-Signature:
 * sha256=<hex hmac>) and records each attempt in webhook_deliveries.
 *
 * Events emitted by the app:
 *   conversation.created, message.sent, message.received,
 *   conversation.resolved, campaign.sent, channel.connected, channel.deleted
 */
import { Router, Response } from 'express';
import type { Pool } from 'pg';
import crypto from 'crypto';
import type { AuthenticatedRequest } from '../middleware/types';
import type { Db } from '../services/conversations';
import { logger } from '../config/logger';
import { authMiddleware } from '../middleware/auth';
import { denyIfMissingPermissionOrAdmin } from '../middleware/permissions';
import { moduleGate } from '../services/workspaceModules';
import { getPlanLimits, hasPlanFeature } from '../services/planLimits';

export const outgoingWebhooksRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outgoingWebhooksRouter.use(authMiddleware(true));
outgoingWebhooksRouter.use(moduleGate('webhooks'));

export type WebhookEvent =
  | 'conversation.created'
  | 'message.sent'
  | 'message.received'
  | 'conversation.resolved'
  | 'campaign.sent'
  | 'channel.connected'
  | 'channel.deleted'
  | 'user.created'
  | 'workspace.created';

export const WEBHOOK_EVENTS: WebhookEvent[] = [
  'conversation.created',
  'message.sent',
  'message.received',
  'conversation.resolved',
  'campaign.sent',
  'channel.connected',
  'channel.deleted',
  'user.created',
  'workspace.created',
];

interface OutgoingWebhookRow {
  id: string;
  account_id: string;
  workspace_id: string | null;
  name: string;
  url: string;
  method: string;
  content_type: string;
  max_attempts: number;
  active: boolean;
  secret: string | null;
  events: string[];
  created_at: string;
}

// ── CRUD ────────────────────────────────────────────────────────────────

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outgoingWebhooksRouter.get('/', async (req: AuthenticatedRequest, res: Response) => {
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);
  try {
    const { rows } = await pg.query<OutgoingWebhookRow & { last_delivery_status?: string | null; last_delivery_code?: number | null; last_delivery_at?: string | null }>(
      `SELECT w.*, ld.status AS last_delivery_status, ld.response_code AS last_delivery_code, ld.created_at AS last_delivery_at
       FROM outgoing_webhooks w
       LEFT JOIN LATERAL (
         SELECT status, response_code, created_at FROM webhook_deliveries d
         WHERE d.webhook_id = w.id ORDER BY d.created_at DESC LIMIT 1
       ) ld ON TRUE
       WHERE w.account_id = $1 ORDER BY w.created_at ASC`,
      [req.auth!.accountId],
    );
    res.json({
      webhooks: rows.map((w) => ({
        id: w.id,
        name: w.name,
        url: w.url,
        method: w.method,
        contentType: w.content_type,
        maxAttempts: w.max_attempts,
        active: w.active,
        hasSecret: !!w.secret,
        events: w.events ?? [],
        createdAt: w.created_at ?? null,
        lastDelivery: w.last_delivery_status ? {
          status: w.last_delivery_status,
          responseCode: w.last_delivery_code ?? null,
          createdAt: w.last_delivery_at ?? null,
        } : null,
      })),
    });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to list outgoing webhooks');
    res.status(500).json({ error: 'Failed to list webhooks' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outgoingWebhooksRouter.post('/', async (req: AuthenticatedRequest, res: Response) => {
  if (denyIfMissingPermissionOrAdmin(req, res, 'api.manage')) return;
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);
  const { name, url, method = 'POST', contentType = 'application/json', maxAttempts = 3, active = true, secret, events = [] } = req.body as Record<string, unknown>;
  if (!name || !url) {
    res.status(422).json({ error: 'Name and Callback URL are required' });
    return;
  }
  if (!/^https?:\/\//i.test(String(url))) {
    res.status(422).json({ error: 'Callback URL must start with http(s)://' });
    return;
  }
  const planLimits = await getPlanLimits(pg as unknown as Pool, req.auth!.plan.tier, req.auth!.accountId);
  if (!hasPlanFeature(planLimits, 'webhooks')) {
    res.status(402).json({ error: 'The \'webhooks\' feature is not included in your current plan. Upgrade your plan to use it.', code: 'FEATURE_NOT_INCLUDED', feature: 'webhooks' });
    return;
  }
  const validEvents = (events as string[]).filter((e) => WEBHOOK_EVENTS.includes(e as WebhookEvent));
  try {
    const { rows } = await pg.query<OutgoingWebhookRow>(
      `INSERT INTO outgoing_webhooks (account_id, workspace_id, name, url, method, content_type, max_attempts, active, secret, events, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
      [
        req.auth!.accountId,
        req.auth!.workspaceId,
        String(name).slice(0, 160),
        String(url),
        String(method) === 'PUT' ? 'PUT' : 'POST',
        String(contentType).slice(0, 60),
        Math.max(1, Math.min(10, Number(maxAttempts) || 3)),
        !!active,
        secret ? String(secret) : null,
        validEvents,
        req.auth!.userId,
      ],
    );
    const w = rows[0];
    res.status(201).json({ webhook: { id: w.id, name: w.name, url: w.url, active: w.active, events: w.events } });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to create outgoing webhook');
    res.status(500).json({ error: 'Failed to create webhook' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outgoingWebhooksRouter.patch('/:id', async (req: AuthenticatedRequest, res: Response) => {
  if (denyIfMissingPermissionOrAdmin(req, res, 'api.manage')) return;
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);
  const { name, url, active, secret, events, maxAttempts } = req.body as Record<string, unknown>;
  try {
    const sets: string[] = ['updated_at = NOW()'];
    const values: unknown[] = [];
    let i = 1;
    if (name !== undefined) { sets.push(`name = $${i++}`); values.push(String(name).slice(0, 160)); }
    if (url !== undefined) { sets.push(`url = $${i++}`); values.push(String(url)); }
    if (active !== undefined) { sets.push(`active = $${i++}`); values.push(!!active); }
    if (secret !== undefined) { sets.push(`secret = $${i++}`); values.push(secret ? String(secret) : null); }
    if (events !== undefined) {
      sets.push(`events = $${i++}`);
      values.push((events as string[]).filter((e) => WEBHOOK_EVENTS.includes(e as WebhookEvent)));
    }
    if (maxAttempts !== undefined) { sets.push(`max_attempts = $${i++}`); values.push(Math.max(1, Math.min(10, Number(maxAttempts) || 3))); }
    values.push(req.params.id, req.auth!.accountId);
    const { rows } = await pg.query<OutgoingWebhookRow>(
      `UPDATE outgoing_webhooks SET ${sets.join(', ')} WHERE id = $${i++} AND account_id = $${i++} RETURNING *`,
      values,
    );
    if (rows.length === 0) {
      res.status(404).json({ error: 'Webhook not found' });
      return;
    }
    res.json({ webhook: { id: rows[0].id, name: rows[0].name, active: rows[0].active } });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to update outgoing webhook');
    res.status(500).json({ error: 'Failed to update webhook' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outgoingWebhooksRouter.delete('/:id', async (req: AuthenticatedRequest, res: Response) => {
  if (denyIfMissingPermissionOrAdmin(req, res, 'api.manage')) return;
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);
  try {
    const { rowCount } = await pg.query(
      'DELETE FROM outgoing_webhooks WHERE id = $1 AND account_id = $2',
      [req.params.id, req.auth!.accountId],
    );
    if (!rowCount) {
      res.status(404).json({ error: 'Webhook not found' });
      return;
    }
    res.json({ deleted: true });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to delete outgoing webhook');
    res.status(500).json({ error: 'Failed to delete webhook' });
  }
});

// POST /:id/test — send a test delivery immediately and record it.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outgoingWebhooksRouter.post('/:id/test', async (req: AuthenticatedRequest, res: Response) => {
  if (denyIfMissingPermissionOrAdmin(req, res, 'api.manage')) return;
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);
  try {
    const wRes = await pg.query<OutgoingWebhookRow>(
      'SELECT * FROM outgoing_webhooks WHERE id = $1 AND account_id = $2',
      [req.params.id, req.auth!.accountId],
    );
    const w = wRes.rows[0];
    if (!w) {
      res.status(404).json({ error: 'Webhook not found' });
      return;
    }
    const event = (w.events ?? [])[0] ?? 'conversation.created';
    const body = JSON.stringify({
      event,
      workspaceId: req.auth!.workspaceId ?? w.workspace_id ?? null,
      data: { test: true, message: 'Test delivery from ConvoCX', webhookId: w.id },
      timestamp: new Date().toISOString(),
    });
    const headers: Record<string, string> = { 'Content-Type': w.content_type || 'application/json' };
    if (w.secret) headers['X-ConvoCX-Signature'] = 'sha256=' + crypto.createHmac('sha256', w.secret).update(body).digest('hex');
    let code: number | null = null;
    let responseBody: string | null = null;
    let error = '';
    let ok = false;
    try {
      const fetchRes = await fetch(w.url, { method: w.method || 'POST', headers, body });
      code = fetchRes.status;
      try { responseBody = (await fetchRes.text()).slice(0, 4000); } catch { /* ignore */ }
      if (fetchRes.ok) ok = true;
      else error = `HTTP ${fetchRes.status}`;
    } catch (err: unknown) {
      error = err instanceof Error ? err.message : 'delivery failed';
    }
    const inserted = await pg.query<{ id: string; event: string; status: string; response_code: number | null; response_body: string | null; error: string | null; attempt: number; created_at: string }>(
      `INSERT INTO webhook_deliveries (webhook_id, event, payload, status, response_code, response_body, error, attempt)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 1)
       RETURNING id, event, status, response_code, response_body, error, attempt, created_at`,
      [w.id, event, body.slice(0, 20000), ok ? 'delivered' : 'failed', code, responseBody, error || null],
    );
    res.status(201).json({ delivery: inserted.rows[0] });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to send test webhook');
    res.status(500).json({ error: 'Failed to send test webhook' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outgoingWebhooksRouter.get('/:id/deliveries', async (req: AuthenticatedRequest, res: Response) => {
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);
  try {
    const owned = await pg.query('SELECT 1 FROM outgoing_webhooks WHERE id = $1 AND account_id = $2', [req.params.id, req.auth!.accountId]);
    if (owned.rows.length === 0) {
      res.status(404).json({ error: 'Webhook not found' });
      return;
    }
    const statusFilter = String(req.query.status ?? '');
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const { rows } = statusFilter === 'delivered' || statusFilter === 'failed'
      ? await pg.query(
          `SELECT id, event, status, response_code, response_body, error, attempt, payload, created_at
           FROM webhook_deliveries WHERE webhook_id = $1 AND status = $2 ORDER BY created_at DESC LIMIT $3`,
          [req.params.id, statusFilter, limit],
        )
      : await pg.query(
          `SELECT id, event, status, response_code, response_body, error, attempt, payload, created_at
           FROM webhook_deliveries WHERE webhook_id = $1 ORDER BY created_at DESC LIMIT $2`,
          [req.params.id, limit],
        );
    res.json({ deliveries: rows });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to list webhook deliveries');
    res.status(500).json({ error: 'Failed to list deliveries' });
  }
});

// POST /:id/deliveries/:deliveryId/resend — re-send one stored payload to
// the webhook URL (Mixpost WebhookDeliveries "Resend" parity). Single
// attempt, recorded as a new delivery row with attempt = previous max + 1.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
outgoingWebhooksRouter.post('/:id/deliveries/:deliveryId/resend', async (req: AuthenticatedRequest, res: Response) => {
  if (denyIfMissingPermissionOrAdmin(req, res, 'api.manage')) return;
  const pg: Db = req.db ?? (req.app.locals.pg as Pool);
  try {
    const wRes = await pg.query<OutgoingWebhookRow>(
      'SELECT * FROM outgoing_webhooks WHERE id = $1 AND account_id = $2',
      [req.params.id, req.auth!.accountId],
    );
    const w = wRes.rows[0];
    if (!w) {
      res.status(404).json({ error: 'Webhook not found' });
      return;
    }
    const dRes = await pg.query<{ id: string; event: string; payload: string | null; attempt: number }>(
      'SELECT id, event, payload, attempt FROM webhook_deliveries WHERE id = $1 AND webhook_id = $2',
      [req.params.deliveryId, req.params.id],
    );
    const orig = dRes.rows[0];
    if (!orig || !orig.payload) {
      res.status(404).json({ error: 'Delivery not found (or payload unavailable)' });
      return;
    }
    const headers: Record<string, string> = { 'Content-Type': w.content_type || 'application/json' };
    if (w.secret) {
      headers['X-ConvoCX-Signature'] = 'sha256=' + crypto.createHmac('sha256', w.secret).update(orig.payload).digest('hex');
    }
    let code: number | null = null;
    let responseBody: string | null = null;
    let error = '';
    let ok = false;
    try {
      const fetchRes = await fetch(w.url, { method: w.method || 'POST', headers, body: orig.payload });
      code = fetchRes.status;
      try { responseBody = (await fetchRes.text()).slice(0, 4000); } catch { /* ignore */ }
      if (fetchRes.ok) ok = true;
      else error = `HTTP ${fetchRes.status}`;
    } catch (err: unknown) {
      error = err instanceof Error ? err.message : 'delivery failed';
    }
    const inserted = await pg.query<{ id: string; status: string; response_code: number | null; created_at: string }>(
      `INSERT INTO webhook_deliveries (webhook_id, event, payload, status, response_code, response_body, error, attempt)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, status, response_code, created_at`,
      [w.id, orig.event, orig.payload.slice(0, 20000), ok ? 'delivered' : 'failed', code, responseBody, error || null, (orig.attempt ?? 1) + 1],
    );
    logger.info({ webhookId: w.id, deliveryId: inserted.rows[0].id, ok }, 'Webhook delivery resent manually');
    res.status(201).json({ delivery: inserted.rows[0] });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to resend webhook delivery');
    res.status(500).json({ error: 'Failed to resend delivery' });
  }
});

// ── Dispatcher (called from app code, no HTTP route) ────────────────────

interface DeliveryResult { webhookId: string; ok: boolean; error?: string }

/** Fire an event to every active webhook subscribed to it. Never throws. */
export async function dispatchWebhook(
  pool: Pool,
  accountId: string,
  workspaceId: string | null,
  event: WebhookEvent,
  payload: Record<string, unknown>,
): Promise<DeliveryResult[]> {
  let webhooks: OutgoingWebhookRow[] = [];
  try {
    // Workspace webhooks for the account + APP-LEVEL (system) webhooks
    // (account_id IS NULL) subscribed to the same event.
    const { rows } = await pool.query<OutgoingWebhookRow>(
      `SELECT * FROM outgoing_webhooks
       WHERE active = TRUE AND (account_id = $1 OR account_id IS NULL)`,
      [accountId],
    );
    webhooks = rows.filter((w) => (w.events ?? []).includes(event));
  } catch (err) {
    logger.warn({ err, event }, 'Webhook dispatch lookup failed');
    return [];
  }

  const results: DeliveryResult[] = [];
  for (const w of webhooks) {
    const body = JSON.stringify({ event, workspaceId, data: payload, timestamp: new Date().toISOString() });
    let lastError = '';
    let lastCode: number | null = null;
    let lastResponseBody: string | null = null;
    let ok = false;

    for (let attempt = 1; attempt <= Math.max(1, w.max_attempts); attempt++) {
      try {
        const headers: Record<string, string> = { 'Content-Type': w.content_type || 'application/json' };
        if (w.secret) {
          headers['X-ConvoCX-Signature'] = 'sha256=' + crypto.createHmac('sha256', w.secret).update(body).digest('hex');
        }
        const res = await fetch(w.url, { method: w.method || 'POST', headers, body });
        lastCode = res.status;
        try { lastResponseBody = (await res.text()).slice(0, 4000); } catch { /* body unreadable */ }
        if (res.ok) {
          ok = true;
          lastError = '';
        } else {
          lastError = `HTTP ${res.status}`;
        }
      } catch (err: unknown) {
        lastError = err instanceof Error ? err.message : 'delivery failed';
      }
      try {
        await pool.query(
          `INSERT INTO webhook_deliveries (webhook_id, event, payload, status, response_code, response_body, error, attempt)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [w.id, event, body.slice(0, 20000), ok ? 'delivered' : 'failed', lastCode, lastResponseBody, lastError || null, attempt],
        );
      } catch {
        // delivery log is best-effort
      }
      if (ok) break;
    }
    results.push({ webhookId: w.id, ok, error: ok ? undefined : lastError });
  }
  return results;
}
