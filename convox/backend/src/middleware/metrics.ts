import { Request, Response, NextFunction } from 'express';
import { httpRequestDuration, httpRequestsTotal, normalizeRoute } from '../config/metrics';

declare module 'express' {
  interface Request {
    _startTime: number;
  }
}

const METRICS_SKIP_PATHS = ['/api/metrics', '/api/health', '/api/health/live', '/api/health/ready'];

export function metricsMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (METRICS_SKIP_PATHS.includes(req.path)) {
    next();
    return;
  }

  const startTime = Date.now();
  res.on('finish', () => {
    const duration = (Date.now() - startTime) / 1000;
    const route = normalizeRoute(req.path);
    const statusCode = String(res.statusCode);

    httpRequestDuration.observe({ method: req.method, route, status_code: statusCode }, duration);
    httpRequestsTotal.inc({ method: req.method, route, status_code: statusCode });
  });

  next();
}
