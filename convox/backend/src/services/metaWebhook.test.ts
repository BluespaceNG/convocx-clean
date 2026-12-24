import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  parseMetaWebhookEvents,
  findMetaChannel,
  ingestMetaEvent,
  subscribePageToApp,
} from './metaWebhook';
import { encryptCredentials } from '../utils/crypto';

vi.mock('../config', () => ({
  config: {
    encryptionKey: 'a'.repeat(64),
    meta: { apiVersion: 'v27.0', appSecret: 's3cret', appId: '1' },
  },
}));

vi.mock('../config/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const pagePayload = {
  object: 'page',
  entry: [
    {
      messaging: [
        { sender: { id: 'user-1' }, recipient: { id: 'page-9' }, timestamp: 1790000000000, message: { mid: 'm-1', text: 'Hello' } },
        { sender: { id: 'user-1' }, recipient: { id: 'page-9' }, timestamp: 1790000001000, message: { mid: 'm-echo', text: 'Our reply', is_echo: true } },
      ],
    },
  ],
};

const igPayload = {
  object: 'instagram',
  entry: [{ messaging: [{ sender: { id: 'ig-user' }, recipient: { id: 'ig-7' }, timestamp: 1790000002000, message: { mid: 'm-ig', text: 'Hi IG' } }] }],
};

describe('parseMetaWebhookEvents', () => {
  it('parses page DMs and drops echoes', () => {
    const events = parseMetaWebhookEvents(pagePayload);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ senderId: 'user-1', pageId: 'page-9', messageId: 'm-1', text: 'Hello', object: 'page' });
  });

  it('parses instagram events', () => {
    const events = parseMetaWebhookEvents(igPayload);
    expect(events).toHaveLength(1);
    expect(events[0].object).toBe('instagram');
  });

  it('ignores non-message objects and read receipts', () => {
    expect(parseMetaWebhookEvents({ object: 'whatsapp' })).toEqual([]);
    expect(parseMetaWebhookEvents({ object: 'page', entry: [{ messaging: [{ sender: { id: 'a' }, recipient: { id: 'b' } }] }] })).toEqual([]);
    expect(parseMetaWebhookEvents(null)).toEqual([]);
  });

  it('turns postbacks into text events', () => {
    const events = parseMetaWebhookEvents({
      object: 'page',
      entry: [{ messaging: [{ sender: { id: 'u' }, recipient: { id: 'p' }, timestamp: 1, postback: { title: 'Get started', payload: 'GS' } }] }],
    });
    expect(events[0].text).toBe('Get started');
  });
});

function pgWithChannels(channels: Array<{ creds: Record<string, unknown>; id?: string }>) {
  return {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('FROM channels')) {
        return {
          rows: channels.map((c, i) => ({
            id: c.id ?? `ch-${i}`,
            name: 'Test',
            platform: 'facebook',
            account_id: 'acct-1',
            workspace_id: null,
            credentials: encryptCredentials(c.creds),
          })),
        };
      }
      return { rows: [] };
    }),
  } as unknown as import('pg').Pool;
}

describe('findMetaChannel', () => {
  const event = { kind: 'message' as const, senderId: 'u', pageId: 'page-9', messageId: 'm', text: 'hi', attachments: [], timestamp: 1, object: 'page' as const };
  const pageId = 'page-9';
  it('matches by pageId', async () => {
    const pg = pgWithChannels([{ creds: { pageId: 'page-9', pageAccessToken: 't' } }]);
    expect((await findMetaChannel(pg, pageId))?.id).toBe('ch-0');
  });
  it('matches by instagramPageId', async () => {
    const pg = pgWithChannels([{ creds: { pageId: 'other', instagramPageId: 'ig-7', pageAccessToken: 't' } }]);
    expect(await findMetaChannel(pg, 'ig-7')).not.toBeNull();
  });
  it('returns null for unknown pages', async () => {
    const pg = pgWithChannels([{ creds: { pageId: 'other', pageAccessToken: 't' } }]);
    expect(await findMetaChannel(pg, 'unknown-page')).toBeNull();
  });
  it('prefers the standalone channel exact pageId over a Facebook-linked Instagram fallback', async () => {
    const pg = pgWithChannels([
      { id: 'fb-linked', creds: { pageId: 'page-1', instagramPageId: 'ig-7', pageAccessToken: 't' } },
      { id: 'standalone', creds: { pageId: 'ig-7', instagramPageId: 'ig-7', pageAccessToken: 't2', instagramLogin: 'true' } },
    ]);
    expect((await findMetaChannel(pg, 'ig-7'))?.id).toBe('standalone');
  });
});

describe('ingestMetaEvent', () => {
  const channel = { id: 'ch-1', name: 'Messenger', platform: 'facebook', account_id: 'acct-1', workspace_id: null, credentials: {} };
  const event = { kind: 'message' as const, senderId: 'user-1', pageId: 'page-9', messageId: 'mid-1', text: 'Hello', attachments: [], timestamp: 1790000000000, object: 'page' as const };

  function pgMock() {
    const store = { convos: new Map<string, string>(), messages: new Set<string>() };
    const query = vi.fn(async (sql: string, params: unknown[]) => {
      if (sql.includes('FROM conversations')) {
        const found = store.convos.get(String(params[1]));
        return { rows: found ? [{ id: found }] : [] };
      }
      if (sql.startsWith('INSERT INTO conversations')) {
        const id = `convo-${store.convos.size + 1}`;
        store.convos.set(String(params[1]), id);
        return { rows: [{ id }] };
      }
      if (sql.includes('FROM messages')) {
        const key = `${params[0]}|${params[1]}`;
        return { rows: store.messages.has(key) ? [{ id: 'm-x' }] : [] };
      }
      if (sql.startsWith('INSERT INTO messages')) {
        store.messages.add(`${params[0]}|${params[1]}`);
        return { rows: [{ id: `db-${store.messages.size}` }] };
      }
      return { rows: [] };
    });
    return { pg: { query } as unknown as import('pg').Pool, query };
  }

  it('creates conversation + message and publishes live events', async () => {
    const { pg } = pgMock();
    const published: string[] = [];
    const redis = { publish: vi.fn(async (c: string) => { published.push(c); }) } as unknown as import('../db/redis').RedisClientType;
    const res = await ingestMetaEvent(pg, redis, channel, event);
    expect(res.created).toBe(true);
    expect(published.sort()).toEqual([
      'account:acct-1:updates',
      'account:acct-1:updates',
      'conversation:convo-1:messages',
      'conversation:convo-1:updates',
    ]);
  });

  it('is idempotent on redelivery', async () => {
    const { pg } = pgMock();
    await ingestMetaEvent(pg, undefined, channel, event);
    const res = await ingestMetaEvent(pg, undefined, channel, event);
    expect(res.created).toBe(false);
  });
});

describe('subscribePageToApp', () => {
  beforeEach(() => vi.unstubAllGlobals());
  it('returns true on Meta success', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true })));
    expect(await subscribePageToApp('page-9', 'tok')).toBe(true);
  });
  it('returns false on Meta failure without throwing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 400, text: async () => 'bad' })));
    expect(await subscribePageToApp('page-9', 'tok')).toBe(false);
  });
});
