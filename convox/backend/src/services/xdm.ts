import { config } from '../config';
import { logger } from '../config/logger';

/**
 * X (Twitter) DMs — lookup + manage via v2 (OAuth 2.0 PKCE user context).
 * Scopes: dm.read + tweet.read + users.read (lookup); + dm.write (send).
 * Pay-per-use billing ($0.010/DM read); app must be approved. Until the app
 * credentials + budget exist, channels stay manual-key and inbound stays
 * mentions-only (the M2 bridge path). Best-effort everywhere: never throws.
 */

const API = 'https://api.x.com/2';

export function isXConfigured(): boolean {
  return Boolean(config.x.clientId && config.x.clientSecret);
}

function appToken(): string {
  return Buffer.from(`${config.x.clientId}:${config.x.clientSecret}`).toString('base64');
}

export function buildXAuthorizeUrl(state: string, redirectUri: string = config.x.redirectUri): string {
  const qs = new URLSearchParams({
    response_type: 'code',
    client_id: config.x.clientId,
    redirect_uri: redirectUri,
    scope: ['dm.read', 'dm.write', 'tweet.read', 'users.read', 'offline.access'].join(' '),
    state,
    code_challenge: 'convox-x-dm',
    code_challenge_method: 'plain',
  });
  return `https://x.com/i/oauth2/authorize?${qs.toString()}`;
}

export interface XTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
}

export async function exchangeXCode(code: string, redirectUri: string = config.x.redirectUri): Promise<XTokenResponse> {
  const res = await fetch('https://api.x.com/2/oauth2/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${appToken()}`,
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      code_verifier: 'convox-x-dm',
    }).toString(),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    logger.error({ status: res.status, body: body.slice(0, 300) }, 'X code exchange failed');
    throw new Error(`X code exchange failed: ${res.status}`);
  }
  return res.json() as Promise<XTokenResponse>;
}

export async function refreshXToken(refreshToken: string): Promise<XTokenResponse> {
  const res = await fetch('https://api.x.com/2/oauth2/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${appToken()}`,
    },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }).toString(),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    logger.error({ status: res.status, body: body.slice(0, 300) }, 'X token refresh failed');
    throw new Error(`X token refresh failed: ${res.status}`);
  }
  return res.json() as Promise<XTokenResponse>;
}

export interface XDMEvent {
  eventId: string;
  conversationId: string;
  senderId: string;
  text: string;
  createdAt: string;
}

interface XLookupResponse {
  data?: Array<{
    event_id?: string;
    id?: string;
    dm_conversation_id?: string;
    conversation_id?: string;
    sender_id?: string;
    text?: string;
    created_at?: string;
  }>;
  meta?: { next_token?: string };
}

/** Poll recent DM events for the authenticated user (cursor via pagination token). */
export async function lookupXDMs(
  accessToken: string,
  opts: { paginationToken?: string; maxResults?: number } = {},
): Promise<{ events: XDMEvent[]; nextToken?: string }> {
  const qs = new URLSearchParams({
    'dm_event.fields': 'id,dm_conversation_id,sender_id,text,created_at',
    max_results: String(Math.min(Math.max(opts.maxResults ?? 50, 5), 100)),
  });
  if (opts.paginationToken) qs.set('pagination_token', opts.paginationToken);
  const res = await fetch(`${API}/dm_conversations/with_zero/events?${qs.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 401 || res.status === 403) {
    throw new Error('X DM lookup unauthorized — re-authenticate the channel');
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    logger.warn({ status: res.status, body: body.slice(0, 300) }, 'X DM lookup failed');
    return { events: [] };
  }
  const json = (await res.json().catch(() => null)) as XLookupResponse | null;
  const events: XDMEvent[] = (json?.data ?? [])
    .filter((e) => e.event_id || e.id)
    .map((e) => ({
      eventId: String(e.event_id ?? e.id),
      conversationId: String(e.dm_conversation_id ?? e.conversation_id ?? ''),
      senderId: String(e.sender_id ?? ''),
      text: String(e.text ?? ''),
      createdAt: String(e.created_at ?? new Date().toISOString()),
    }));
  return { events, nextToken: json?.meta?.next_token };
}

export async function sendXDM(
  accessToken: string,
  conversationId: string,
  text: string,
): Promise<{ eventId?: string; error?: string }> {
  const res = await fetch(`${API}/dm_conversations/${encodeURIComponent(conversationId)}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  const json = (await res.json().catch(() => ({}))) as { data?: { dm_event_id?: string; id?: string }; detail?: string; title?: string };
  if (!res.ok) return { error: json.title || json.detail || `X DM send failed: ${res.status}` };
  return { eventId: json.data?.dm_event_id ?? json.data?.id };
}
