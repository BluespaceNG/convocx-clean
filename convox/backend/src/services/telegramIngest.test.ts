import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Pool } from 'pg';

vi.mock('../config/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('../utils/crypto', () => ({
  decryptCredentials: (v: Record<string, unknown>) => v,
}));
vi.mock('./automation', () => ({ evaluateAutomation: vi.fn(async () => undefined) }));
vi.mock('./push', () => ({ notifyNewInboundMessage: vi.fn(async () => undefined) }));
vi.mock('./autoReply', () => ({ maybeAutoReply: vi.fn(async () => ({ sent: false })) }));

import { handleTelegramWebhook, pollAllTelegramChannels, pollTelegramChannel, selectTelegramPollChannels } from './telegramIngest';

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

    const published: Array<{ channel: string; body: Record<string, unknown> }> = [];
    const redis = {
      publish: vi.fn(async (channel: string, raw: string) => {
        published.push({ channel, body: JSON.parse(raw) });
        return 1;
      }),
    };
    const res = await pollTelegramChannel(pool, redis, channel() as never);
    expect(res).toEqual({ newMessages: 1 });

    const fetchUrl = String((global.fetch as ReturnType<typeof vi.fn>).mock.calls[0][0]);
    expect(fetchUrl).toContain('allowed_updates=');
    expect(decodeURIComponent(fetchUrl)).toContain('message_reaction');
    const memberLookup = clientCalls.find((c) => c.sql.includes('FROM workspace_members'));
    expect(memberLookup?.sql).toContain('$2::uuid');
    expect(memberLookup?.params).toEqual(['ws-1', null]);
    const messageInsert = clientCalls.find((c) => c.sql.includes('INSERT INTO messages'));
    expect(messageInsert?.params[2]).toBe('Hello');
    expect(messageInsert?.params[0]).toBe('conv-tg-1');
    const offsetUpdate = poolCalls.find((c) => c.sql.includes('UPDATE channels SET platform_metadata'));
    expect(String(offsetUpdate?.params[1])).toContain('"telegramOffset":879084125');

    // Live portal updates: per-thread + account new_message and queue update.
    const msgEvent = published.find((p) => p.channel === 'conversation:conv-tg-1:messages');
    expect(msgEvent?.body.type).toBe('new_message');
    expect((msgEvent?.body.message as { body?: string })?.body).toBe('Hello');
    expect(published.some((p) => p.channel === 'account:acct-1:updates' && p.body.type === 'new_message')).toBe(true);
    expect(published.some((p) => p.channel === 'account:acct-1:updates' && p.body.type === 'conversation_updated')).toBe(true);
  });

  it('applies inbound Telegram message_reaction updates to the target message metadata', async () => {
    const clientCalls: Array<{ sql: string; params: unknown[] }> = [];
    const published: Array<{ channel: string; body: Record<string, unknown> }> = [];
    const client = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        clientCalls.push({ sql, params });
        if (sql.includes('FROM workspace_members')) return { rows: [] };
        if (sql.includes('FROM users WHERE account_id')) return { rows: [{ id: 'user-1' }] };
        if (sql.includes('FROM conversations WHERE channel_id')) return { rows: [{ id: 'conv-tg-1' }] };
        if (sql.includes('SELECT id, conversation_id, metadata FROM messages')) {
          return { rows: [{ id: 'msg-tg-1', conversation_id: 'conv-tg-1', metadata: { telegram: { chatId: '439310446', messageId: 5 } } }] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const pool = {
      query: vi.fn(async () => ({ rows: [] })),
      connect: vi.fn(async () => client),
    } as unknown as Pool;
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        result: [{
          update_id: 879084130,
          message_reaction: {
            chat: { id: 439310446 },
            message_id: 5,
            new_reaction: [{ type: 'emoji', emoji: '👍' }],
          },
        }],
      }),
    });
    const redis = {
      publish: vi.fn(async (channel: string, raw: string) => {
        published.push({ channel, body: JSON.parse(raw) });
        return 1;
      }),
    };

    const res = await pollTelegramChannel(pool, redis, channel({ platform_metadata: { telegramOffset: 0 } }) as never);
    expect(res).toEqual({ newMessages: 0 });
    const update = clientCalls.find((c) => c.sql.includes('UPDATE messages SET metadata'));
    expect((update?.params[1] as { meta?: { reaction?: string } })?.meta?.reaction).toBe('👍');
    const updEvent = published.find((p) => p.body.type === 'message_updated');
    expect(updEvent?.channel).toBe('conversation:conv-tg-1:messages');
    expect((updEvent?.body.message as { metadata?: { meta?: { reaction?: string } } })?.metadata?.meta?.reaction).toBe('👍');
  });

  it('uses long polling so new messages are returned as soon as they arrive', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      json: async () => ({ ok: true, result: [] }),
    });
    const pg = { query: vi.fn() } as unknown as Pool;
    const res = await pollTelegramChannel(pg, undefined, channel() as never, { longPollSeconds: 25 });
    expect(res).toEqual({ newMessages: 0 });
    const [url, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(decodeURIComponent(String(url))).toContain('timeout=25');
    expect((init as RequestInit).signal).toBeTruthy();
  });

  it('processes Telegram webhook updates after verifying the channel secret', async () => {
    const channelId = '11111111-1111-4111-8111-111111111111';
    const secret = 'a'.repeat(32);
    const poolCalls: Array<{ sql: string; params: unknown[] }> = [];
    const published: Array<{ channel: string; body: Record<string, unknown> }> = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM workspace_members')) return { rows: [] };
        if (sql.includes('FROM users WHERE account_id')) return { rows: [{ id: 'user-1' }] };
        if (sql.includes('FROM conversations WHERE channel_id')) return { rows: [{ id: 'conv-tg-1' }] };
        if (sql.includes('FROM messages WHERE conversation_id')) return { rows: [] };
        if (sql.includes('INSERT INTO messages')) return { rows: [{ id: 'msg-tg-wh' }] };
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const pool = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        poolCalls.push({ sql, params });
        if (sql.includes('FROM channels WHERE id::text')) {
          return { rows: [channel({ id: channelId, platform_metadata: { telegramOffset: 10, telegramWebhookSecret: secret } })] };
        }
        return { rows: [] };
      }),
      connect: vi.fn(async () => client),
    } as unknown as Pool;
    const redis = {
      publish: vi.fn(async (ch: string, raw: string) => { published.push({ channel: ch, body: JSON.parse(raw) }); return 1; }),
    };
    const update = {
      update_id: 50,
      message: {
        message_id: 9, date: 1797901200, text: 'Webhook hello',
        chat: { id: 439310446, type: 'private' }, from: { id: 439310446, first_name: 'Oluwatobi' },
      },
    };
    const bad = await handleTelegramWebhook(pool, redis, channelId, 'wrong', 'wrong', update as never);
    expect(bad.status).toBe(403);
    const ok = await handleTelegramWebhook(pool, redis, channelId, secret, secret, update as never);
    expect(ok).toMatchObject({ ok: true, status: 200, newMessages: 1 });
    expect(published.some((p) => p.channel === 'conversation:conv-tg-1:messages' && p.body.type === 'new_message')).toBe(true);
    const metaUpdate = poolCalls.find((c) => c.sql.includes('UPDATE channels SET platform_metadata'));
    expect((metaUpdate?.params[1] as string)).toContain('"telegramOffset":51');
  });

  it('registers a Telegram webhook when a public base URL is available', async () => {
    const channelId = '11111111-1111-4111-8111-111111111111';
    const rows = [channel({ id: channelId, platform_metadata: { telegramOffset: 10 } })];
    const pool = {
      query: vi.fn(async () => ({ rows })),
      connect: vi.fn(),
    } as unknown as Pool;
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      json: async () => ({ ok: true, result: true }),
    });
    const res = await pollAllTelegramChannels(pool, undefined, { webhookBaseUrl: 'https://staging.convocx.com' });
    expect(res.channels).toBe(0);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(String(url)).toContain('/setWebhook');
    const body = JSON.parse(String(init.body));
    expect(body.url).toMatch(new RegExp(`^https://staging\\.convocx\\.com/api/webhooks/telegram/${channelId}/[a-f0-9]+$`));
    expect(body.allowed_updates).toEqual(['message', 'message_reaction']);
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
