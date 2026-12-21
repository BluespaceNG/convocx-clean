import { describe, it, expect, vi } from 'vitest';
import {
  MeetingError,
  bookMeetingFromToken,
  createManualMeeting,
  getAgentBookingAvailability,
  getPublicBookingAvailability,
  getPublicMeetingForManage,
  rescheduleMeetingFromToken,
  processMeetingReminders,
  updateMeeting,
} from './meetings';

describe('public booking availability', () => {
  it('returns agent, workspace and open slots for an active link', async () => {
    const pg = {
      query: vi.fn()
        .mockResolvedValueOnce({
          rows: [{
            id: 'bl-1', account_id: 'acct-1', workspace_id: 'ws-1', user_id: 'agent-1', token: 'tok-1234567890',
            timezone: 'UTC', avail_days: [1, 2, 3, 4, 5], window_start: '09:00', window_end: '11:00', slot_minutes: 30,
            active: true, user_name: 'Ada Agent', account_name: 'Acme', workspace_name: 'Support',
          }],
        })
        .mockResolvedValueOnce({ rows: [] }),
    };
    const res = await getPublicBookingAvailability(pg as never, 'tok-1234567890');
    expect(res).not.toBeNull();
    expect(res?.agentName).toBe('Ada Agent');
    expect(res?.workspaceName).toBe('Support');
    expect(res?.days.length).toBeGreaterThan(0);
    expect(res?.days[0].slots[0].start).toMatch(/T/);
  });

  it('removes slots that overlap a global block or agent leave block', async () => {
    const pg = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM outreach_booking_links bl')) {
          return { rows: [{
            id: 'bl-1', account_id: 'acct-1', workspace_id: 'ws-1', user_id: 'agent-1', token: 'tok-1234567890',
            timezone: 'UTC', avail_days: [1, 2, 3, 4, 5], window_start: '09:00', window_end: '17:00', slot_minutes: 30,
            active: true, user_name: 'Ada Agent', account_name: 'Acme', workspace_name: 'Support',
          }] };
        }
        if (sql.includes('FROM outreach_meetings')) return { rows: [] };
        if (sql.includes('FROM outreach_calendar_blocks')) {
          return { rows: [{ id: 'blk-1', account_id: 'acct-1', workspace_id: 'ws-1', user_id: null, title: 'Holiday', kind: 'holiday', start_at: new Date(Date.now() - 86_400_000).toISOString(), end_at: new Date(Date.now() + 30 * 86_400_000).toISOString(), timezone: 'UTC', auto_reply_enabled: false }] };
        }
        return { rows: [] };
      }),
    };
    const res = await getPublicBookingAvailability(pg as never, 'tok-1234567890');
    expect(res).not.toBeNull();
    expect(res?.days).toEqual([]);
  });

  it('returns null for missing/inactive links', async () => {
    const pg = { query: vi.fn().mockResolvedValueOnce({ rows: [] }) };
    expect(await getPublicBookingAvailability(pg as never, 'tok-unknown-12345')).toBeNull();
    expect(await getPublicBookingAvailability(pg as never, 'short')).toBeNull();
  });
});

describe('bookMeetingFromToken', () => {
  function makePool() {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const client = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
        if (sql.includes('FROM outreach_booking_links bl') && sql.includes('FOR UPDATE')) {
          return { rows: [{
            id: 'bl-1', account_id: 'acct-1', workspace_id: 'ws-1', user_id: 'agent-1', token: 'tok-1234567890',
            timezone: 'UTC', avail_days: [1, 2, 3, 4, 5], window_start: '00:00', window_end: '23:00', slot_minutes: 30,
            active: true, user_name: 'Ada Agent', account_name: 'Acme', workspace_name: 'Support',
          }] };
        }
        if (sql.includes('FROM outreach_meetings') && sql.includes('status = \'scheduled\'')) return { rows: [] };
        if (sql.includes('FROM contacts') && sql.includes('lower(email)')) return { rows: [] };
        if (sql.includes('INSERT INTO contacts')) return { rows: [{ id: 'contact-1' }] };
        if (sql.includes('FROM outreach_leads') && sql.includes('lower(contact_email)')) return { rows: [{ id: 'lead-1', campaign_id: 'camp-1', contact_id: 'contact-1', conversation_id: 'conv-1' }] };
        if (sql.includes('INSERT INTO outreach_meetings')) return { rows: [{ id: 'meet-1', title: 'Meeting with Ada Okafor', scheduled_at: params[7], duration_minutes: 30, timezone: 'UTC', status: 'scheduled' }] };
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const pool = {
      connect: vi.fn(async () => client),
      query: vi.fn(async () => ({ rows: [] })),
    };
    return { pool, client, calls };
  }

  it('links a manual meeting to an existing conversation and its contact when booked from the inbox', async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const pg = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (sql.includes('FROM conversations WHERE id =')) return { rows: [{ id: params[0] }] };
        if (sql.includes('FROM outreach_leads') && sql.includes('WHERE conversation_id =')) return { rows: [] };
        if (sql.includes('FROM contacts WHERE id = $1')) return { rows: [{ id: params[0] }] };
        if (sql.includes('FROM users u JOIN accounts a')) return { rows: [{ id: params[2] }] };
        if (sql.includes('INSERT INTO outreach_meetings')) {
          return { rows: [{ id: 'meet-conv', title: params[6], scheduled_at: params[7], duration_minutes: params[8], conversation_id: params[5], contact_id: params[4], status: 'scheduled' }] };
        }
        return { rows: [] };
      }),
    };
    const { createManualMeeting } = await import('./meetings');
    const when = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const meeting = await createManualMeeting(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: '11111111-1111-4111-8111-111111111111',
      input: { scheduledAt: when, title: 'Follow-up with Jordan', conversationId: 'conv-1', contactId: 'ct-1' },
    });
    expect(meeting.conversation_id).toBe('conv-1');
    expect(meeting.contact_id).toBe('ct-1');
    const insert = calls.find((c) => c.sql.includes('INSERT INTO outreach_meetings'));
    expect(insert?.params[5]).toBe('conv-1');
  });

  it('validates input, books an available slot atomically and links CRM/lead', async () => {
    const { pool, calls } = makePool();
    const badEmail = await bookMeetingFromToken(pool as never, 'tok-1234567890', {
      scheduledAt: new Date().toISOString(), name: 'Ada', email: 'nope',
    });
    expect(badEmail).toMatchObject({ ok: false, status: 422, code: 'BOOKING_EMAIL_INVALID' });
    expect(pool.connect).not.toHaveBeenCalled();

    // Choose a future weekday at 10:00 UTC (inside 00:00-23:00, 30-min grid).
    const whenDate = new Date(Date.now() + 3 * 86_400_000);
    whenDate.setUTCHours(10, 0, 0, 0);
    while (whenDate.getUTCDay() === 0 || whenDate.getUTCDay() === 6) {
      whenDate.setUTCDate(whenDate.getUTCDate() + 1);
    }
    const when = whenDate.toISOString();
    const res = await bookMeetingFromToken(pool as never, 'tok-1234567890', {
      scheduledAt: when, name: 'Ada Okafor', email: 'ada@example.com', phone: '+2348012345678', company: 'Brightsmile', notes: 'Discounts',
    });
    expect(res.ok).toBe(true);
    expect(res.status).toBe(201);
    expect(res.meeting).toMatchObject({ id: 'meet-1', agentName: 'Ada Agent', workspaceName: 'Support' });
    expect(calls.some((c) => c.sql === 'COMMIT')).toBe(true);
    expect(calls.some((c) => c.sql.includes('INSERT INTO contacts'))).toBe(true);
    expect(calls.some((c) => c.sql.includes('INSERT INTO outreach_meetings'))).toBe(true);
    const activity = calls.filter((c) => c.sql.includes('INSERT INTO outreach_activities'));
    expect(activity.length).toBeGreaterThanOrEqual(1);
    expect(String(activity[0].params[5])).toBe('meeting.booked');
  });

  it('rejects unavailable tokens and taken/invalid slots', async () => {
    const { pool, client } = makePool();
    client.query = vi.fn(async (sql: string) => {
      if (sql === 'BEGIN' || sql === 'ROLLBACK') return { rows: [] };
      if (sql.includes('FROM outreach_booking_links bl') && sql.includes('FOR UPDATE')) return { rows: [] };
      return { rows: [] };
    });
    const notFound = await bookMeetingFromToken(pool as never, 'tok-1234567890', {
      scheduledAt: new Date(Date.now() + 86_400_000).toISOString(), name: 'Ada', email: 'ada@example.com',
    });
    expect(notFound).toMatchObject({ ok: false, status: 404, code: 'BOOKING_LINK_UNAVAILABLE' });

    const { pool: pool2, client: client2 } = makePool();
    // Saturday in UTC is outside Mon-Fri availability? Use 3am (outside 00:00-23:00? no) -> use past? slot must future; pick 1 day ahead at 00:00 maybe inside. Force invalid by timezone change? Simpler pick 10 days ahead to exceed 14d? still inside. Use time with minutes off-grid.
    const offGrid = new Date(Date.now() + 2 * 86_400_000);
    offGrid.setUTCSeconds(0, 0);
    offGrid.setUTCMinutes(offGrid.getUTCMinutes() === 0 ? 17 : 17);
    const badSlot = await bookMeetingFromToken(pool2 as never, 'tok-1234567890', {
      scheduledAt: offGrid.toISOString(), name: 'Ada', email: 'ada@example.com',
    });
    expect(badSlot).toMatchObject({ ok: false, status: 422, code: 'BOOKING_SLOT_TAKEN' });
    expect(client2.query).toHaveBeenCalledWith('ROLLBACK');
  });
});

describe('rescheduleMeetingFromToken', () => {
  function makeReschedulePool() {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const client = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
        if (sql.includes('FROM outreach_booking_links bl') && sql.includes('FOR UPDATE')) {
          return { rows: [{
            id: '11111111-1111-4111-8111-111111111111', account_id: 'acct-1', workspace_id: 'ws-1', assigned_to: 'agent-1',
            title: 'Meeting with Ada Okafor', scheduled_at: '2026-12-21T08:00:00.000Z', duration_minutes: 30,
            timezone: 'UTC', status: 'scheduled', booked_by_name: 'Ada Okafor', booked_by_email: 'ada@example.com',
            manage_token: '22222222-2222-4222-8222-222222222222', ics_sequence: 0,
            link_user_id: 'agent-1', user_name: 'Ada Agent', account_name: 'Acme', workspace_name: 'Support',
          }] };
        }
        if (sql.includes('FROM outreach_meetings') && sql.includes("status = 'scheduled'") && sql.includes('id <>')) return { rows: [] };
        if (sql.includes('FROM outreach_calendar_blocks')) return { rows: [] };
        if (sql.includes('FROM outreach_booking_links WHERE token')) {
          return { rows: [{
            id: 'bl-1', account_id: 'acct-1', workspace_id: 'ws-1', user_id: 'agent-1', token: 'tok-1234567890',
            timezone: 'UTC', avail_days: [1, 2, 3, 4, 5], window_start: '00:00', window_end: '23:00', slot_minutes: 30, active: true,
          }] };
        }
        if (sql.includes('UPDATE outreach_meetings')) {
          return { rows: [{
            id: '11111111-1111-4111-8111-111111111111', account_id: 'acct-1', workspace_id: 'ws-1', assigned_to: 'agent-1',
            title: 'Meeting with Ada Okafor', scheduled_at: params[1], duration_minutes: 30, timezone: 'UTC',
            status: 'scheduled', booked_by_name: 'Ada Okafor', booked_by_email: 'ada@example.com',
            manage_token: '22222222-2222-4222-8222-222222222222', ics_sequence: 1,
          }] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const pool = { connect: vi.fn(async () => client), query: vi.fn(async () => ({ rows: [] })) };
    return { pool, client, calls };
  }

  it('moves the same meeting, bumps the .ics sequence and logs the reschedule', async () => {
    const { pool, calls } = makeReschedulePool();
    const whenDate = new Date(Date.now() + 3 * 86_400_000);
    whenDate.setUTCHours(10, 0, 0, 0);
    while (whenDate.getUTCDay() === 0 || whenDate.getUTCDay() === 6) whenDate.setUTCDate(whenDate.getUTCDate() + 1);
    const res = await rescheduleMeetingFromToken(
      pool as never, 'tok-1234567890', '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', whenDate.toISOString(),
    );
    expect(res.ok).toBe(true);
    expect(res.status).toBe(200);
    expect(res.meeting).toMatchObject({ id: '11111111-1111-4111-8111-111111111111', agentName: 'Ada Agent', workspaceName: 'Support' });
    expect(calls.some((c) => c.sql === 'COMMIT')).toBe(true);
    const update = calls.find((c) => c.sql.includes('UPDATE outreach_meetings'));
    expect(update?.sql).toContain('ics_sequence = COALESCE(ics_sequence, 0) + 1');
    const activity = calls.filter((c) => c.sql.includes('INSERT INTO outreach_activities'));
    expect(String(activity[0]?.params[5])).toBe('meeting.rescheduled');
  });

  it('returns 404 for a wrong manage token and 422 for a taken slot', async () => {
    const { pool, client } = makeReschedulePool();
    client.query = vi.fn(async (sql: string) => {
      if (sql === 'BEGIN' || sql === 'ROLLBACK') return { rows: [] };
      if (sql.includes('FOR UPDATE')) return { rows: [] };
      return { rows: [] };
    });
    const missing = await rescheduleMeetingFromToken(
      pool as never, 'tok-1234567890', '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', new Date(Date.now() + 86_400_000).toISOString(),
    );
    expect(missing).toMatchObject({ ok: false, status: 404, code: 'BOOKING_NOT_FOUND' });

    const { pool: p2, client: c2 } = makeReschedulePool();
    const offGrid = new Date(Date.now() + 2 * 86_400_000);
    offGrid.setUTCSeconds(0, 0);
    offGrid.setUTCMinutes(17);
    const taken = await rescheduleMeetingFromToken(
      p2 as never, 'tok-1234567890', '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', offGrid.toISOString(),
    );
    expect(taken).toMatchObject({ ok: false, status: 422, code: 'BOOKING_SLOT_TAKEN' });
    expect(c2.query).toHaveBeenCalledWith('ROLLBACK');
  });

  it('loads a managed public meeting for the email manage link', async () => {
    const pg = {
      query: vi.fn().mockResolvedValueOnce({ rows: [{
        id: '11111111-1111-4111-8111-111111111111', title: 'Meeting with Ada Okafor', scheduled_at: '2026-12-21T08:00:00.000Z',
        duration_minutes: 30, timezone: 'Africa/Lagos', status: 'scheduled', location: 'Call',
        booked_by_name: 'Ada Okafor', user_name: 'Ada Agent', account_name: 'Acme', workspace_name: 'Support',
      }] }),
    };
    const info = await getPublicMeetingForManage(pg as never, 'tok-1234567890', '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222');
    expect(info).toMatchObject({ id: '11111111-1111-4111-8111-111111111111', agentName: 'Ada Agent', status: 'scheduled' });
    expect(await getPublicMeetingForManage(pg as never, 'short', '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222')).toBeNull();
  });
});

describe('processMeetingReminders', () => {
  it('claims due meetings, logs a reminder activity and pushes the assigned agent', async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const pg = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (sql.includes('FROM outreach_meetings m') && sql.includes('reminder_sent_at IS NULL')) {
          return { rows: [{
            id: 'meet-1', account_id: 'acct-1', workspace_id: 'ws-1', assigned_to: 'agent-1', lead_id: 'lead-1',
            campaign_id: 'camp-1', title: 'Meeting with Ada', scheduled_at: new Date(Date.now() + 5 * 60_000).toISOString(),
            duration_minutes: 30, timezone: 'UTC', customer_name: 'Ada Okafor',
          }] };
        }
        if (sql.includes('UPDATE outreach_meetings SET reminder_sent_at')) return { rows: [{ id: 'meet-1' }] };
        if (sql.includes('push_subscriptions')) return { rows: [] };
        return { rows: [] };
      }),
    };
    const res = await processMeetingReminders(pg as never);
    expect(res).toMatchObject({ due: 1, reminded: 1, pushSent: 0 });
    const activity = calls.find((c) => c.sql.includes('INSERT INTO outreach_activities'));
    expect(activity?.params[5]).toBe('meeting.reminder');
    expect(String(activity?.params[6])).toContain('Meeting starting');
    expect(String(activity?.params[7])).toContain('meet-1');
  });
});

describe('updateMeeting', () => {
  it('reschedules with contiguous SQL parameters and resets reminder state', async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const pg = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (sql.includes('SELECT * FROM outreach_meetings WHERE id = $1')) {
          return { rows: [{ id: 'meet-1', account_id: 'acct-1', workspace_id: 'ws-1', lead_id: 'lead-1', title: 'Meeting with Ada', scheduled_at: '2026-12-20T10:00:00.000Z', duration_minutes: 30, reminder_sent_at: '2026-12-20T09:50:00.000Z', status: 'scheduled' }] };
        }
        if (sql.includes('UPDATE outreach_meetings SET')) {
          return { rows: [{ id: 'meet-1', title: params[2] || 'Meeting with Ada', scheduled_at: params[1], status: 'scheduled', duration_minutes: 30 }] };
        }
        return { rows: [] };
      }),
    };
    const when = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const res = await updateMeeting(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'user-1', id: 'meet-1',
      input: { scheduledAt: when },
    });
    expect(new Date(res.scheduled_at).toISOString()).toBe(when);
    const update = calls.find((c) => c.sql.includes('UPDATE outreach_meetings SET'));
    expect(update?.sql).toContain('scheduled_at = $2');
    expect(update?.sql).toContain('reminder_sent_at = NULL');
    expect(update?.params).toEqual(['meet-1', new Date(when)]);
    expect(calls.some((c) => c.sql.includes('meeting.rescheduled'))).toBe(false); // type is a bound param, not SQL text
    const activity = calls.find((c) => c.sql.includes('INSERT INTO outreach_activities'));
    expect(activity?.params[5]).toBe('meeting.rescheduled');
  });

  it('rejects invalid/past reschedules and unknown meetings', async () => {
    const pg = {
      query: vi.fn(async (sql: string) => (sql.includes('SELECT * FROM outreach_meetings') ? { rows: [] } : { rows: [] })),
    };
    await expect(updateMeeting(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'u1', id: 'm1', input: { scheduledAt: '2020-01-01T00:00:00Z' } }))
      .rejects.toBeInstanceOf(MeetingError);
  });
});

describe('manual meeting availability checks', () => {
  const accountId = 'acct-1';
  const workspaceId = 'ws-1';
  const userId = '11111111-1111-4111-8111-111111111111';
  const when = new Date(Date.now() + 3 * 86_400_000);
  // Pick a weekday in the future at 10:00 UTC for predictable availability checks.
  when.setUTCHours(10, 0, 0, 0);
  while (when.getUTCDay() === 0 || when.getUTCDay() === 6) when.setUTCDate(when.getUTCDate() + 1);

  function makePg(overrides: {
    block?: Record<string, unknown> | null;
    overlap?: Record<string, unknown> | null;
    link?: Record<string, unknown> | null;
  } = {}) {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const pg = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (sql.includes('FROM outreach_calendar_blocks')) return { rows: overrides.block ? [overrides.block] : [] };
        if (sql.includes('FROM outreach_meetings') && sql.includes('assigned_to = $3::uuid')) return { rows: overrides.overlap ? [overrides.overlap] : [] };
        if (sql.includes('FROM outreach_booking_links')) return { rows: overrides.link ? [overrides.link] : [] };
        if (sql.includes('FROM users u JOIN accounts a') || sql.includes('FROM workspace_members')) return { rows: [{ id: userId }] };
        if (sql.includes('INSERT INTO outreach_meetings')) {
          return { rows: [{ id: 'meet-ok', title: params[6], scheduled_at: params[7], duration_minutes: params[8], status: 'scheduled' }] };
        }
        return { rows: [] };
      }),
    };
    return { pg, calls };
  }

  it('books when the slot is free and inside availability', async () => {
    const { pg } = makePg({
      link: { timezone: 'UTC', avail_days: [1, 2, 3, 4, 5], window_start: '09:00', window_end: '17:00', slot_minutes: 30 },
    });
    const meeting = await createManualMeeting(pg as never, {
      accountId, workspaceId, userId,
      input: { scheduledAt: when.toISOString(), title: 'Follow-up call', durationMinutes: 30 },
    });
    expect(meeting.id).toBe('meet-ok');
  });

  it('rejects a slot inside a global or agent calendar block', async () => {
    const { pg, calls } = makePg({ block: { title: 'Annual leave', kind: 'leave' } });
    await expect(createManualMeeting(pg as never, {
      accountId, workspaceId, userId,
      input: { scheduledAt: when.toISOString(), title: 'Follow-up call', durationMinutes: 30 },
    })).rejects.toMatchObject({ status: 409, code: 'MEETING_TIME_BLOCKED' });
    const blockSql = calls.find((c) => c.sql.includes('FROM outreach_calendar_blocks'))?.sql ?? '';
    expect(blockSql).toContain('user_id IS NULL OR user_id = $3::uuid');
    expect(calls.some((c) => c.sql.includes('INSERT INTO outreach_meetings'))).toBe(false);
  });

  it('rejects overlapping scheduled meetings for the assigned agent', async () => {
    const { pg } = makePg({ overlap: { title: 'Discovery call' } });
    await expect(createManualMeeting(pg as never, {
      accountId, workspaceId, userId,
      input: { scheduledAt: when.toISOString(), title: 'Follow-up call', durationMinutes: 30 },
    })).rejects.toMatchObject({ status: 409, code: 'MEETING_TIME_CONFLICT' });
  });

  it('rejects times outside the agent booking-link working days or hours', async () => {
    const { pg } = makePg({ link: { timezone: 'UTC', avail_days: [1, 2, 3, 4, 5], window_start: '09:00', window_end: '11:00', slot_minutes: 30 } });
    await expect(createManualMeeting(pg as never, {
      accountId, workspaceId, userId,
      input: { scheduledAt: new Date(when.getTime() + 3 * 3_600_000).toISOString(), title: 'Late call', durationMinutes: 30 },
    })).rejects.toMatchObject({ status: 422, code: 'MEETING_OUTSIDE_AVAILABILITY' });
  });

  it('does not let rescheduling overlap another meeting', async () => {
    const pg = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('SELECT * FROM outreach_meetings WHERE id = $1')) {
          return { rows: [{ id: 'meet-1', account_id: accountId, workspace_id: workspaceId, lead_id: null, assigned_to: userId, title: 'Meeting', scheduled_at: '2026-12-20T10:00:00.000Z', duration_minutes: 30, status: 'scheduled' }] };
        }
        if (sql.includes('FROM outreach_meetings') && sql.includes('assigned_to = $3::uuid')) return { rows: [{ title: 'Existing call' }] };
        return { rows: [] };
      }),
    };
    await expect(updateMeeting(pg as never, {
      accountId, workspaceId, userId, id: 'meet-1', input: { scheduledAt: when.toISOString() },
    })).rejects.toMatchObject({ status: 409, code: 'MEETING_TIME_CONFLICT' });
  });
});

describe('agent booking calendar for the in-app meeting dialog', () => {
  it('returns open slots, existing meetings and blocks scoped to the agent', async () => {
    const whenDate = new Date(Date.now() + 2 * 86_400_000);
    whenDate.setUTCHours(10, 0, 0, 0);
    while (whenDate.getUTCDay() === 0 || whenDate.getUTCDay() === 6) whenDate.setUTCDate(whenDate.getUTCDate() + 1);
    const busyStart = whenDate.toISOString();
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const pg = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (sql.includes('FROM outreach_booking_links WHERE user_id')) {
          return { rows: [{ id: 'bl-1', account_id: 'acct-1', workspace_id: 'ws-1', user_id: 'agent-1', token: 'tok-1234567890', timezone: 'UTC', avail_days: [1, 2, 3, 4, 5], window_start: '09:00', window_end: '17:00', slot_minutes: 30, active: true }] };
        }
        if (sql.includes('SELECT u.display_name AS user_name')) return { rows: [{ user_name: 'Ada Agent', account_name: 'Acme', workspace_name: 'Support' }] };
        if (sql.includes('FROM outreach_meetings') && sql.includes('lead_id, contact_id, conversation_id')) {
          return { rows: [
            { id: 'meet-1', title: 'Existing call', scheduled_at: busyStart, duration_minutes: 30, timezone: 'UTC', status: 'scheduled', lead_id: 'lead-1', contact_id: 'ct-1', conversation_id: 'conv-1' },
            { id: 'meet-other', title: 'Other customer', scheduled_at: new Date(whenDate.getTime() + 4 * 3_600_000).toISOString(), duration_minutes: 30, timezone: 'UTC', status: 'scheduled', lead_id: 'lead-2', contact_id: 'ct-2', conversation_id: 'conv-2' },
          ] };
        }
        if (sql.includes('FROM outreach_calendar_blocks')) {
          return { rows: [{ id: 'blk-1', account_id: 'acct-1', workspace_id: 'ws-1', user_id: 'agent-1', title: 'Training', kind: 'training', start_at: new Date(whenDate.getTime() + 2 * 3_600_000).toISOString(), end_at: new Date(whenDate.getTime() + 3 * 3_600_000).toISOString(), timezone: 'UTC', auto_reply_enabled: false }] };
        }
        return { rows: [] };
      }),
    };
    const res = await getAgentBookingAvailability(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'agent-1', contactId: 'ct-1',
    });
    expect(res.agentName).toBe('Ada Agent');
    expect(res.timezone).toBe('UTC');
    expect(res.slotMinutes).toBe(30);
    expect(res.meetings).toHaveLength(1);
    expect(res.meetings[0].title).toBe('Existing call');
    expect(res.meetings[0].id).toBe('meet-1');
    expect(res.blocks[0].title).toBe('Training');
    expect(res.days.length).toBeGreaterThan(0);
    expect(res.calendarDays).toHaveLength(14);
    expect(res.calendarDays.some((d) => d.status === 'non_working')).toBe(true);
    expect(res.calendarDays.some((d) => (d.blocks as Array<{ title: string }>).some((b) => b.title === 'Training'))).toBe(true);
    const allSlots = res.days.flatMap((d) => d.slots.map((s) => s.start));
    expect(allSlots).not.toContain(busyStart);
    expect(allSlots).not.toContain(new Date(whenDate.getTime() + 4 * 3_600_000).toISOString());
    const meetingQuery = calls.find((c) => c.sql.includes('lead_id, contact_id, conversation_id'));
    expect(meetingQuery?.sql).toContain('assigned_to = $1');
    expect(meetingQuery?.params).toEqual(['agent-1', 'acct-1', 'ws-1']);
  });

  it('asks to reschedule when the same customer already has a meeting with the agent', async () => {
    const agentId = '11111111-1111-4111-8111-111111111111';
    const when = new Date(Date.now() + 3 * 86_400_000);
    when.setUTCHours(10, 0, 0, 0);
    while (when.getUTCDay() === 0 || when.getUTCDay() === 6) when.setUTCDate(when.getUTCDate() + 1);
    const pg = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM users u JOIN accounts a') || sql.includes('FROM workspace_members')) return { rows: [{ id: agentId }] };
        if (sql.includes('FROM outreach_meetings') && sql.includes('$7::uuid')) {
          return { rows: [{ id: 'meet-existing', title: 'Existing call', scheduled_at: new Date(when.getTime() + 3_600_000).toISOString(), duration_minutes: 30, timezone: 'UTC', status: 'scheduled' }] };
        }
        if (sql.includes('FROM contacts WHERE id = $1')) return { rows: [{ id: 'ct-1' }] };
        return { rows: [] };
      }),
    };
    await expect(createManualMeeting(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: agentId,
      input: { scheduledAt: when.toISOString(), durationMinutes: 30, title: 'Duplicate', contactId: 'ct-1' },
    })).rejects.toMatchObject({
      status: 409,
      code: 'MEETING_CUSTOMER_ALREADY_BOOKED',
      details: { existingMeeting: { id: 'meet-existing', title: 'Existing call', duration_minutes: 30 } },
    });
  });

  it('returns a generic time conflict for another customer meeting without exposing its details', async () => {
    const agentId = '11111111-1111-4111-8111-111111111111';
    const when = new Date(Date.now() + 3 * 86_400_000);
    when.setUTCHours(10, 0, 0, 0);
    while (when.getUTCDay() === 0 || when.getUTCDay() === 6) when.setUTCDate(when.getUTCDate() + 1);
    const pg = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM users u JOIN accounts a') || sql.includes('FROM workspace_members')) return { rows: [{ id: agentId }] };
        if (sql.includes('FROM outreach_meetings') && sql.includes('$7::uuid')) return { rows: [] };
        if (sql.includes('FROM contacts WHERE id = $1')) return { rows: [{ id: 'ct-1' }] };
        if (sql.includes('FROM outreach_meetings') && sql.includes('assigned_to = $3::uuid')) {
          return { rows: [{ id: 'meet-other', title: 'Other customer', scheduled_at: when.toISOString(), duration_minutes: 30, timezone: 'UTC' }] };
        }
        return { rows: [] };
      }),
    };
    await expect(createManualMeeting(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: agentId,
      input: { scheduledAt: when.toISOString(), durationMinutes: 30, title: 'Duplicate', contactId: 'ct-1' },
    })).rejects.toMatchObject({
      status: 409,
      code: 'MEETING_TIME_CONFLICT',
      details: undefined,
    });
  });
});
