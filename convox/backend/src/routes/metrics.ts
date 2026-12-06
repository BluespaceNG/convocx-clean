import { Router, Request, Response } from 'express';
import { getMetrics, getMetricsContentType } from '../config/metrics';

export const metricsRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
metricsRouter.get('/', async (_req: Request, res: Response) => {
  const contentType = await getMetricsContentType();
  const metrics = await getMetrics();
  res.setHeader('Content-Type', contentType);
  res.send(metrics);
});
