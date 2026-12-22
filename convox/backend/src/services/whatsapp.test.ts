import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockConfig = {
  meta: {
    appId: 'META_APP_ID',
    appSecret: 'META_APP_SECRET',
    apiVersion: 'v21.0',
    redirectUri: 'https://staging.convocx.com/api/channels/oauth/callback',
    webhookVerifyToken: 'verify-token',
    appVerificationStatus: 'pending',
  },
  jwt: { secret: 'test-secret-at-least-32-chars-long!!' },
};

vi.mock('../config', () => ({ config: mockConfig }));

vi.mock('../config/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

vi.mock('./metaGraph', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./metaGraph')>();
  return {
    ...actual,
    verifyMetaWebhookSignature: vi.fn((body: Buffer, sig: string | undefined) => Boolean(sig && sig.length > 0)),
  };
});

describe('whatsapp', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn();
  });

  describe('isWhatsAppConfigured / getWhatsAppEmbeddedConfig', () => {
    it('is configured when the owned Meta app is set', async () => {
      const mod = await import('./whatsapp');
      expect(mod.isWhatsAppConfigured()).toBe(true);
      const cfg = mod.getWhatsAppEmbeddedConfig();
      expect(cfg.configured).toBe(true);
      expect(cfg.appId).toBe('META_APP_ID');
      expect(cfg.version).toBe('21.0');
    });

    it('reports unconfigured when app id is missing', async () => {
      mockConfig.meta.appId = '';
      const mod = await import('./whatsapp');
      expect(mod.isWhatsAppConfigured()).toBe(false);
      expect(mod.getWhatsAppEmbeddedConfig().configured).toBe(false);
      mockConfig.meta.appId = 'META_APP_ID';
    });
  });

  describe('validateWhatsAppWaba', () => {
    it('returns valid with WABA identity on success', async () => {
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ id: '123456789', name: 'Test Business' }),
      } as any);
      const mod = await import('./whatsapp');
      const result = await mod.validateWhatsAppWaba('123456789', 'token');
      expect(result.valid).toBe(true);
      expect(result.name).toBe('Test Business');
    });

    it('returns invalid+reachable on a Graph rejection', async () => {
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: false,
        json: () => Promise.resolve({ error: { message: 'Invalid OAuth access token', code: 190 } }),
      } as any);
      const mod = await import('./whatsapp');
      const result = await mod.validateWhatsAppWaba('123456789', 'bad-token');
      expect(result.valid).toBe(false);
      expect(result.reachable).toBe(true);
    });

    it('returns invalid+unreachable on network failure', async () => {
      vi.mocked(global.fetch).mockRejectedValueOnce(new Error('ECONNREFUSED'));
      const mod = await import('./whatsapp');
      const result = await mod.validateWhatsAppWaba('123456789', 'token');
      expect(result.valid).toBe(false);
      expect(result.reachable).toBe(false);
    });
  });

  describe('listWhatsAppPhoneNumbers', () => {
    it('maps the phone_numbers edge to info objects', async () => {
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({
          data: [{ id: 'phone-1', display_phone_number: '+2348000000000', verified_name: 'Test Co' }],
        }),
      } as any);
      const mod = await import('./whatsapp');
      const numbers = await mod.listWhatsAppPhoneNumbers('waba-1', 'token');
      expect(numbers[0].id).toBe('phone-1');
      expect(numbers[0].displayPhoneNumber).toBe('+2348000000000');
    });
  });

  describe('sendWhatsAppMessage', () => {
    it('sends a text message to the phone-number-id endpoint', async () => {
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ messages: [{ id: 'wamid.123' }] }),
      } as any);
      const mod = await import('./whatsapp');
      const result = await mod.sendWhatsAppMessage('phone-1', 'token', '+2348000000000', { text: 'Hello' });

      const [url, init] = vi.mocked(global.fetch).mock.calls[0];
      expect(String(url)).toContain('/v21.0/phone-1/messages');
      const body = JSON.parse(init!.body as string);
      expect(body.messaging_product).toBe('whatsapp');
      expect(body.type).toBe('text');
      expect(body.text.body).toBe('Hello');
      expect(result.messageId).toBe('wamid.123');
    });

    it('quotes an earlier message with the Cloud API context id', async () => {
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ messages: [{ id: 'wamid.quoted' }] }),
      } as any);
      const mod = await import('./whatsapp');
      await mod.sendWhatsAppMessage('phone-1', 'token', '+2348000000000', { text: 'Quoted', contextMessageId: 'wamid.orig' });
      const body = JSON.parse(vi.mocked(global.fetch).mock.calls[0][1]!.body as string);
      expect(body.context).toEqual({ message_id: 'wamid.orig' });
    });

    it('sends a template message with name/language', async () => {
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ messages: [{ id: 'wamid.template' }] }),
      } as any);
      const mod = await import('./whatsapp');
      const result = await mod.sendWhatsAppMessage('phone-1', 'token', '+2348000000000', {
        template: { name: 'order_confirmation', language: { code: 'en_US' } },
      });
      const body = JSON.parse(vi.mocked(global.fetch).mock.calls[0][1]!.body as string);
      expect(body.type).toBe('template');
      expect(body.template.name).toBe('order_confirmation');
      expect(result.messageId).toBe('wamid.template');
    });

    it('returns a structured error when Meta rejects the send', async () => {
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: false,
        json: () => Promise.resolve({
          error: { message: 'Message Undeliverable', code: 131047, error_subcode: 2490010 },
        }),
      } as any);
      const mod = await import('./whatsapp');
      const result = await mod.sendWhatsAppMessage('phone-1', 'token', '+2348000000000', { text: 'Late reply' });
      expect(result.error).toContain('Message Undeliverable');
      expect(result.code).toBe(131047);
    });
  });

  describe('listWhatsAppTemplates', () => {
    it('returns template list from the WABA message_templates edge', async () => {
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({
          data: [{ id: 't1', name: 'hello', status: 'APPROVED', category: 'UTILITY', language: 'en_US' }],
        }),
      } as any);
      const mod = await import('./whatsapp');
      const templates = await mod.listWhatsAppTemplates('waba-1', 'token');
      expect(templates[0].name).toBe('hello');
      expect(templates[0].status).toBe('APPROVED');
    });
  });

  describe('webhook HMAC gate (B-3.2)', () => {
    it('accepts the exact Meta signature, rejects tampered/empty ones', async () => {
      const crypto = await import('node:crypto');
      const actual = (await vi.importActual<typeof import('./metaGraph')>('./metaGraph'));
      const { verifyMetaWebhookSignature } = actual;
      const body = Buffer.from(JSON.stringify({ object: 'whatsapp', entry: [] }));
      const good = 'sha256=' + crypto.createHmac('sha256', 'META_APP_SECRET').update(body).digest('hex');
      expect(verifyMetaWebhookSignature(body, good)).toBe(true);
      const bad = good.slice(0, -2) + (good.endsWith('00') ? '11' : '00');
      expect(verifyMetaWebhookSignature(body, bad)).toBe(false);
      expect(verifyMetaWebhookSignature(body, undefined)).toBe(false);
      expect(verifyMetaWebhookSignature(body, '')).toBe(false);
      expect(verifyMetaWebhookSignature(body, 'sha256=short')).toBe(false);
    });
  });

  describe('parseWhatsAppWebhook', () => {
    it('extracts text messages from a whatsapp object payload', async () => {
      const mod = await import('./whatsapp');
      const payload = {
        object: 'whatsapp',
        entry: [{
          id: '1234',
          changes: [{
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '16505551111', phone_number_id: 'phone-1' },
              contacts: [{ profile: { name: 'Alice' }, wa_id: '2348000000000' }],
              messages: [{
                from: '2348000000000', id: 'wamid.1', timestamp: '1700000000', type: 'text',
                text: { body: 'Hello support' },
              }],
            },
          }],
        }],
      };
      const parsed = mod.parseWhatsAppWebhook(payload as any);
      expect(parsed).toHaveLength(1);
      expect(parsed[0].phoneNumberId).toBe('phone-1');
      expect(parsed[0].from).toBe('2348000000000');
      expect(parsed[0].contactName).toBe('Alice');
      expect(parsed[0].message.type).toBe('text');
      expect(parsed[0].message.textBody).toBe('Hello support');
    });

    it('extracts image messages with caption + media', async () => {
      const mod = await import('./whatsapp');
      const payload = {
        object: 'whatsapp',
        entry: [{
          id: '1234',
          changes: [{
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '16505551111', phone_number_id: 'phone-1' },
              contacts: [{ profile: { name: 'Bob' }, wa_id: '2348111111111' }],
              messages: [{
                from: '2348111111111', id: 'wamid.2', timestamp: '1700000001', type: 'image',
                image: { mime_type: 'image/jpeg', sha256: 'abc', id: 'media-1', caption: 'Order photo' },
              }],
            },
          }],
        }],
      };
      const parsed = mod.parseWhatsAppWebhook(payload as any);
      expect(parsed[0].message.type).toBe('image');
      expect(parsed[0].message.caption).toBe('Order photo');
      expect(parsed[0].message.media?.id).toBe('media-1');
    });

    it('skips non-message changes (statuses)', async () => {
      const mod = await import('./whatsapp');
      const payload = {
        object: 'whatsapp',
        entry: [{
          id: '1234',
          changes: [{
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '16505551111', phone_number_id: 'phone-1' },
              statuses: [{ id: 'wamid.sent', status: 'delivered' }],
            },
          }],
        }],
      };
      const parsed = mod.parseWhatsAppWebhook(payload as any);
      expect(parsed).toHaveLength(0);
    });
  });

  describe('evaluate24hWindow', () => {
    it('marks a recent inbound as within the window', async () => {
      const mod = await import('./whatsapp');
      const recent = new Date(Date.now() - 60 * 1000).toISOString();
      expect(mod.evaluate24hWindow(recent).within24h).toBe(true);
    });

    it('marks an old inbound as outside the window', async () => {
      const mod = await import('./whatsapp');
      const old = new Date(Date.now() - 25 * 3600 * 1000).toISOString();
      const state = mod.evaluate24hWindow(old);
      expect(state.within24h).toBe(false);
      expect(state.hoursElapsed).toBeGreaterThan(24);
    });

    it('returns within24h=false when there is no inbound', async () => {
      const mod = await import('./whatsapp');
      expect(mod.evaluate24hWindow(null).within24h).toBe(false);
    });
  });
});