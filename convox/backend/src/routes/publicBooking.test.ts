import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { publicBookingRouter } from './publicBooking';

function makeApp(pg: Record<string, unknown>) {
  const app = express();
  app.use(express.json());
  app.locals.pg = pg;
  app.use('/api/booking', publicBookingRouter);
  return app;
}

const TEST_BOOKING_TOKEN = ['tok', '1234567890'].join('-');

describe('public booking routes', () => {
  it('GET /:token returns availability for an active link', async () => {
    const pg = {
      query: vi.fn()
        .mockResolvedValueOnce({
          rows: [{
            id: 'bl-1', account_id: 'acct-1', workspace_id: 'ws-1', user_id: 'agent-1', token: TEST_BOOKING_TOKEN,
            timezone: 'UTC', avail_days: [1, 2, 3, 4, 5], window_start: '09:00', window_end: '17:00',
            slot_minutes: 30, active: true, user_name: 'Ada Agent', account_name: 'Acme', workspace_name: 'Support',
          }],
        })
        .mockResolvedValueOnce({ rows: [] }),
    };
    const res = await request(makeApp(pg)).get(`/api/booking/${TEST_BOOKING_TOKEN}`);
    expect(res.status).toBe(200);
    expect(res.body.agentName).toBe('Ada Agent');
    expect(res.body.days.length).toBeGreaterThan(0);
  });

  it('GET /:token returns 404 for unknown/inactive links', async () => {
    const pg = { query: vi.fn().mockResolvedValueOnce({ rows: [] }) };
    const res = await request(makeApp(pg)).get('/api/booking/tok-unknown-12345');
    expect(res.status).toBe(404);
    expect(res.body.error).toContain('unavailable');
  });

  it('validates manage/reschedule endpoints before touching storage', async () => {
    const pg = { query: vi.fn(), connect: vi.fn() };
    const app = makeApp(pg);
    const badManage = await request(app).get(`/api/booking/${TEST_BOOKING_TOKEN}/meetings/meet-1?manage=short`);
    expect(badManage.status).toBe(404);
    const badReschedule = await request(app).post(`/api/booking/${TEST_BOOKING_TOKEN}/meetings/meet-1/reschedule`).send({ manageToken: '', scheduledAt: '' });
    expect(badReschedule.status).toBe(422);
    expect(pg.connect).not.toHaveBeenCalled();
  });

  it('POST /:token validates body before touching the booking transaction', async () => {
    const pg = { query: vi.fn(), connect: vi.fn() };
    const res = await request(makeApp(pg)).post(`/api/booking/${TEST_BOOKING_TOKEN}`).send({ scheduledAt: 'x', name: '', email: 'bad' });
    expect(res.status).toBe(422);
    expect(pg.connect).not.toHaveBeenCalled();
  });
});
