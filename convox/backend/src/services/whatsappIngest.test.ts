import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../config/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

vi.mock('../utils/crypto', () => ({
  decryptCredentials: (c: Record<string, unknown>) => {
    if (c._enc && typeof c._enc === 'string') return JSON.parse(c._enc);
    return c;
  },
}));

vi.mock('./whatsapp', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./whatsapp')>();
  return {
    ...actual,
    sendWhatsAppMessage: vi.fn(),
  };
});

import { sendWhatsAppReply } from './whatsappIngest';
import { sendWhatsAppMessage } from './whatsapp';

describe('whatsappIngest', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const channel = {
    id: 'ch-1',
    name: 'WhatsApp — Test Co',
    credentials: {
      _enc: JSON.stringify({ accessToken: 'token', phoneNumberId: 'phone-1', businessAccountId: 'waba-1', phoneNumber: '+2348000000000' }),
    },
    account_id: 'acct-1',
    workspace_id: 'ws-1',
    created_by: null,
  };

  describe('sendWhatsAppReply', () => {
    it('rejects free-form text outside the 24h window', async () => {
      const pg = {
        query: vi.fn().mockResolvedValue({
          rows: [{ created_at: new Date(Date.now() - 25 * 3600 * 1000).toISOString() }],
        }),
      };
      const result = await sendWhatsAppReply(pg as any, channel as any, { id: 'convo-1' }, { to: '+2348000000000', body: 'Too late' });
      expect(result.error).toContain('24-hour');
      expect(result.code).toBe(131047);
      expect(sendWhatsAppMessage).not.toHaveBeenCalled();
    });

    it('sends free-form text inside the 24h window', async () => {
      const pg = {
        query: vi.fn().mockResolvedValue({
          rows: [{ created_at: new Date(Date.now() - 60 * 1000).toISOString() }],
        }),
      };
      vi.mocked(sendWhatsAppMessage).mockResolvedValue({ messageId: 'wamid.reply' });

      const result = await sendWhatsAppReply(pg as any, channel as any, { id: 'convo-1' }, { to: '+2348000000000', body: 'Hello again' });
      expect(result.messageId).toBe('wamid.reply');
      expect(result.within24h).toBe(true);
      const [phoneNumberId, accessToken, to, message] = vi.mocked(sendWhatsAppMessage).mock.calls[0];
      expect(phoneNumberId).toBe('phone-1');
      expect(accessToken).toBe('token');
      expect(to).toBe('+2348000000000');
      expect(message.text).toBe('Hello again');
    });

    it('forwards quote context only for free-form replies', async () => {
      const pg = {
        query: vi.fn().mockResolvedValue({
          rows: [{ created_at: new Date(Date.now() - 60 * 1000).toISOString() }],
        }),
      };
      vi.mocked(sendWhatsAppMessage).mockResolvedValue({ messageId: 'wamid.context' });
      await sendWhatsAppReply(pg as any, channel as any, { id: 'convo-1' }, {
        to: '+2348000000000', body: 'Quoted reply', contextMessageId: 'wamid.orig',
      });
      expect(vi.mocked(sendWhatsAppMessage).mock.calls[0][3].contextMessageId).toBe('wamid.orig');
    });

    it('sends a template regardless of window state', async () => {
      const pg = {
        query: vi.fn().mockResolvedValue({
          rows: [{ created_at: new Date(Date.now() - 25 * 3600 * 1000).toISOString() }],
        }),
      };
      vi.mocked(sendWhatsAppMessage).mockResolvedValue({ messageId: 'wamid.template' });

      const result = await sendWhatsAppReply(pg as any, channel as any, { id: 'convo-1' }, {
        to: '+2348000000000',
        body: 'ignored',
        template: { name: 'order_update', language: 'en_US' },
      });
      expect(result.messageId).toBe('wamid.template');
      const message = vi.mocked(sendWhatsAppMessage).mock.calls[0][3];
      expect(message.template).toEqual({ name: 'order_update', language: { code: 'en_US' }, components: undefined });
    });

    it('propagates a Cloud API send error', async () => {
      const pg = {
        query: vi.fn().mockResolvedValue({
          rows: [{ created_at: new Date(Date.now() - 60 * 1000).toISOString() }],
        }),
      };
      vi.mocked(sendWhatsAppMessage).mockResolvedValue({ error: 'Rate limited', code: 130429 });

      const result = await sendWhatsAppReply(pg as any, channel as any, { id: 'convo-1' }, { to: '+2348000000000', body: 'Hi' });
      expect(result.error).toBe('Rate limited');
      expect(result.code).toBe(130429);
    });
  });
});