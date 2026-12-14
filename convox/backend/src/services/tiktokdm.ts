/**
 * TikTok Business Messaging API (open beta, v1.3).
 * Gated reality: VBA/Advanced Access + privacy review, Business Messaging
 * permission, not available in EEA/UK/CH. Webhooks via business/webhook.
 * Until approved, channels stay manual and inbound stays out of scope.
 * Docs: business-api.tiktok.com (Business Messaging API v1.3).
 */
import { config } from '../config';
import { logger } from '../config/logger';

const TIKTOK_API = 'https://business-api.tiktok.com/open_api/v1.3';

export function isTikTokConfigured(): boolean {
  return Boolean(config.tiktok.clientKey && config.tiktok.clientSecret);
}

export function buildTikTokAuthorizeUrl(state: string): string {
  const qs = new URLSearchParams({
    client_key: config.tiktok.clientKey,
    response_type: 'code',
    scope: 'user.info.basic,video.list,business.message',
    redirect_uri: config.tiktok.redirectUri,
    state,
  });
  return `https://www.tiktok.com/v2/auth/authorize/?${qs.toString()}`;
}

export interface TikTokTokenResponse {
  access_token: string;
  open_id?: string;
  expires_in?: number;
  refresh_token?: string;
}

export async function exchangeTikTokCode(code: string): Promise<TikTokTokenResponse> {
  const res = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_key: config.tiktok.clientKey,
      client_secret: config.tiktok.clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: config.tiktok.redirectUri,
    }).toString(),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    logger.error({ status: res.status, body: body.slice(0, 300) }, 'TikTok code exchange failed');
    throw new Error(`TikTok code exchange failed: ${res.status}`);
  }
  const json = (await res.json().catch(() => ({}))) as { data?: TikTokTokenResponse; message?: string };
  if (!json.data?.access_token) throw new Error(json.message || 'TikTok code exchange returned no token');
  return json.data;
}

export interface TikTokConversation {
  conversationId: string;
  participantName?: string;
  lastMessageAt?: string;
}

export interface TikTokMessage {
  messageId: string;
  conversationId: string;
  senderName?: string;
  text: string;
  createdAt: string;
}

/** List conversations for the authed business account. Best-effort: [] on any failure. */
export async function listTikTokConversations(accessToken: string): Promise<TikTokConversation[]> {
  try {
    const res = await fetch(`${TIKTOK_API}/business/message/conversation/list/`, {
      method: 'POST',
      headers: { 'Access-Token': accessToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ count: 50 }),
    });
    if (!res.ok) return [];
    const json = (await res.json().catch(() => null)) as {
      data?: { conversations?: Array<{ conversation_id?: string; id?: string; participant?: { nickname?: string }; update_time?: number }> };
    } | null;
    return (json?.data?.conversations ?? []).map((c) => ({
      conversationId: String(c.conversation_id ?? c.id ?? ''),
      participantName: c.participant?.nickname,
      lastMessageAt: c.update_time ? new Date(c.update_time * 1000).toISOString() : undefined,
    })).filter((c) => c.conversationId);
  } catch {
    return [];
  }
}

export async function listTikTokMessages(accessToken: string, conversationId: string): Promise<TikTokMessage[]> {
  try {
    const res = await fetch(`${TIKTOK_API}/business/message/content/list/`, {
      method: 'POST',
      headers: { 'Access-Token': accessToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversation_id: conversationId, count: 20 }),
    });
    if (!res.ok) return [];
    const json = (await res.json().catch(() => null)) as {
      data?: { messages?: Array<{ message_id?: string; id?: string; sender?: { nickname?: string }; content?: { text?: string }; create_time?: number }> };
    } | null;
    return (json?.data?.messages ?? []).map((m) => ({
      messageId: String(m.message_id ?? m.id ?? ''),
      conversationId,
      senderName: m.sender?.nickname,
      text: String(m.content?.text ?? ''),
      createdAt: m.create_time ? new Date(m.create_time * 1000).toISOString() : new Date().toISOString(),
    })).filter((m) => m.messageId && m.text);
  } catch {
    return [];
  }
}

export async function sendTikTokMessage(accessToken: string, conversationId: string, text: string): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch(`${TIKTOK_API}/business/message/send/`, {
    method: 'POST',
    headers: { 'Access-Token': accessToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ recipient_type: 'CONVERSATION', recipient: conversationId, message_type: 'TEXT', content: JSON.stringify({ text }) }),
  });
  const json = (await res.json().catch(() => ({}))) as { code?: number; message?: string };
  if (!res.ok || (typeof json.code === 'number' && json.code !== 0)) {
    return { ok: false, error: json.message || `TikTok send failed: ${res.status}` };
  }
  return { ok: true };
}
