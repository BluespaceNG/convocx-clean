import { Router, Request, Response } from 'express';
import { logger } from '../config/logger';
import rateLimit from 'express-rate-limit';
import { ErrorCode } from '../utils/errors';

const clientErrorLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { code: ErrorCode.VALIDATION_ERROR, error: 'Too many error reports.' },
  keyGenerator: (req) => {
    return (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim()
      ?? req.socket.remoteAddress
      ?? 'unknown';
  },
});

interface ClientErrorPayload {
  message: string;
  stack?: string;
  type: 'error' | 'unhandledrejection';
  url?: string;
  line?: number;
  col?: number;
  timestamp?: string;
}

export const errorsRouter: Router = Router();

errorsRouter.post(
  '/client',
  clientErrorLimiter,
  // @ts-expect-error TS2769 — Express v5 router overload incompatibility
  (req: Request, res: Response) => {
    const body = req.body as ClientErrorPayload;

    if (!body?.message) {
      return res.status(400).json({
        code: ErrorCode.VALIDATION_ERROR,
        error: 'Missing error message.',
      });
    }

    const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim()
      ?? req.socket.remoteAddress
      ?? 'unknown';

    logger.warn(
      {
        clientError: {
          message: body.message,
          stack: body.stack?.slice(0, 2000),
          type: body.type || 'error',
          url: body.url?.slice(0, 500),
          line: body.line,
          col: body.col,
          timestamp: body.timestamp,
          clientIp,
          userAgent: req.headers['user-agent']?.toString().slice(0, 500),
        },
      },
      `Client error: ${body.message}`,
    );

    return res.status(204).end();
  },
);
