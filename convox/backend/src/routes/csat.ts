/**
 * Public CSAT endpoints (no auth) — the survey link targets the customer.
 * The conversation id is an unguessable uuid; ratings are upsert-once.
 *
 * POST /api/csat/:conversationId  { rating: 1-5, feedback? }
 * GET  /api/csat/:conversationId  → { sent, rating } for the survey page
 * GET  /api/csat                  → workspace rollup (authed, dashboard)
 */
import { Router, Response } from 'express';
import type { Pool } from 'pg';
import { authMiddleware } from '../middleware/auth';
import { AuthenticatedRequest } from '../middleware/types';
import { recordCsatResponse, getCsatStatus, csatSummary } from '../services/csat';
import type { RedisClientType } from 'redis';

export const csatRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
csatRouter.get('/:conversationId', async (req: Request<{ conversationId: string }>, res: Response): Promise<void> => {
  const pg = (req as unknown as { app: { locals: { pg: Pool } } }).app.locals.pg;
  const status = await getCsatStatus(pg, req.params.conversationId);
  res.json(status);
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
csatRouter.post('/:conversationId', async (req: Request<{ conversationId: string }>, res: Response): Promise<void> => {
  const pg = (req as unknown as { app: { locals: { pg: Pool } } }).app.locals.pg;
  const { rating, feedback } = (req.body ?? {}) as { rating?: number; feedback?: string };
  const r = Number(rating);
  if (!Number.isInteger(r) || r < 1 || r > 5) {
    res.status(422).json({ error: 'rating must be an integer 1-5' });
    return;
  }
  const result = await recordCsatResponse(pg, req.params.conversationId, r, feedback ?? null);
  if (!result.ok) {
    res.status(404).json({ error: 'Conversation not found' });
    return;
  }
  if (result.alreadyRated) {
    res.status(409).json({ ok: true, alreadyRated: true });
    return;
  }
  res.status(201).json({ ok: true });
});

// Authed dashboard rollup.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
csatRouter.get('/', authMiddleware(true), async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg = (req.app.locals as { pg: Pool }).pg;
  const summary = await csatSummary(pg, req.auth!.accountId, req.auth!.workspaceId ?? null);
  res.json(summary);
});
