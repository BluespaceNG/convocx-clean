/**
 * Web Push subscription endpoints (VAPID).
 * GET    /api/push/vapid-public-key   → { publicKey } (null when unconfigured)
 * POST   /api/push/subscribe          → store this device's subscription
 * DELETE /api/push/unsubscribe        → remove by endpoint
 */
import { Router, Response } from 'express';
import type { Pool } from 'pg';
import { authMiddleware } from '../middleware/auth';
import { AuthenticatedRequest } from '../middleware/types';
import { logger } from '../config/logger';
import { pushConfigured, vapidPublicKey } from '../services/push';

export const pushRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
pushRouter.get('/vapid-public-key', (_req: AuthenticatedRequest, res: Response) => {
  res.json({ publicKey: pushConfigured() ? vapidPublicKey() : null });
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
pushRouter.post('/subscribe', authMiddleware(true), async (req: AuthenticatedRequest, res: Response) => {
  if (!pushConfigured()) {
    res.status(503).json({ error: 'Push notifications are not configured on this server yet', code: 'PUSH_NOT_CONFIGURED' });
    return;
  }
  const pg = req.app.locals.pg as Pool;
  const sub = (req.body as { endpoint?: string; keys?: { p256dh?: string; auth?: string } } | undefined);
  if (!sub?.endpoint || !sub.keys?.p256dh || !sub.keys?.auth) {
    res.status(422).json({ error: 'endpoint and keys.p256dh/auth are required' });
    return;
  }
  try {
    await pg.query(
      `INSERT INTO push_subscriptions (user_id, account_id, endpoint, p256dh, auth, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = $1, account_id = $2, p256dh = $4, auth = $5, user_agent = $6, last_used_at = NOW()`,
      [req.auth!.userId, req.auth!.accountId, sub.endpoint, sub.keys.p256dh, sub.keys.auth, String(req.headers['user-agent'] ?? '').slice(0, 300) || null],
    );
    res.status(201).json({ subscribed: true });
  } catch (err) {
    logger.error({ err }, 'Push subscribe failed');
    res.status(500).json({ error: 'Failed to subscribe to push notifications' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
pushRouter.delete('/unsubscribe', authMiddleware(true), async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const endpoint = String((req.body as { endpoint?: string } | undefined)?.endpoint ?? '');
  if (!endpoint) {
    res.status(422).json({ error: 'endpoint is required' });
    return;
  }
  try {
    await pg.query('DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2', [endpoint, req.auth!.userId]);
    res.json({ unsubscribed: true });
  } catch (err) {
    logger.error({ err }, 'Push unsubscribe failed');
    res.status(500).json({ error: 'Failed to unsubscribe' });
  }
});
