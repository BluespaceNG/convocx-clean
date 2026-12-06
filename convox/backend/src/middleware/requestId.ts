import { randomUUID } from 'crypto';
import { Request, Response, NextFunction } from 'express';
import type { Logger } from 'pino';
import { logger as rootLogger } from '../config/logger';

declare module 'express' {
  interface Request {
    requestId: string;
    log: Logger;
    _startTime: number;
  }
}

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const requestId = (req.headers['x-request-id'] as string) || randomUUID();
  req.requestId = requestId;
  res.setHeader('x-request-id', requestId);

  req.log = rootLogger.child({ reqId: requestId, method: req.method, url: req.originalUrl });
  res.on('finish', () => {
    req.log.info({ statusCode: res.statusCode, responseTime: Date.now() - req._startTime }, 'request completed');
  });

  req._startTime = Date.now();
  next();
}
