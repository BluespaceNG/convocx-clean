import { Router, Response } from 'express';
import { Request } from 'express';
import type { Pool } from 'pg';
import { logger } from '../config/logger';
import { authMiddleware } from '../middleware/auth';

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
