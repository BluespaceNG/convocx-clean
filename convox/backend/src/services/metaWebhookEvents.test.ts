/**
 * Meta + WhatsApp webhook event-surface tests: reactions, receipts,
 * reply-to threading, attachments, WhatsApp statuses.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../config', () => ({
  config: { meta: { apiVersion: 'v21.0', appId: 'a', appSecret: 's', webhookVerifyToken: 't' } },
}));
vi.mock('../config/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import {
  parseMetaWebhookEvents,
  applyMetaReceipt,
} from './metaWebhook';
import { parseWhatsAppStatusEvents } from './whatsappWebhook';

describe('parseMetaWebhookEvents', () => {
  it('parses reactions into reaction events', () => {
    const events = parseMetaWebhookEvents({
      object: 'page',
      entry: [{ messaging: [{ sender: { id: 'u1' }, recipient: { id: 'p1' }, timestamp: 1, reaction: { reaction: 'love', emoji: '❤️', mid: 'm-1', user_id: 'u1' } }] }],
    });
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe('reaction');
    expect(events[0].mid).toBe('m-1');
    expect((events[0] as { reaction: string }).reaction).toBe('❤️');
  });

  it('parses delivery + read receipts', () => {
    const events = parseMetaWebhookEvents({
      object: 'page',
      entry: [{ messaging: [
        { sender: { id: 'u1' }, recipient: { id: 'p1' }, timestamp: 1, delivery: { mids: ['m-2'], watermark: 5 } },
        { sender: { id: 'u1' }, recipient: { id: 'p1' }, timestamp: 2, read: { watermark: 9 } },
      ] }],
    });
    expect(events).toHaveLength(2);
    expect(events[0].kind).toBe('receipt');
    expect((events[0] as { receipt: string }).receipt).toBe('delivered');
    expect(events[1].kind).toBe('receipt');
    expect((events[1] as { receipt: string }).receipt).toBe('read');
  });

  it('parses attachments + reply_to on messages', () => {
    const events = parseMetaWebhookEvents({
      object: 'instagram',
      entry: [{ messaging: [{
        sender: { id: 'u1' }, recipient: { id: 'p1' }, timestamp: 3,
        message: { mid: 'm-3', text: 'look', attachments: [{ type: 'image', payload: { url: 'https://cdn/x.jpg' } }], reply_to: { mid: 'm-0' } },
      }] }],
    });
    expect(events).toHaveLength(1);
    const msg = events[0] as { attachments: unknown[]; replyToMid?: string };
    expect(msg.attachments).toHaveLength(1);
    expect(msg.replyToMid).toBe('m-0');
  });

  it('still drops echoes', () => {
    const events = parseMetaWebhookEvents({
      object: 'page',
      entry: [{ messaging: [{ sender: { id: 'u1' }, recipient: { id: 'p1' }, timestamp: 4, message: { mid: 'm-4', text: 'echo', is_echo: true } }] }],
    });
    expect(events).toHaveLength(0);
  });
});

describe('applyMetaReceipt', () => {
  it('marks outbound messages read up to the watermark', async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const pg = { query: vi.fn(async (sql: string, params?: unknown[]) => { calls.push({ sql, params: params ?? [] }); return { rows: [] }; }) } as never;
    const channel = { id: 'ch-1', name: 'n', platform: 'facebook', account_id: 'a', workspace_id: null, credentials: {} };
    await applyMetaReceipt(pg, channel as never, { kind: 'receipt', pageId: 'p', receipt: 'read', mids: [], watermark: 1790000000000, timestamp: 1790000000000 });
    expect(calls[0].sql).toContain('read_at');
    expect(calls[0].sql).toContain('c.channel_id = $1');
  });
});

describe('parseWhatsAppStatusEvents', () => {
  it('parses statuses into receipt events', () => {
    const events = parseWhatsAppStatusEvents({
      object: 'whatsapp',
      entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: 'pn-1' }, statuses: [
        { id: 'wamid-1', status: 'delivered', timestamp: '1790000000' },
        { id: 'wamid-1', status: 'read', timestamp: '1790000001' },
      ] } }] }],
    });
    expect(events).toHaveLength(2);
    expect(events[0].status).toBe('delivered');
    expect(events[1].status).toBe('read');
  });
});

describe('parseMetaWebhookEvents — Messenger reaction shape', () => {
  it('parses message.reaction {mid, action, emoji} (Messenger nested shape)', () => {
    const events = parseMetaWebhookEvents({
      object: 'page',
      entry: [{ messaging: [{
        sender: { id: 'u1' }, recipient: { id: 'p1' }, timestamp: 5,
        message: { mid: 'm-react-1', text: '', reaction: { mid: 'm-orig', action: 'react', reaction: 'love', emoji: '❤️' } },
      }] }],
    });
    expect(events).toHaveLength(1);
    const ev = events[0] as { kind: string; mid?: string; reaction?: string };
    expect(ev.kind).toBe('reaction');
    expect(ev.mid).toBe('m-orig');
    expect(ev.reaction).toBe('❤️');
  });

  it('maps action=remove to an empty reaction (clear)', () => {
    const events = parseMetaWebhookEvents({
      object: 'page',
      entry: [{ messaging: [{
        sender: { id: 'u1' }, recipient: { id: 'p1' }, timestamp: 6,
        message: { mid: 'm-react-2', reaction: { mid: 'm-orig', action: 'remove', reaction: 'love' } },
      }] }],
    });
    expect(events).toHaveLength(1);
    expect((events[0] as { reaction: string }).reaction).toBe('');
  });
});
