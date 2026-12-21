import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Pool } from 'pg';

vi.mock('../config/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('../utils/crypto', () => ({
  decryptCredentials: (v: Record<string, unknown>) => v,
}));
vi.mock('./automation', () => ({ evaluateAutomation: vi.fn(async () => undefined) }));
vi.mock('./push', () => ({ notifyNewInboundMessage: vi.fn(async () => undefined) }));
vi.mock('./autoReply', () => ({ maybeAutoReply: vi.fn(async () => ({ sent: false })) }));

import { pollAllTelegramChannels, pollTelegramChannel, selectTelegramPollChannels } from './telegramIngest';

const channel = (overrides: Record<string, unknown> = {}) => ({
  id: 'ch-1',
  name: 'Telegram',
  credentials: { botToken: '123456:test-token' },
  platform_metadata: { telegramOffset: 0 },
  account_id: 'acct-1',
  workspace_id: 'ws-1',
  created_by: null,
  created_at: '2026-12-21T22:50:00.000Z',
  ...overrides,
});

describe('telegram poller', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn();
  });

  it('selects the newest channel per bot token and skips duplicate connections', () => {
    const older = channel({ id: 'ch-old', created_at: '2026-12-10T12:00:00.000Z' });
    const newer = channel({ id: 'ch-new', created_at: '2026-12-21T22:50:00.000Z' });
    const otherBot = channel({ id: 'ch-other', credentials: { botToken: '999:other' } });
    const result = selectTelegramPollChannels([older, newer, otherBot] as never);
    expect(result.picked.map((c) => c.id)).toEqual(['ch-new', 'ch-other']);
    expect(result.skipped).toEqual(['ch-old']);
  });

  it('ingests a pending update with a null created_by without a uuid cast failure', async () => {
    const clientCalls: Array<{ sql: string; params: unknown[] }> = [];
    const poolCalls: Array<{ sql: string; params: unknown[] }> = [];
    const client = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        clientCalls.push({ sql, params });
        if (sql.includes('FROM workspace_members')) return { rows: [] };
        if (sql.includes('FROM users WHERE account_id')) return { rows: [{ id: 'user-1' }] };
        if (sql.includes('FROM conversations WHERE channel_id')) return { rows: [] };
        if (sql.includes('INSERT INTO conversations')) return { rows: [{ id: 'conv-tg-1' }] };
        if (sql.includes('FROM messages WHERE conversation_id')) return { rows: [] };
        if (sql.includes('INSERT INTO messages')) return { rows: [{ id: 'msg-tg-1' }] };
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const pool = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        poolCalls.push({ sql, params });
        return { rows: [] };
      }),
      connect: vi.fn(async () => client),
    } as unknown as Pool;
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        result: [{
          update_id: 879084124,
          message: {
            message_id: 5,
            date: 1797893481,
            text: 'Hello',
            chat: { id: 439310446, type: 'private' },
            from: { id: 439310446, first_name: 'Oluwatobi', username: 'tobsowo' },
          },
        }],
      }),
    });

    const res = await pollTelegramChannel(pool, undefined, channel() as never);
    expect(res).toEqual({ newMessages: 1 });

    const memberLookup = clientCalls.find((c) => c.sql.includes('FROM workspace_members'));
    expect(memberLookup?.sql).toContain('$2::uuid');
    expect(memberLookup?.params).toEqual(['ws-1', null]);
    const messageInsert = clientCalls.find((c) => c.sql.includes('INSERT INTO messages'));
    expect(messageInsert?.params[2]).toBe('Hello');
    expect(messageInsert?.params[0]).toBe('conv-tg-1');
    const offsetUpdate = poolCalls.find((c) => c.sql.includes('UPDATE channels SET platform_metadata'));
    expect(String(offsetUpdate?.params[1])).toContain('"telegramOffset":879084125');
  });

  it('polls each bot token only once across duplicate active channels', async () => {
    const rows = [
      channel({ id: 'ch-old', created_at: '2026-12-10T12:00:00.000Z' }),
      channel({ id: 'ch-new', created_at: '2026-12-21T22:50:00.000Z' }),
    ];
    const pool = {
      query: vi.fn(async () => ({ rows })),
      connect: vi.fn(async () => ({
        query: vi.fn(async () => ({ rows: [{ id: 'user-1' }] })),
        release: vi.fn(),
      })),
    } as unknown as Pool;
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: [] }),
    });
    const res = await pollAllTelegramChannels(pool, undefined);
    expect(res.channels).toBe(1);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
});
