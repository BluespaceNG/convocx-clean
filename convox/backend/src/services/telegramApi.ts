/**
 * Minimal Telegram Bot API helpers shared by the poller and the inbox routes.
 *
 * Uses POST JSON (Bot API accepts JSON bodies for all methods). Callers must
 * never log the bot token; errors only include the method + API description.
 */
import { logger } from '../config/logger';

const TELEGRAM_API_BASE = 'https://api.telegram.org';

export interface TelegramApiResult<T> {
  ok: boolean;
  result?: T;
  error?: string;
  status?: number;
}

export async function telegramBotRequest<T>(
  botToken: string,
  method: string,
  payload?: Record<string, unknown>,
): Promise<TelegramApiResult<T>> {
  try {
    const res = await fetch(`${TELEGRAM_API_BASE}/bot${botToken}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload ?? {}),
      signal: AbortSignal.timeout(30_000),
    });
    const json = (await res.json().catch(() => null)) as {
      ok?: boolean;
      result?: T;
      description?: string;
    } | null;
    if (!res.ok || json?.ok === false) {
      return {
        ok: false,
        status: res.status,
        error: json?.description || `Telegram ${method} failed (HTTP ${res.status})`,
      };
    }
    return { ok: true, status: res.status, result: json?.result };
  } catch (err) {
    logger.warn({ err, method }, 'Telegram Bot API request failed');
    return { ok: false, error: 'Telegram API unreachable' };
  }
}

export async function sendTelegramMessage(
  botToken: string,
  chatId: string,
  text: string,
  opts: { replyToMessageId?: number | null } = {},
): Promise<{ messageId?: number; error?: string }> {
  const payload: Record<string, unknown> = { chat_id: chatId, text };
  if (opts.replyToMessageId) {
    payload.reply_parameters = {
      message_id: opts.replyToMessageId,
      allow_sending_without_reply: true,
    };
  }
  const res = await telegramBotRequest<{ message_id?: number }>(botToken, 'sendMessage', payload);
  if (!res.ok) return { error: res.error };
  return { messageId: res.result?.message_id };
}

// Telegram's setMessageReaction accepts a fixed subset of emoji reactions.
// Map the composer picker's extras to the nearest supported Telegram emoji.
const TELEGRAM_REACTION_MAP: Record<string, string> = {
  '😂': '🤣',
  '😮': '😱',
};
const TELEGRAM_ALLOWED_REACTIONS = new Set([
  '👍', '👎', '❤️', '🔥', '🥰', '👏', '😁', '🤔', '🤯', '😱', '🤬', '😢',
  '🎉', '🤩', '🤮', '💩', '🙏', '👌', '🕊', '🤡', '🥱', '🥴', '😍', '🐳',
  '🌭', '💯', '🤣', '⚡', '🍌', '🏆', '💔', '🤨', '🧐', '😎', '🤓', '😭',
  '😡', '🤝', '🙈', '👀', '💅', '🤷', '💪', '🫡', '🤗', '🫠', '🤪', '🗿',
  '🆒', '💘', '🙉', '🦄', '😘', '💊', '🙊', '😎', '👾', '🤷‍♂️', '🤷‍♀️',
]);

export function normalizeTelegramReaction(emoji: string): string | null {
  const mapped = TELEGRAM_REACTION_MAP[emoji] ?? emoji;
  return TELEGRAM_ALLOWED_REACTIONS.has(mapped) ? mapped : null;
}

/** Send or clear an emoji reaction on a Telegram message. */
export async function sendTelegramReaction(
  botToken: string,
  chatId: string,
  messageId: number,
  emoji: string,
): Promise<{ ok: boolean; error?: string }> {
  if (emoji) {
    const normalized = normalizeTelegramReaction(emoji);
    if (!normalized) return { ok: false, error: 'This emoji is not supported as a Telegram reaction' };
    const res = await telegramBotRequest<boolean>(botToken, 'setMessageReaction', {
      chat_id: chatId,
      message_id: messageId,
      reaction: [{ type: 'emoji', emoji: normalized }],
    });
    return res.ok ? { ok: true } : { ok: false, error: res.error };
  }
  const res = await telegramBotRequest<boolean>(botToken, 'setMessageReaction', {
    chat_id: chatId,
    message_id: messageId,
    reaction: [],
  });
  return res.ok ? { ok: true } : { ok: false, error: res.error };
}

/** Register a Telegram bot webhook (push delivery; replaces getUpdates). */
export async function setTelegramWebhook(
  botToken: string,
  url: string,
  secretToken: string,
): Promise<{ ok: boolean; error?: string }> {
  const res = await telegramBotRequest<boolean>(botToken, 'setWebhook', {
    url,
    secret_token: secretToken,
    allowed_updates: ['message', 'message_reaction'],
  });
  return res.ok ? { ok: true } : { ok: false, error: res.error };
}

export async function deleteTelegramWebhook(botToken: string): Promise<{ ok: boolean; error?: string }> {
  const res = await telegramBotRequest<boolean>(botToken, 'deleteWebhook', { drop_pending_updates: false });
  return res.ok ? { ok: true } : { ok: false, error: res.error };
}

/** Resolve the Telegram message_id from a stored inbound/outbound message. */
export function telegramMessageIdFrom(message: {
  external_id?: string | null;
  metadata?: Record<string, unknown> | null;
}): number | null {
  const ext = String(message.external_id ?? '');
  const match = /^tg:([^:]+):(\d+)$/.exec(ext);
  if (match) return Number(match[2]);
  if (/^\d+$/.test(ext)) return Number(ext);
  const telegram = (message.metadata ?? {})?.telegram;
  if (telegram && typeof telegram === 'object') {
    const raw = (telegram as { messageId?: unknown }).messageId;
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}
