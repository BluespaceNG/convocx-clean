import { describe, it, expect, vi } from 'vitest';
import { syncBorrowedInbox } from './allpostInbox';

function mixpostRow(overrides: Record<string, unknown> = {}) {
  return {
    msg_uuid: 'm-1',
    msg_body: 'Hello from IG',
    msg_direction: 0,
    msg_created: '2026-12-05 22:10:00',
    conv_uuid: 'c-1',
    conv_provider_conversation_id: 'ig-123',
    author_name: 'Jane Doe',
    author_handle: '@jane',
    author_avatar: null,
    ...overrides,
  };
}

function createPgMock(state: {
  conversations: Map<string, { id: string }>;
  messages: Set<string>;
}) {
  const calls: string[] = [];
  const client = {
    query: vi.fn(async (sql: string, params: unknown[]) => {
      calls.push(sql);
      if (sql.includes('FROM workspace_members') || sql.includes('FROM workspace_members wm')) {
        return { rows: [] };
      }
      if (sql.includes('FROM conversations') && sql.includes('channel_id')) {
        const key = `${params[0]}|${params[1]}`;
        const found = state.conversations.get(key);
        return { rows: found ? [found] : [] };
      }
      if (sql.startsWith('INSERT INTO conversations')) {
        const key = `${params[0]}|${params[1]}`;
        const row = { id: `convo-${state.conversations.size + 1}` };
        state.conversations.set(key, row);
        return { rows: [row] };
      }
      if (sql.includes('FROM messages')) {
        const key = `${params[0]}|${params[1]}`;
        return { rows: state.messages.has(key) ? [{ id: 'msg-x' }] : [] };
      }
      if (sql.startsWith('INSERT INTO messages')) {
        state.messages.add(`${params[0]}|${params[1]}`);
        return { rows: [{ id: `dbmsg-${state.messages.size}`, created_at: params[7] }] };
      }
      if (sql.startsWith('UPDATE conversations') || sql.startsWith('UPDATE channels')) {
        return { rows: [] };
      }
      if (sql.includes('set_config')) return { rows: [] };
      return { rows: [] };
    }),
    release: vi.fn(),
  };
  const pool = {
    query: vi.fn(async (sql: string) => {
      calls.push(sql);
      if (sql.includes('FROM channels')) {
        return {
          rows: [
            {
              id: 'ch-1',
              name: 'Instagram',
              platform: 'instagram',
              account_id: 'acct-1',
              workspace_id: null,
              platform_metadata: { borrowed: true, mixpostAccountUuid: 'mx-uuid-1' },
            },
          ],
        };
      }
      return { rows: [] };
    }),
    connect: vi.fn(async () => client),
  } as unknown as import('pg').Pool;
  return { pool, calls };
}

describe('M2 borrowed inbox bridge', () => {
  it('upserts a conversation + inbound message and advances the cursor', async () => {
    const state = { conversations: new Map(), messages: new Set<string>() };
    const { pool } = createPgMock(state);
    const queryMixpost = vi.fn(async (sql: string) => {
      if (sql.includes('FROM mixpost_accounts')) return [{ id: 42 }];
      return [mixpostRow()];
    });
    const published: Array<[string, string]> = [];
    const redis = { publish: vi.fn(async (c: string, m: string) => { published.push([c, m]); }) };

    const [res] = await syncBorrowedInbox(pool, queryMixpost as never, { redis: redis as never });
    expect(res.error).toBeUndefined();
    expect(res.newConversations).toBe(1);
    expect(res.newMessages).toBe(1);
    expect(res.cursor).toContain('2026-12-05');
    // Live fan-out: conversation messages + updates, account updates.
    expect(published.map(([c]) => c).sort()).toEqual([
      'account:acct-1:updates',
      'conversation:convo-1:messages',
      'conversation:convo-1:updates',
    ]);
    const msgEvent = JSON.parse(published.find(([c]) => c.endsWith(':messages'))![1]);
    expect(msgEvent.type).toBe('new_message');
    expect(msgEvent.message.direction).toBe('inbound');
  });

  it('is idempotent — reruns insert nothing new', async () => {
    const state = { conversations: new Map(), messages: new Set<string>() };
    const { pool } = createPgMock(state);
    const queryMixpost = vi.fn(async (sql: string) => {
      if (sql.includes('FROM mixpost_accounts')) return [{ id: 42 }];
      return [mixpostRow()];
    });
    await syncBorrowedInbox(pool, queryMixpost as never);
    // Second run: Mixpost returns the same row, but convo+message exist.
    const [res] = await syncBorrowedInbox(pool, queryMixpost as never);
    expect(res.newConversations).toBe(0);
    expect(res.newMessages).toBe(0);
  });

  it('maps Mixpost direction 1 to outbound', async () => {
    const state = { conversations: new Map(), messages: new Set<string>() };
    const { pool } = createPgMock(state);
    const queryMixpost = vi.fn(async (sql: string) => {
      if (sql.includes('FROM mixpost_accounts')) return [{ id: 42 }];
      return [mixpostRow({ msg_uuid: 'm-9', msg_direction: 1 })];
    });
    const published: Array<[string, string]> = [];
    const redis = { publish: vi.fn(async (c: string, m: string) => { published.push([c, m]); }) };
    const [res] = await syncBorrowedInbox(pool, queryMixpost as never, { redis: redis as never });
    expect(res.newMessages).toBe(1);
    const msgEvent = JSON.parse(published.find(([c]) => c.endsWith(':messages'))![1]);
    expect(msgEvent.message.direction).toBe('outbound');
  });

  it('never throws the batch when a Mixpost account is gone', async () => {
    const state = { conversations: new Map(), messages: new Set<string>() };
    const { pool } = createPgMock(state);
    const queryMixpost = vi.fn(async (sql: string) => {
      if (sql.includes('FROM mixpost_accounts')) return [];
      return [];
    });
    const results = await syncBorrowedInbox(pool, queryMixpost as never);
    expect(results).toHaveLength(1);
    expect(results[0].error).toMatch(/no longer exists/);
  });

  it('returns empty when no borrowed channels exist', async () => {
    const pool = {
      query: vi.fn(async () => ({ rows: [] })),
      connect: vi.fn(),
    } as unknown as import('pg').Pool;
    const results = await syncBorrowedInbox(pool, (async () => []) as never);
    expect(results).toEqual([]);
  });
});
