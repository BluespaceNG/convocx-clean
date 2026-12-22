import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../config/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

import {
  normalizeTelegramReaction,
  sendTelegramMessage,
  sendTelegramReaction,
  setTelegramWebhook,
  telegramMessageIdFrom,
} from './telegramApi';

describe('telegramApi helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn();
  });

  it('sends a Telegram reply with reply_parameters and returns the message_id', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, result: { message_id: 77 } }),
    });
    const res = await sendTelegramMessage('123:tok', '439310446', 'Quoted reply', { replyToMessageId: 5 });
    expect(res).toEqual({ messageId: 77 });
    const [url, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(String(url)).toContain('/bot123:tok/sendMessage');
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({
      chat_id: '439310446',
      text: 'Quoted reply',
      reply_parameters: { message_id: 5, allow_sending_without_reply: true },
    });
  });

  it('maps picker emoji to Telegram-supported reactions and clears with an empty array', async () => {
    expect(normalizeTelegramReaction('😂')).toBe('🤣');
    expect(normalizeTelegramReaction('😮')).toBe('😱');
    expect(normalizeTelegramReaction('👍')).toBe('👍');

    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, result: true }),
    });
    await sendTelegramReaction('123:tok', '439310446', 6, '😂');
    const first = JSON.parse(String((global.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body));
    expect(first).toMatchObject({
      chat_id: '439310446',
      message_id: 6,
      reaction: [{ type: 'emoji', emoji: '🤣' }],
    });

    await sendTelegramReaction('123:tok', '439310446', 6, '');
    const second = JSON.parse(String((global.fetch as ReturnType<typeof vi.fn>).mock.calls[1][1].body));
    expect(second.reaction).toEqual([]);
  });

  it('registers a webhook with secret_token and message update types', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, result: true }),
    });
    const res = await setTelegramWebhook('123:tok', 'https://staging.convocx.com/api/webhooks/telegram/ch/secret', 'secret-123');
    expect(res).toEqual({ ok: true });
    const [url, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(String(url)).toContain('/bot123:tok/setWebhook');
    expect(JSON.parse(String(init.body))).toEqual({
      url: 'https://staging.convocx.com/api/webhooks/telegram/ch/secret',
      secret_token: 'secret-123',
      allowed_updates: ['message', 'message_reaction'],
    });
  });

  it('resolves Telegram message ids from external_id or metadata', () => {
    expect(telegramMessageIdFrom({ external_id: 'tg:439310446:15' })).toBe(15);
    expect(telegramMessageIdFrom({ external_id: null, metadata: { telegram: { messageId: 16 } } })).toBe(16);
    expect(telegramMessageIdFrom({ external_id: 'tg:1:2' })).toBe(2);
    expect(telegramMessageIdFrom({ external_id: 'other' })).toBeNull();
  });
});
