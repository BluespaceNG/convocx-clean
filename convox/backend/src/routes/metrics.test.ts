import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { metricsRouter } from './metrics';

describe('GET /api/metrics', () => {
  it('returns 200 with Prometheus text content type', async () => {
    const app = express();
    app.use('/api/metrics', metricsRouter);

    const res = await request(app).get('/api/metrics');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/plain/);
    expect(res.text).toContain('convox_api_up');
    expect(res.text).toContain('convox_http_request_duration_seconds');
    expect(res.text).toContain('convox_http_requests_total');
    expect(res.text).toContain('convox_ws_connections');
    expect(res.text).toContain('convox_inbox_api_duration_seconds');
  });

  it('includes default process metrics', async () => {
    const app = express();
    app.use('/api/metrics', metricsRouter);

    const res = await request(app).get('/api/metrics');

    expect(res.text).toContain('process_cpu_user_seconds_total');
    expect(res.text).toContain('process_resident_memory_bytes');
    expect(res.text).toContain('nodejs_eventloop_lag_seconds');
  });
});
