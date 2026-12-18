/**
 * Public booking endpoints — no auth (customer-facing link from Growth
 * Calendar). Tokens are unguessable per-agent tokens; global rate limiter
 * still applies. Responses never expose private workspace data beyond the
 * host's display name/workspace name and open slots.
 */
import { Router, Request, Response } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { validate } from '../validation';
import { logger } from '../config/logger';
import { bookMeetingFromToken, getPublicBookingAvailability } from '../services/meetings';

export const publicBookingRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
publicBookingRouter.get('/:token', async (req: Request, res: Response) => {
  try {
    const pg = req.app.locals.pg as Pool;
    const data = await getPublicBookingAvailability(pg, String(req.params.token));
    if (!data) {
      res.status(404).json({ error: 'This booking link is unavailable or inactive.' });
      return;
    }
    res.json(data);
  } catch (err) {
    logger.error({ err }, 'Failed to load public booking availability');
    res.status(500).json({ error: 'Could not load booking times' });
  }
});

const bookSchema = z.object({
  scheduledAt: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(255),
  email: z.string().trim().min(3).max(320),
  phone: z.string().max(80).optional(),
  company: z.string().max(255).optional(),
  notes: z.string().max(5000).optional(),
  timezone: z.string().max(64).optional(),
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
publicBookingRouter.post('/:token', validate(bookSchema), async (req: Request, res: Response) => {
  try {
    const pg = req.app.locals.pg as Pool;
    const result = await bookMeetingFromToken(pg, String(req.params.token), req.body as z.infer<typeof bookSchema>);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, code: result.code });
      return;
    }
    res.status(201).json({ meeting: result.meeting });
  } catch (err) {
    logger.error({ err }, 'Failed to book public meeting');
    res.status(500).json({ error: 'Could not book this meeting' });
  }
});
