import { describe, it, expect } from 'vitest';
import { parseWhatsAppCallEvents } from './whatsappWebhook';
import { initiateWhatsAppCall } from './whatsapp';

describe('parseWhatsAppCallEvents', () => {
  it('parses calls field events', () => {
    const payload = {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          field: 'calls',
          value: {
            messaging_product: 'whatsapp',
            metadata: { phone_number_id: 'PNID1' },
            calls: [
              { id: 'call-123', from: '2347015124113', status: 'ringing', direction: 'user_initiated', timestamp: '1700000000' },
            ],
          },
        }],
      }],
    };
    const events = parseWhatsAppCallEvents(payload);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ callId: 'call-123', from: '2347015124113', status: 'ringing' });
  });

  it('ignores messages-field payloads', () => {
    expect(parseWhatsAppCallEvents({ object: 'whatsapp', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: 'P' }, messages: [] } }] }] })).toEqual([]);
  });
});

describe('initiateWhatsAppCall payload', () => {
  it('posts connect action to the calls edge', async () => {
    const calls: Array<{ url: string; body: string }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body ?? '') });
      return {
        ok: true,
        json: async () => ({ id: 'call-999' }),
      } as Response;
    }) as typeof fetch;
    try {
      const res = await initiateWhatsAppCall('PNID1', 'TOKEN', '2347015124113');
      expect(res.callId).toBe('call-999');
      expect(calls[0].url).toContain('/PNID1/calls');
      const body = JSON.parse(calls[0].body) as Record<string, unknown>;
      expect(body.messaging_product).toBe('whatsapp');
      expect(body.to).toBe('2347015124113');
      expect(body.actions).toEqual([{ action: 'connect' }]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
