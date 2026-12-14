import { describe, it, expect, vi } from 'vitest';
import {
  parseWhatsAppWebhookEvents,
  findWhatsAppChannel,
  ingestWhatsAppEvent,
  whatsAppBodyText,
} from './whatsappWebhook';

vi.mock('../config', () => ({
  config: { encryptionKey: 'a'.repeat(64) },
}));

vi.mock('../config/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { encryptCredentials } from '../utils/crypto';

const textPayload = {
  object: 'whatsapp',
  entry: [
    {
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { display_phone_number: '15550001111', phone_number_id: 'pn-1' },
            contacts: [{ profile: { name: 'Jane' }, wa_id: '2348000000001' }],
            messages: [{ from: '2348000000001', id: 'wamid.1', timestamp: '1790000000', type: 'text', text: { body: 'Hello' } }],
          },
        },
      ],
    },
  ],
};

describe('parseWhatsAppWebhookEvents', () => {
  it('parses text messages with contact names', () => {
    const events = parseWhatsAppWebhookEvents(textPayload);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      phoneNumberId: 'pn-1', from: '2348000000001', contactName: 'Jane',
      messageId: 'wamid.1', text: 'Hello',
    });
  });

  it('ignores statuses and non-whatsapp objects', () => {
    expect(parseWhatsAppWebhookEvents({ object: 'page', entry: [] })).toEqual([]);
    expect(
      parseWhatsAppWebhookEvents({
        object: 'whatsapp',
        entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: 'pn-1' }, statuses: [{}] } }] }],
      }),
    ).toEqual([]);
    expect(parseWhatsAppWebhookEvents(null)).toEqual([]);
  });

  it('falls back to captions and labels for media', () => {
    expect(whatsAppBodyText({ type: 'image', image: { caption: 'See this' } } as never)).toBe('See this');
    expect(whatsAppBodyText({ type: 'audio' } as never)).toBe('📎 Audio');
  });
});

function pgWithNumbers(ids: string[]) {
  return {
    query: vi.fn(async (sql: string) => {
      if (sql.includes("platform = 'whatsapp'")) {
        return {
          rows: ids.map((id, i) => ({
            id: `ch-${i}`, name: 'WA', platform: 'whatsapp', account_id: 'acct-1',
            workspace_id: null, credentials: encryptCredentials({ phoneNumberId: id, accessToken: 't' }),
          })),
        };
      }
      return { rows: [] };
    }),
  } as unknown as import('pg').Pool;
}

const waEvent = {
  phoneNumberId: 'pn-1', from: '2348000000001', contactName: 'Jane',
  messageId: 'wamid.1', text: 'Hello', timestamp: 1790000000000, messageType: 'text',
};

describe('findWhatsAppChannel', () => {
  it('matches by phoneNumberId', async () => {
    const pg = pgWithNumbers(['pn-9', 'pn-1']);
    expect((await findWhatsAppChannel(pg, waEvent))?.id).toBe('ch-1');
  });
  it('returns null for unknown numbers', async () => {
    const pg = pgWithNumbers(['pn-9']);
    expect(await findWhatsAppChannel(pg, waEvent)).toBeNull();
  });
});

describe('ingestWhatsAppEvent', () => {
  const channel = { id: 'ch-1', name: 'WA', platform: 'whatsapp', account_id: 'acct-1', workspace_id: null, credentials: {} };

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
    return { pg: { query } as unknown as import('pg').Pool };
  }

  it('creates conversation + message keyed by wamid and publishes live', async () => {
    const { pg } = pgMock();
    const published: string[] = [];
    const redis = { publish: vi.fn(async (c: string) => { published.push(c); }) } as never;
    const res = await ingestWhatsAppEvent(pg, redis, channel, waEvent);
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
    await ingestWhatsAppEvent(pg, undefined, channel, waEvent);
    const res = await ingestWhatsAppEvent(pg, undefined, channel, waEvent);
    expect(res.created).toBe(false);
  });
});

describe('parseWhatsAppWebhookEvents — media', () => {
  it('carries image media id/mime/caption alongside the text', () => {
    const events = parseWhatsAppWebhookEvents({
      object: 'whatsapp',
      entry: [{ changes: [{ field: 'messages', value: {
        metadata: { phone_number_id: 'pn-1' },
        contacts: [{ profile: { name: 'Jane' }, wa_id: '2348000000001' }],
        messages: [{ from: '2348000000001', id: 'wamid.img', timestamp: '1790000000', type: 'image', image: { id: 'media-123', mime_type: 'image/jpeg', caption: 'look at this' } }],
      } }] }],
    });
    expect(events).toHaveLength(1);
    expect(events[0].media).toEqual(expect.objectContaining({ id: 'media-123', mimeType: 'image/jpeg', caption: 'look at this' }));
    expect(events[0].text).toBe('look at this');
  });

  it('carries document filename', () => {
    const events = parseWhatsAppWebhookEvents({
      object: 'whatsapp',
      entry: [{ changes: [{ field: 'messages', value: {
        metadata: { phone_number_id: 'pn-1' },
        messages: [{ from: '2348000000001', id: 'wamid.doc', timestamp: '1790000000', type: 'document', document: { id: 'media-9', mime_type: 'application/pdf', filename: 'invoice.pdf' } }],
      } }] }],
    });
    expect(events[0].media?.filename).toBe('invoice.pdf');
  });
});

describe('real Meta payload object name', () => {
  it('accepts object=whatsapp_business_account (actual Meta webhook shape)', () => {
    const events = parseWhatsAppWebhookEvents({
      object: 'whatsapp_business_account',
      entry: [{ changes: [{ field: 'messages', value: {
        messaging_product: 'whatsapp',
        metadata: { display_phone_number: '15550001111', phone_number_id: 'pn-1' },
        messages: [{ from: '2348000000001', id: 'wamid.real', timestamp: '1790000000', type: 'text', text: { body: 'Real shape' } }],
      } }] }],
    });
    expect(events).toHaveLength(1);
    expect(events[0].text).toBe('Real shape');
  });
});

describe('WhatsApp reactions (inbound)', () => {
  const channel = { id: 'ch-1', name: 'WA', platform: 'whatsapp', account_id: 'acct-1', workspace_id: null, credentials: {} };

  it('parses type=reaction into a reaction event, not a message', () => {
    const events = parseWhatsAppWebhookEvents({
      object: 'whatsapp_business_account',
      entry: [{ changes: [{ field: 'messages', value: {
        metadata: { phone_number_id: 'pn-1' },
        messages: [{ from: '2348000000001', id: 'wamid.reactevt', timestamp: '1790000000', type: 'reaction', reaction: { message_id: 'wamid.orig', emoji: '❤️' } }],
      } }] }],
    });
    expect(events).toHaveLength(1);
    expect(events[0].reaction).toEqual({ mid: 'wamid.orig', emoji: '❤️' });
    expect(events[0].text).toBe('');
  });

  it('applies the reaction to the target message instead of creating a new message', async () => {
    const updates: Array<{ sql: string; params: unknown[] }> = [];
    const pg = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        updates.push({ sql, params });
        if (sql.includes('FROM messages WHERE external_id')) {
          return { rows: [{ id: 'db-orig', metadata: { whatsapp: { type: 'text' } }, conversation_id: 'convo-1' }] };
        }
        return { rows: [] };
      }),
    } as unknown as import('pg').Pool;
    const published: string[] = [];
    const redis = { publish: vi.fn(async (c: string) => { published.push(c); }) } as never;

    const res = await ingestWhatsAppEvent(pg, redis, channel, {
      phoneNumberId: 'pn-1', from: '2348000000001', messageId: 'wamid.reactevt',
      text: '', timestamp: 1790000000000, messageType: 'reaction',
      reaction: { mid: 'wamid.orig', emoji: '❤️' },
    });
    expect(res.created).toBe(false);
    expect(res.conversationId).toBe('convo-1');
    const upd = updates.find((u) => u.sql.startsWith('UPDATE messages SET metadata'));
    expect(upd).toBeDefined();
    expect(JSON.stringify(upd!.params[1])).toContain('❤️');
    expect(published).toContain('conversation:convo-1:messages');
    // crucially: no INSERT of a new message row
    expect(updates.some((u) => u.sql.startsWith('INSERT INTO messages'))).toBe(false);
  });

  it('drops reactions to unknown messages silently', async () => {
    const pg = { query: vi.fn(async () => ({ rows: [] })) } as unknown as import('pg').Pool;
    const res = await ingestWhatsAppEvent(pg, undefined, channel, {
      phoneNumberId: 'pn-1', from: '2348000000001', messageId: 'wamid.x',
      text: '', timestamp: 1790000000000, messageType: 'reaction',
      reaction: { mid: 'wamid.missing', emoji: '👍' },
    });
    expect(res.created).toBe(false);
  });
});
