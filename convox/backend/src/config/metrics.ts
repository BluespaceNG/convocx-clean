import client from 'prom-client';

const defaultLabels: Record<string, string> = { app: 'convox' };

export const register = new client.Registry();
register.setDefaultLabels(defaultLabels);

client.collectDefaultMetrics({
  register,
  prefix: 'convox_',
  gcDurationBuckets: [0.001, 0.01, 0.1, 1, 2, 5],
  eventLoopMonitoringPrecision: 10,
});

export const httpRequestDuration = new client.Histogram({
  name: 'convox_http_request_duration_seconds',
  help: 'HTTP request duration in seconds',
  labelNames: ['method', 'route', 'status_code'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [register],
});

export const httpRequestsTotal = new client.Counter({
  name: 'convox_http_requests_total',
  help: 'Total number of HTTP requests',
  labelNames: ['method', 'route', 'status_code'],
  registers: [register],
});

export const wsConnectionsGauge = new client.Gauge({
  name: 'convox_ws_connections',
  help: 'Number of active WebSocket connections',
  registers: [register],
});

export const inboxApiDuration = new client.Histogram({
  name: 'convox_inbox_api_duration_seconds',
  help: 'Native inbox provider API call duration in seconds',
  labelNames: ['operation', 'status'],
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [register],
});

export const apiUpGauge = new client.Gauge({
  name: 'convox_api_up',
  help: 'Whether the API server is up (1) or down (0)',
  registers: [register],
});
apiUpGauge.set(1);

export function normalizeRoute(path: string): string {
  const pooled = path
    .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '/:id')
    .replace(/\/[0-9a-f]{24}/gi, '/:id')
    .replace(/\/\d+/g, '/:id');
  return pooled || '/';
}

export async function getMetricsContentType(): Promise<string> {
  return register.contentType;
}

export async function getMetrics(): Promise<string> {
  return register.metrics();
}
