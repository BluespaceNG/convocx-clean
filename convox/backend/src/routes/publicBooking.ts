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
import {
  bookMeetingFromToken,
  getPublicBookingAvailability,
  getPublicMeetingForManage,
  getPublicMeetingIcs,
  rescheduleMeetingFromToken,
} from '../services/meetings';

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

const rescheduleSchema = z.object({
  manageToken: z.string().min(10).max(80),
  scheduledAt: z.string().min(1).max(64),
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
publicBookingRouter.post('/:token/meetings/:meetingId/reschedule', validate(rescheduleSchema), async (req: Request, res: Response) => {
  try {
    const pg = req.app.locals.pg as Pool;
    const body = req.body as z.infer<typeof rescheduleSchema>;
    const result = await rescheduleMeetingFromToken(
      pg, String(req.params.token), String(req.params.meetingId), body.manageToken, body.scheduledAt,
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, code: result.code });
      return;
    }
    res.json({ meeting: result.meeting });
  } catch (err) {
    logger.error({ err }, 'Failed to reschedule public meeting');
    res.status(500).json({ error: 'Could not change this meeting' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
publicBookingRouter.get('/:token/meetings/:meetingId', async (req: Request, res: Response) => {
  try {
    const pg = req.app.locals.pg as Pool;
    const manageToken = typeof req.query.manage === 'string' ? req.query.manage : '';
    const info = await getPublicMeetingForManage(pg, String(req.params.token), String(req.params.meetingId), manageToken);
    if (!info) {
      res.status(404).json({ error: 'This booking could not be found or the manage link is invalid.' });
      return;
    }
    res.json({ meeting: info });
  } catch (err) {
    logger.error({ err }, 'Failed to load public meeting');
    res.status(500).json({ error: 'Could not load this booking' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
publicBookingRouter.get('/:token/meetings/:meetingId/ics', async (req: Request, res: Response) => {
  try {
    const pg = req.app.locals.pg as Pool;
    const manageToken = typeof req.query.manage === 'string' ? req.query.manage : '';
    const file = await getPublicMeetingIcs(pg, String(req.params.token), String(req.params.meetingId), manageToken);
    if (!file) {
      res.status(404).json({ error: 'Calendar file not available for this booking.' });
      return;
    }
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.ics);
  } catch (err) {
    logger.error({ err }, 'Failed to download public meeting calendar file');
    res.status(500).json({ error: 'Could not download the calendar file' });
  }
});
