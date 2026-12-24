/**
 * Instagram API with Instagram Login ("standalone" Instagram).
 *
 * Meta has two separate Instagram API setups:
 *  - Instagram API with Facebook Login: the Instagram professional account
 *    must be linked to a Facebook Page; messaging uses graph.facebook.com
 *    with the Page token (routes/metaOAuth.ts, existing flow).
 *  - Instagram API with Instagram Login: a professional account with no
 *    Facebook Page logs in with Instagram credentials on
 *    https://www.instagram.com/oauth/authorize, and all calls use
 *    graph.instagram.com with an Instagram User access token.
 *
 * This module holds the standalone OAuth/token/profile/webhook-subscription
 * helpers. Credentials come from Services → Instagram (standalone) stored as
 * platform_settings `oauth.instagram_standalone` (hydrated onto
 * config.instagram) with INSTAGRAM_APP_ID / INSTAGRAM_APP_SECRET env
 * fallback — separate from the Meta/Facebook app credentials.
 */
import { config } from '../config';
import { logger } from '../config/logger';

const IG_OAUTH_AUTHORIZE = 'https://www.instagram.com/oauth/authorize';
const IG_OAUTH_TOKEN = 'https://api.instagram.com/oauth/access_token';
const IG_GRAPH_BASE = 'https://graph.instagram.com';

interface InstagramLoginConfig {
  appId?: string;
  appSecret?: string;
  apiVersion?: string;
  redirectUri?: string;
}

function igConfig(): InstagramLoginConfig {
  return ((config as unknown as { instagram?: InstagramLoginConfig }).instagram ?? {});
}

export function instagramLoginApiVersion(): string {
  const metaVersion = (config as unknown as { meta?: { apiVersion?: string } }).meta?.apiVersion;
  return igConfig().apiVersion || metaVersion || 'v27.0';
}

export function isInstagramLoginConfigured(): boolean {
  const cfg = igConfig();
  return Boolean(cfg.appId && cfg.appSecret);
}

export function instagramLoginScopes(): string[] {
  return [
    'instagram_business_basic',
    'instagram_business_manage_messages',
    'instagram_business_manage_comments',
  ];
}

/** Embed URL for Business Login for Instagram (Instagram credentials only). */
export function buildInstagramLoginAuthorizeUrl(
  state: string,
  redirectUri: string = igConfig().redirectUri || '',
): string {
  const cfg = igConfig();
  const params = new URLSearchParams({
    client_id: String(cfg.appId ?? ''),
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: instagramLoginScopes().join(','),
    state,
    enable_fb_login: 'false',
  });
  return `${IG_OAUTH_AUTHORIZE}?${params.toString()}`;
}

export interface InstagramLoginShortToken {
  accessToken: string;
  userId: string;
  permissions: string[];
}

/** POST https://api.instagram.com/oauth/access_token (form-encoded). */
export async function exchangeInstagramLoginCode(
  code: string,
  redirectUri: string,
): Promise<InstagramLoginShortToken> {
  const cfg = igConfig();
  const body = new URLSearchParams({
    client_id: String(cfg.appId ?? ''),
    client_secret: String(cfg.appSecret ?? ''),
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
    code,
  });
  const res = await fetch(IG_OAUTH_TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    user_id?: string | number;
    permissions?: string;
    data?: Array<{ access_token?: string; user_id?: string | number; permissions?: string }>;
    error_message?: string;
    error_type?: string;
  };
  const row = json.data?.[0] ?? json;
  if (!res.ok || !row?.access_token) {
    throw new Error(json.error_message || `Instagram login token exchange failed: ${res.status}`);
  }
  const permissions = String(row.permissions ?? '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  return {
    accessToken: row.access_token,
    userId: String(row.user_id ?? ''),
    permissions,
  };
}

/** GET https://graph.instagram.com/access_token?grant_type=ig_exchange_token */
export async function exchangeInstagramLoginLongLivedToken(
  shortLivedToken: string,
): Promise<{ accessToken: string; expiresIn: number }> {
  const cfg = igConfig();
  const url = new URL(`${IG_GRAPH_BASE}/access_token`);
  url.searchParams.set('grant_type', 'ig_exchange_token');
  url.searchParams.set('client_secret', String(cfg.appSecret ?? ''));
  url.searchParams.set('access_token', shortLivedToken);
  const res = await fetch(url.toString(), { signal: AbortSignal.timeout(20_000) });
  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: { message?: string };
    error_message?: string;
  };
  if (!res.ok || !json.access_token) {
    throw new Error(json.error?.message || json.error_message || `Instagram long-lived token exchange failed: ${res.status}`);
  }
  return { accessToken: json.access_token, expiresIn: Number(json.expires_in ?? 0) };
}

export interface InstagramLoginProfile {
  id: string;
  username: string;
  name?: string;
  profilePictureUrl?: string;
}

/** GET graph.instagram.com/{version}/me?fields=id,username,name,profile_picture_url */
export async function getInstagramLoginProfile(accessToken: string, fallbackId = ''): Promise<InstagramLoginProfile> {
  const url = new URL(`${IG_GRAPH_BASE}/${instagramLoginApiVersion()}/me`);
  url.searchParams.set('fields', 'id,username,name,profile_picture_url');
  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => ({}))) as {
    id?: string;
    username?: string;
    name?: string;
    profile_picture_url?: string;
    error?: { message?: string };
  };
  if (!res.ok || !json.id) {
    throw new Error(json.error?.message || `Instagram profile lookup failed: ${res.status}`);
  }
  return {
    id: String(json.id || fallbackId),
    username: json.username || fallbackId || String(json.id),
    name: json.name,
    profilePictureUrl: json.profile_picture_url,
  };
}

/** Refresh a long-lived Instagram User token (valid another 60 days). */
export async function refreshInstagramLoginToken(
  longLivedToken: string,
): Promise<{ accessToken: string; expiresIn: number }> {
  const url = new URL(`${IG_GRAPH_BASE}/refresh_access_token`);
  url.searchParams.set('grant_type', 'ig_refresh_token');
  url.searchParams.set('access_token', longLivedToken);
  const res = await fetch(url.toString(), { signal: AbortSignal.timeout(20_000) });
  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: { message?: string };
  };
  if (!res.ok || !json.access_token) {
    throw new Error(json.error?.message || `Instagram token refresh failed: ${res.status}`);
  }
  return { accessToken: json.access_token, expiresIn: Number(json.expires_in ?? 0) };
}

/**
 * Enable Instagram webhook notifications for this professional account:
 * POST graph.instagram.com/{version}/{ig-id}/subscribed_apps
 * with the Instagram User access token (same fields the Messenger sink and
 * parser already consume). Best-effort; the caller only logs failures.
 */
export async function subscribeInstagramAccountToApp(igUserId: string, accessToken: string): Promise<boolean> {
  try {
    const url = new URL(`${IG_GRAPH_BASE}/${instagramLoginApiVersion()}/${igUserId || 'me'}/subscribed_apps`);
    url.searchParams.set(
      'subscribed_fields',
      ['messages', 'messaging_postbacks', 'message_reactions', 'messaging_seen'].join(','),
    );
    url.searchParams.set('access_token', accessToken);
    const res = await fetch(url.toString(), {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: { message?: string } };
    if (!res.ok || json.error?.message || json.success === false) {
      logger.warn({ igUserId, status: res.status, err: json.error?.message }, 'Instagram Login account subscription failed');
      return false;
    }
    logger.info({ igUserId }, 'Instagram Login account subscribed to webhook fields');
    return true;
  } catch (err) {
    logger.warn({ err, igUserId }, 'Instagram Login account subscription request failed');
    return false;
  }
}
