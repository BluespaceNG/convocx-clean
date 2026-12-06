import { Router, Response } from 'express';
import { Request } from 'express';
import { logger } from '../config/logger';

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
