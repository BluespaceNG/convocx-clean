import { describe, it, expect, vi } from 'vitest';
import {
  CalendarBlockError,
  createCalendarBlock,
  deleteCalendarBlock,
  getActiveBlocksForUser,
  listCalendarBlocks,
  loadBookingBlocks,
  updateCalendarBlock,
} from './calendarBlocks';

describe('calendar blocks', () => {
  it('creates a block with validation and logs activity', async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const pg = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (sql.includes('FROM users u JOIN accounts a')) return { rows: [{ id: params[2] }] };
        if (sql.includes('INSERT INTO outreach_calendar_blocks')) {
          return { rows: [{ id: 'blk-1', user_id: params[2], title: params[3], kind: params[4], start_at: params[5], end_at: params[6], timezone: params[7], auto_reply_enabled: params[9] }] };
        }
        return { rows: [] };
      }),
    };
    const start = new Date(Date.now() + 3600_000).toISOString();
    const end = new Date(Date.now() + 7200_000).toISOString();
    const block = await createCalendarBlock(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', actorUserId: '11111111-1111-4111-8111-111111111111',
      input: { userId: '11111111-1111-4111-8111-111111111111', title: 'Annual leave', kind: 'leave', startAt: start, endAt: end, timezone: 'Africa/Lagos', autoReplyEnabled: true, backupUserId: null },
    });
    expect(block.id).toBe('blk-1');
    expect(block.auto_reply_enabled).toBe(true);
    const activity = calls.find((c) => c.sql.includes('INSERT INTO outreach_activities'));
    expect(activity?.params[3]).toBe('calendar_block.created');
  });

  it('rejects invalid ranges, titles and inactive users', async () => {
    const pg = { query: vi.fn(async () => ({ rows: [] })) };
    await expect(createCalendarBlock(pg as never, {
      accountId: 'a', workspaceId: 'w', actorUserId: 'u',
      input: { title: 'Bad', startAt: '2026-12-20T10:00:00Z', endAt: '2026-12-20T09:00:00Z' },
    })).rejects.toMatchObject({ code: 'BLOCK_INVALID_RANGE' });
    await expect(createCalendarBlock(pg as never, {
      accountId: 'a', workspaceId: 'w', actorUserId: 'u',
      input: { title: ' ', startAt: '2026-12-20T09:00:00Z', endAt: '2026-12-20T10:00:00Z' },
    })).rejects.toBeInstanceOf(CalendarBlockError);
    await expect(createCalendarBlock(pg as never, {
      accountId: 'a', workspaceId: 'w', actorUserId: 'u',
      input: { userId: '22222222-2222-4222-8222-222222222222', title: 'Leave', startAt: '2026-12-20T09:00:00Z', endAt: '2026-12-20T10:00:00Z' },
    })).rejects.toMatchObject({ code: 'BLOCK_USER_INVALID' });
  });

  it('lists blocks overlapping a range and loads booking/active blocks', async () => {
    const block = { id: 'blk-1', account_id: 'acct-1', workspace_id: 'ws-1', user_id: null, title: 'Holiday', kind: 'holiday', start_at: '2026-12-25T00:00:00Z', end_at: '2026-12-26T00:00:00Z', timezone: 'UTC', auto_reply_enabled: true };
    const pg = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM outreach_calendar_blocks b')) return { rows: [block] };
        return { rows: [block] };
      }),
    };
    const listed = await listCalendarBlocks(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', from: new Date('2026-12-01'), to: new Date('2026-12-31') });
    expect(listed).toHaveLength(1);
    const booking = await loadBookingBlocks(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'agent-1', from: new Date('2026-12-20'), to: new Date('2026-12-30') });
    expect(booking).toHaveLength(1);
    const active = await getActiveBlocksForUser(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'agent-1', at: new Date('2026-12-25T10:00:00Z') });
    expect(active[0].auto_reply_enabled).toBe(true);
  });

  it('updates and deletes blocks scoped to workspace', async () => {
    const current = { id: 'blk-1', account_id: 'a', workspace_id: 'w', user_id: 'agent-1', title: 'Leave', kind: 'leave', start_at: '2026-12-20T09:00:00Z', end_at: '2026-12-20T17:00:00Z', timezone: 'UTC', auto_reply_enabled: false, notes: null, backup_user_id: null };
    const pg = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        if (sql.includes('SELECT * FROM outreach_calendar_blocks')) return { rows: [current] };
        if (sql.includes('UPDATE outreach_calendar_blocks SET')) return { rows: [{ ...current, title: params[1], auto_reply_enabled: params[7] }] };
        if (sql.includes('DELETE FROM outreach_calendar_blocks')) return { rows: [{ id: 'blk-1', title: 'Leave' }] };
        return { rows: [] };
      }),
    };
    const updated = await updateCalendarBlock(pg as never, {
      accountId: 'a', workspaceId: 'w', actorUserId: 'admin-1', id: 'blk-1',
      input: { title: 'Leave updated', autoReplyEnabled: true },
    });
    expect(updated.title).toBe('Leave updated');
    expect(updated.auto_reply_enabled).toBe(true);
    expect(await deleteCalendarBlock(pg as never, { accountId: 'a', workspaceId: 'w', actorUserId: 'admin-1', id: 'blk-1' })).toBe(true);
  });
});
