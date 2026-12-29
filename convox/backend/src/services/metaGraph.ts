import crypto from 'crypto';
import { config } from '../config';
import { logger } from '../config/logger';

// Meta Graph (Instagram DM via owned Meta app — PRD v6.1 FR-3.2.4, D4).
// The connect flow is a standard Meta OAuth dialog: the user authorizes our
// owned app, we exchange the code for a long-lived token, then resolve the
// linked Facebook Page + Instagram business account so a native ConvoCX
// channel row can be stored.
//
// Scope note: app verification status is tracked in config (META_APP_VERIFICATION_STATUS)
// because the Meta app itself must pass App Review / Business Verification
// before production traffic; the OAuth dance works in Development mode for
// test users. See CON-836 runbook + CON-839.

const GRAPH_BASE = 'https://graph.facebook.com';
const GRAPH_PATH_RE = /^\/[A-Za-z0-9_/-]+$/;
const META_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export interface MetaPage {
  id: string;
  name: string;
  accessToken?: string;
  instagramBusinessAccount?: { id: string; username?: string } | null;
}

export interface InstagramBusinessAccount {
  id: string;
  username?: string;
}

export interface MetaTokenResponse {
  access_token: string;
  token_type?: string;
  expires_in?: number;
}

export type TokenLike = string | MetaTokenResponse;

function resolveToken(token: TokenLike): string {
  return typeof token === 'string' ? token : token.access_token;
}

export function isMetaConfigured(): boolean {
  return Boolean(config.meta.appId && config.meta.appSecret && config.meta.redirectUri);
}

export const metaGraphConfigured = isMetaConfigured;

export function metaGraphUrl(version: string, path: string, query: Record<string, string | undefined>): string {
  if (!GRAPH_PATH_RE.test(path)) throw new Error('Invalid Meta Graph API path');
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v != null && v !== '') qs.set(k, v);
  }
  return `${GRAPH_BASE}/${version}${path}?${qs.toString()}`;
}

export function buildInstagramAuthorizeUrl(state: string, redirectUri: string = config.meta.redirectUri): string {
  // pages_messaging is required on the linked Page for IG DMs to arrive via
  // the Messenger Platform (instagram_manage_messages alone is not enough —
  // without it, DMs like the ones just tested never reach any webhook or
  // inbox sync). Re-auth is needed for existing grants to pick it up.
  // Scope set = Mixpost MetaProvider getSupportedScopeList (default branch)
  // PLUS pages_messaging for IG DMs (Messenger Platform delivery) — Mixpost
  // lacks it, which is exactly why Mixpost-ingested DMs need our receiver.
  const scope = [
    'business_management',
    'pages_show_list',
    'read_insights',
    'pages_manage_posts',
    'pages_read_engagement',
    'pages_manage_engagement',
    'instagram_basic',
    'instagram_content_publish',
    'instagram_manage_insights',
    'instagram_manage_comments',
    'instagram_manage_messages',
    'pages_messaging',
  ].join(',');
  const qs = new URLSearchParams({
    client_id: config.meta.appId,
    redirect_uri: redirectUri,
    scope,
    state,
    response_type: 'code',
  });
  return `https://www.facebook.com/${config.meta.apiVersion}/dialog/oauth?${qs.toString()}`;
}

export function buildMessengerAuthorizeUrl(state: string, redirectUri: string = config.meta.redirectUri): string {
  // Same Mixpost alignment note as Instagram: publishing scopes mirror
  // MetaProvider so reconnects grant what Mixpost expects, pages_messaging
  // added so Messenger DMs flow to webhooks.
  const scope = [
    'business_management',
    'pages_show_list',
    'read_insights',
    'pages_manage_posts',
    'pages_read_engagement',
    'pages_manage_engagement',
    'pages_messaging',
  ].join(',');
  const qs = new URLSearchParams({
    client_id: config.meta.appId,
    redirect_uri: redirectUri,
    scope,
    state,
    response_type: 'code',
  });
  return `https://www.facebook.com/${config.meta.apiVersion}/dialog/oauth?${qs.toString()}`;
}

/**
 * Granted-scope capture (scope self-service): debug the user token and record
 * which permissions Meta actually granted, so Channels can show them instead
 * of anyone guessing from the authorize URL. Best-effort — returns [] when
 * the debug call fails; the connect must never fail because of this.
 */
export async function getGrantedScopes(userToken: string): Promise<string[]> {
  try {
    if (!config.meta.appId || !config.meta.appSecret) return [];
    const url = metaGraphUrl(config.meta.apiVersion, '/debug_token', {
      input_token: userToken,
      access_token: `${config.meta.appId}|${config.meta.appSecret}`,
    });
    const res = await fetch(url);
    if (!res.ok) return [];
    const json = (await res.json().catch(() => null)) as { data?: { scopes?: unknown } } | null;
    const scopes = json?.data?.scopes;
    return Array.isArray(scopes) ? scopes.filter((s): s is string => typeof s === 'string') : [];
  } catch {
    return [];
  }
}

export async function exchangeCodeForToken(code: string, redirectUri: string = config.meta.redirectUri): Promise<MetaTokenResponse> {
  const url = metaGraphUrl(config.meta.apiVersion, '/oauth/access_token', {
    client_id: config.meta.appId,
    client_secret: config.meta.appSecret,
    redirect_uri: redirectUri,
    code,
  });

  const res = await fetch(url, { method: 'POST' });
  if (!res.ok) {
    const body = await res.text();
    logger.error({ status: res.status, body }, 'Meta code exchange failed');
    throw new Error(`Meta code exchange failed: ${res.status}`);
  }
  return res.json() as Promise<MetaTokenResponse>;
}

export async function exchangeForLongLivedToken(shortLivedToken: TokenLike): Promise<MetaTokenResponse> {
  const url = metaGraphUrl(config.meta.apiVersion, '/oauth/access_token', {
    client_id: config.meta.appId,
    client_secret: config.meta.appSecret,
    grant_type: 'fb_exchange_token',
    fb_exchange_token: resolveToken(shortLivedToken),
  });

  const res = await fetch(url, { method: 'POST' });
  if (!res.ok) {
    const body = await res.text();
    logger.error({ status: res.status, body }, 'Meta long-lived token exchange failed');
    throw new Error(`Meta long-lived token exchange failed: ${res.status}`);
  }
  return res.json() as Promise<MetaTokenResponse>;
}

export async function listUserPages(token: TokenLike): Promise<MetaPage[]> {
  return getUserPages(resolveToken(token));
}

export async function getUserPages(userToken: string): Promise<MetaPage[]> {
  const url = metaGraphUrl(config.meta.apiVersion, '/me/accounts', {
    access_token: userToken,
    fields: 'id,name,access_token,instagram_business_account{id,username}',
  });

  const res = await fetch(url);
  if (!res.ok) {
    const body = await res.text();
    logger.error({ status: res.status, body }, 'Meta /me/accounts failed');
    throw new Error(`Meta /me/accounts failed: ${res.status}`);
  }
  const json = (await res.json()) as {
    data?: Array<{
      id: string;
      name: string;
      access_token?: string;
      instagram_business_account?: { id: string; username?: string } | null;
    }>;
    error?: { message?: string };
  };
  if (json.error?.message) {
    throw new Error(`Meta /me/accounts error: ${json.error.message}`);
  }
  return (json.data ?? []).map((p) => ({
    id: p.id,
    name: p.name,
    accessToken: p.access_token,
    instagramBusinessAccount: p.instagram_business_account,
  }));
}

export async function getInstagramBusinessAccount(
  page: MetaPage,
  pageAccessToken: string,
): Promise<InstagramBusinessAccount | null> {
  if (page.instagramBusinessAccount?.id) {
    return { id: page.instagramBusinessAccount.id, username: page.instagramBusinessAccount.username };
  }
  // Fall back to a direct field lookup on the page node for newer Graph versions.
  const url = metaGraphUrl(config.meta.apiVersion, `/${page.id}`, {
    access_token: pageAccessToken,
    fields: 'instagram_business_account{id,username}',
  });
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const json = (await res.json()) as {
      instagram_business_account?: { id: string; username?: string } | null;
    };
    return json.instagram_business_account
      ? { id: json.instagram_business_account.id, username: json.instagram_business_account.username }
      : null;
  } catch (err: any) {
    logger.warn({ err, pageId: page.id }, 'IG business account lookup failed');
    return null;
  }
}

export interface PageTokenValidation {
  valid: boolean;
  reachable: boolean;
  pageName?: string;
  pageId?: string;
  error?: string;
}

export function verifyMetaWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined): boolean {
  if (!signatureHeader) return false;
  const metaSecret = (config.meta as { appSecret?: string } | undefined)?.appSecret;
  const igSecret = (config as unknown as { instagram?: { appSecret?: string } }).instagram?.appSecret;
  // Webhooks from the Facebook/Messenger app are signed with the Meta app
  // secret; Instagram API with Instagram Login webhooks are signed with the
  // Instagram app secret. Accept either configured secret (timing-safe).
  const secrets = [metaSecret, igSecret].filter((s): s is string => Boolean(s));
  if (secrets.length === 0) return false;
  const provided = Buffer.from(signatureHeader);
  for (const secret of secrets) {
    const expected = Buffer.from(`sha256=${crypto
      .createHmac('sha256', secret)
      .update(rawBody)
      .digest('hex')}`);
    if (provided.length === expected.length && crypto.timingSafeEqual(provided, expected)) return true;
  }
  return false;
}

interface InstagramSendOpts {
  /** True for Instagram API with Instagram Login (graph.instagram.com + Bearer). */
  standalone?: boolean;
  /** Quote/reply to an earlier message (Send API message.reply_to.mid). */
  replyToMid?: string;
}

function instagramGraphVersion(): string {
  const igVersion = (config as unknown as { instagram?: { apiVersion?: string } }).instagram?.apiVersion;
  return igVersion || config.meta.apiVersion;
}

export async function sendInstagramMessage(
  pageId: string,
  pageAccessToken: string,
  recipientId: string,
  message: string,
  opts?: InstagramSendOpts,
): Promise<{ messageId?: string; error?: string }> {
  const url = opts?.standalone
    ? `https://graph.instagram.com/${instagramGraphVersion()}/${encodeURIComponent(pageId || 'me')}/messages`
    : metaGraphUrl(config.meta.apiVersion, `/${pageId}/messages`, {
        access_token: pageAccessToken,
      });
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts?.standalone) headers.Authorization = `Bearer ${pageAccessToken}`;
  const body = {
    recipient: { id: recipientId },
    message: { text: message, ...(opts?.replyToMid ? { reply_to: { mid: opts.replyToMid } } : {}) },
  };

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => ({}))) as { message_id?: string; error?: { message?: string } };
  if (!res.ok || json.error?.message) {
    return { error: json.error?.message || `Meta message send failed: ${res.status}` };
  }
  return { messageId: json.message_id };
}

export function getAppVerificationStatus(): { status: string; configured: boolean; note: string } {
  return {
    status: config.meta.appVerificationStatus,
    configured: isMetaConfigured(),
    note:
      config.meta.appVerificationStatus === 'verified'
        ? 'Meta app is verified — production traffic permitted.'
        : 'Meta app verification pending (App Review / Business Verification). Development-mode and test-user traffic works; production requires the verification to complete. See CON-836 runbook + CON-839.',
  };
}

// ─── Messenger (FR-3.2.2) ───────────────────────────────────────────────────
// Shared by CON-844 (Messenger) and CON-843 (Instagram). The generic Meta
// OAuth flow lives in routes/metaOAuth.ts and serves both `platform: 'facebook'`
// and `platform: 'instagram'`; the helpers below are the Messenger-specific
// pieces: page-token validation and Send API replies.

export class GraphApiCallError extends Error {
  readonly code?: number;
  readonly errorSubcode?: number;
  readonly type?: string;

  constructor(err: { message: string; type?: string; code?: number; error_subcode?: number }) {
    super(err.message);
    this.name = 'GraphApiCallError';
    this.code = err.code;
    this.errorSubcode = err.error_subcode;
    this.type = err.type;
  }
}

/**
 * Validate a page access token + page id against the Graph API. Confirms the
 * token is live and belongs to the given page. Returns page identity when valid.
 *
 * `reachable` distinguishes a definitive invalid-token rejection (Meta answered)
 * from a network failure. Callers should hard-fail only on a reachable rejection;
 * when the Graph API is unreachable the connect can proceed and the channel
 * status stays managed locally.
 */
export async function validatePageAccessToken(
  pageAccessToken: string,
  pageId: string,
): Promise<{ valid: boolean; reachable: boolean; pageId?: string; pageName?: string; error?: string }> {
  if (!META_ID_RE.test(pageId)) {
    return { valid: false, reachable: true, error: 'Invalid Meta Page ID' };
  }
  try {
    const url = metaGraphUrl(config.meta.apiVersion, `/${encodeURIComponent(pageId)}`, {
      access_token: pageAccessToken,
      fields: 'id,name',
    });
    const res = await fetch(url);
    const json = (await res.json()) as {
      id?: string;
      name?: string;
      data?: { id?: string; name?: string };
      error?: { message?: string };
    };
    const id = json.id ?? json.data?.id;
    const name = json.name ?? json.data?.name;
    if (!res.ok || json.error?.message) {
      return { valid: false, reachable: true, error: json.error?.message || `Graph API HTTP ${res.status}` };
    }
    return { valid: true, reachable: true, pageId: id, pageName: name };
  } catch (err: any) {
    logger.warn({ err }, 'Meta page token validation network failure');
    return { valid: false, reachable: false, error: 'Meta Graph API unreachable — token not verified' };
  }
}

/**
 * Send a Messenger reply via the Graph Send API (PSID recipient).
 */
export async function sendMessengerMessage(
  pageAccessToken: string,
  psid: string,
  text: string,
  opts?: { replyToMid?: string },
): Promise<{ messageId?: string; error?: string }> {
  const url = metaGraphUrl(config.meta.apiVersion, '/me/messages', { access_token: pageAccessToken });
  const body = {
    recipient: { id: psid },
    message: { text, ...(opts?.replyToMid ? { reply_to: { mid: opts.replyToMid } } : {}) },
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => ({}))) as { message_id?: string; error?: { message?: string } };
  if (!res.ok || json.error?.message) {
    return { error: json.error?.message || `Meta message send failed: ${res.status}` };
  }
  return { messageId: json.message_id };
}

/**
 * Upload an attachment and send it (Meta attachments both ways, Chatwoot
 * parity): POST /{pageId}/message_attachments (multipart) → attachment_id,
 * then a send with the attachment payload. Text is delivered as a follow-up
 * text message (Send API can't combine both).
 */
export async function sendMetaAttachment(
  pageId: string,
  pageAccessToken: string,
  recipientId: string,
  file: { buffer: Buffer; contentType: string; filename: string },
  opts?: InstagramSendOpts,
): Promise<{ messageId?: string; error?: string }> {
  const uploadUrl = opts?.standalone
    ? `https://graph.instagram.com/${instagramGraphVersion()}/${encodeURIComponent(pageId || 'me')}/message_attachments`
    : metaGraphUrl(config.meta.apiVersion, `/${pageId}/message_attachments`, {
        access_token: pageAccessToken,
      });
  const uploadHeaders: Record<string, string> = {};
  if (opts?.standalone) uploadHeaders.Authorization = `Bearer ${pageAccessToken}`;
  const form = new FormData();
  form.append(
    'message',
    JSON.stringify({ attachment: { type: file.contentType.startsWith('image/') ? 'image' : file.contentType.startsWith('audio/') ? 'audio' : file.contentType.startsWith('video/') ? 'video' : 'file', is_reusable: true } }),
  );
  form.append('filedata', new Blob([new Uint8Array(file.buffer)], { type: file.contentType }), file.filename);
  const uploadRes = await fetch(uploadUrl, { method: 'POST', headers: uploadHeaders, body: form, signal: AbortSignal.timeout(60_000) });
  const uploadJson = (await uploadRes.json().catch(() => ({}))) as { attachment_id?: string; error?: { message?: string } };
  if (!uploadRes.ok || uploadJson.error?.message || !uploadJson.attachment_id) {
    return { error: uploadJson.error?.message || `Meta attachment upload failed: ${uploadRes.status}` };
  }

  const sendUrl = opts?.standalone
    ? `https://graph.instagram.com/${instagramGraphVersion()}/${encodeURIComponent(pageId || 'me')}/messages`
    : metaGraphUrl(config.meta.apiVersion, `/${pageId}/messages`, { access_token: pageAccessToken });
  const sendHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts?.standalone) sendHeaders.Authorization = `Bearer ${pageAccessToken}`;
  const sendBody = {
    recipient: { id: recipientId },
    message: {
      attachment: {
        type: file.contentType.startsWith('image/') ? 'image' : file.contentType.startsWith('audio/') ? 'audio' : file.contentType.startsWith('video/') ? 'video' : 'file',
        payload: { attachment_id: uploadJson.attachment_id },
      },
    },
  };
  const sendRes = await fetch(sendUrl, {
    method: 'POST',
    headers: sendHeaders,
    body: JSON.stringify(sendBody),
    signal: AbortSignal.timeout(30_000),
  });
  const sendJson = (await sendRes.json().catch(() => ({}))) as { message_id?: string; error?: { message?: string } };
  if (!sendRes.ok || sendJson.error?.message) {
    return { error: sendJson.error?.message || `Meta attachment send failed: ${sendRes.status}` };
  }
  return { messageId: sendJson.message_id };
}

/** Send an emoji reaction (Messenger reaction API, Chatwoot agent-reaction parity). */
export async function sendMetaReaction(
  pageId: string,
  pageAccessToken: string,
  recipientId: string,
  mid: string,
  emoji: string,
  opts?: InstagramSendOpts,
): Promise<{ ok: boolean; error?: string }> {
  const url = opts?.standalone
    ? `https://graph.instagram.com/${instagramGraphVersion()}/${encodeURIComponent(pageId || 'me')}/messages`
    : metaGraphUrl(config.meta.apiVersion, `/${pageId}/messages`, { access_token: pageAccessToken });
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts?.standalone) headers.Authorization = `Bearer ${pageAccessToken}`;
  // Instagram Login reaction payload: sender_action react/unreact with
  // payload.message_id (+ reaction); Facebook Page Messenger uses the
  // reaction object shape.
  const body = opts?.standalone
    ? (emoji
        ? { recipient: { id: recipientId }, sender_action: 'react', payload: { message_id: mid, reaction: emoji } }
        : { recipient: { id: recipientId }, sender_action: 'unreact', payload: { message_id: mid } })
    : {
        recipient: { id: recipientId },
        sender_action: 'reaction',
        reaction: { mid, action: 'react', emoji },
      };
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
  if (!res.ok || json.error?.message) {
    return { ok: false, error: json.error?.message || `Meta reaction failed: ${res.status}` };
  }
  return { ok: true };
}