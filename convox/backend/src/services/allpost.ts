// AllPost (Mixpost) OAuth2 client for bundle SSO (PRD B-1.1, M2-a).
//
// Mixpost ships a native provider: {issuer}/oauth/authorize + /oauth/token
// (authorization_code, PKCE S256, scope `api`). After code exchange the
// access token is a JWT whose `sub` is the Mixpost user id; identity
// (email/name/workspaces) resolves via a least-privilege read-only MySQL
// login on the Mixpost database (CT112). No Mixpost files are touched.
//
// Pure helpers (PKCE, authorize URL, state sign/verify) are unit-tested in
// allpost.test.ts. Network/DB touchpoints take injectable fns so tests never
// need a live Mixpost.
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import type { Pool as PgPool } from 'pg';
import { config } from '../config';
import { logger } from '../config/logger';
import { ensureDefaultWorkspace } from './workspaceProvision';

export interface AllpostOAuthState {
  nonce: string;
  verifier: string;
}

export interface AllpostWorkspaceRef {
  uuid: string;
  name: string;
  role: string;
}

/** Mixpost user identity resolved for SSO (email/name + workspace list). */
export interface AllpostIdentity {
  providerUserId: string;
  email: string;
  displayName: string;
  workspaces: AllpostWorkspaceRef[];
}

/** Per-host callback resolution (multi-host SSO).
 * localStorage is per-origin: a login that lands on host A links host A
 * only. So each public hostname gets its own registered callback and the
 * flow starts and finishes on the same host (Host header, allowlisted).
 * Returns null for unknown hosts — callers must 400, never redirect. */
export function resolveAllpostRedirectUri(host: string | undefined): string | null {
  const clean = (host ?? '').split(',')[0].trim().toLowerCase().split(':')[0];
  if (!clean || !config.allpost.allowedHosts.includes(clean)) return null;
  return `https://${clean}/api/auth/sso/allpost/callback`;
}

const STATE_TTL_SECONDS = 600;

export function allpostEnabled(): boolean {
  const c = config.allpost;
  return c.enabled && !!c.clientId && !!c.clientSecret && !!c.jwtPublicKey;
}

/** PKCE S256 pair (RFC 7636). Verifier lives in the signed state JWT. */
export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export function signAllpostState(state: AllpostOAuthState): string {
  return jwt.sign(state, config.jwt.secret, { expiresIn: STATE_TTL_SECONDS } as jwt.SignOptions);
}

export function verifyAllpostState(token: string): AllpostOAuthState | null {
  try {
    const payload = jwt.verify(token, config.jwt.secret) as AllpostOAuthState;
    if (!payload?.nonce || !payload?.verifier) return null;
    return { nonce: payload.nonce, verifier: payload.verifier };
  } catch {
    return null;
  }
}

export function buildAllpostAuthorizeUrl(args: {
  issuer: string;
  clientId: string;
  redirectUri: string;
  state: string;
  challenge: string;
}): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: args.clientId,
    redirect_uri: args.redirectUri,
    scope: 'api',
    state: args.state,
    code_challenge: args.challenge,
    code_challenge_method: 'S256',
  });
  return `${args.issuer.replace(/\/$/, '')}/oauth/authorize?${params.toString()}`;
}

export interface TokenExchangeDeps {
  fetchFn?: typeof fetch;
}

export async function exchangeAllpostCode(
  code: string,
  verifier: string,
  redirectUri?: string,
  deps: TokenExchangeDeps = {},
): Promise<{ accessToken: string; tokenType: string }> {
  const c = config.allpost;
  const fetchFn = deps.fetchFn ?? fetch;
  // redirect_uri must byte-match the authorize call or Mixpost rejects the
  // exchange; the route passes the per-host URI it started with.
  const uri = redirectUri ?? c.redirectUri;
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: c.clientId,
    client_secret: c.clientSecret,
    redirect_uri: uri,
    code,
    code_verifier: verifier,
  });
  const res = await fetchFn(`${c.issuer}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    logger.warn({ status: res.status, text: text.slice(0, 200) }, 'AllPost token exchange failed');
    throw new Error(`AllPost token exchange failed (HTTP ${res.status})`);
  }
  const data = (await res.json()) as { access_token?: string; token_type?: string };
  if (!data.access_token) throw new Error('AllPost token response missing access_token');
  return { accessToken: data.access_token, tokenType: data.token_type ?? 'Bearer' };
}

/** Verify the RS256 access token and return the Mixpost user id (`sub`).
 * clockTolerance absorbs normal cross-host NTP drift between the Mixpost
 * issuer (CT112) and this backend (CT104/CT500): without it a token minted
 * seconds in the future 500s the login (seen 2026-12-07, NotBeforeError). */
export function verifyAllpostAccessToken(accessToken: string, publicKey?: string): string {
  const key = publicKey ?? config.allpost.jwtPublicKey;
  let payload: { sub?: string | number; nbf?: number; iat?: number };
  try {
    payload = jwt.verify(accessToken, key, { algorithms: ['RS256'], clockTolerance: 120 }) as {
      sub?: string | number;
      nbf?: number;
      iat?: number;
    };
  } catch (err) {
    const now = Math.floor(Date.now() / 1000);
    try {
      const unverified = jwt.decode(accessToken) as { nbf?: number; iat?: number; exp?: number } | null;
      logger.warn(
        { now, nbf: unverified?.nbf, iat: unverified?.iat, exp: unverified?.exp },
        'AllPost access token failed verification (clock skew diagnostic, no PII)',
      );
    } catch {
      // decode failed too — nothing more to report
    }
    throw err;
  }
  const sub = payload?.sub;
  if (sub === undefined || sub === null || sub === '') {
    throw new Error('AllPost access token has no subject');
  }
  return String(sub);
}

export type MixpostQueryFn = (sql: string, params: unknown[]) => Promise<Array<Record<string, unknown>>>;

export async function fetchAllpostIdentity(
  providerUserId: string,
  queryFn: MixpostQueryFn,
): Promise<AllpostIdentity> {
  const users = await queryFn('SELECT id, name, email FROM users WHERE id = ? LIMIT 1', [providerUserId]);
  const row = users[0];
  if (!row?.email) throw new Error('AllPost user not found for this login');
  const ws = await queryFn(
    `SELECT w.uuid, w.name, wu.role FROM mixpost_workspaces w
     JOIN mixpost_workspace_user wu ON wu.workspace_id = w.id
     WHERE wu.user_id = ?`,
    [providerUserId],
  );
  return {
    providerUserId: String(row.id ?? providerUserId),
    email: String(row.email).toLowerCase().trim(),
    displayName: String(row.name ?? row.email),
    workspaces: ws.map((w) => ({
      uuid: String(w.uuid ?? ''),
      name: String(w.name ?? ''),
      role: String((w as Record<string, unknown>).role ?? ''),
    })),
  };
}

/** Borrowable AllPost social profile (catalog row, no secrets). */
export interface AllpostSocialAccount {
  uuid: string;
  workspaceUuid: string;
  name: string;
  username?: string | null;
  provider: string;
  providerId: string;
  avatarUrl?: string | null;
  authorized: boolean;
}

/**
 * List the SSO user's own AllPost workspaces' connected social accounts.
 * Read-only catalog over the existing `convox_sso_ro` login (same least-
 * privilege pattern as fetchAllpostIdentity): id/uuid/name/username,
 * provider/provider_id/avatar + authorized flag. No tokens leave Mixpost —
 * the vault stays there; the inbox links by uuid and pulls message content
 * through the provider's own APIs with the stored credential.
 */
export async function fetchAllpostSocialAccounts(
  providerUserId: string,
  queryFn: MixpostQueryFn,
): Promise<AllpostSocialAccount[]> {
  const rows = await queryFn(
    `SELECT a.uuid, a.name, a.username, a.provider, a.provider_id, a.media, a.authorized,
            w.uuid AS workspace_uuid
     FROM mixpost_accounts a
     JOIN mixpost_workspaces w ON w.id = a.workspace_id
     JOIN mixpost_workspace_user wu ON wu.workspace_id = w.id
     WHERE wu.user_id = ?
     ORDER BY a.name ASC`,
    [providerUserId],
  );
  return rows.map((r) => {
    let avatar: string | null = null;
    try {
      const media = r.media;
      if (typeof media === 'string') {
        const parsed = JSON.parse(media) as { url?: string; thumb?: string } | null;
        avatar = parsed?.thumb ?? parsed?.url ?? null;
      } else if (media && typeof media === 'object') {
        const m = media as { url?: string; thumb?: string };
        avatar = m.thumb ?? m.url ?? null;
      }
    } catch {
      avatar = null;
    }
    return {
      uuid: String(r.uuid ?? ''),
      workspaceUuid: String(r.workspace_uuid ?? ''),
      name: String(r.name ?? ''),
      username: r.username != null ? String(r.username) : null,
      provider: String(r.provider ?? ''),
      providerId: String(r.provider_id ?? ''),
      avatarUrl: avatar,
      authorized: r.authorized === 1 || r.authorized === true,
    };
  });
}

/** Inbox capability per platform (DM = direct messages, comments =
 * post/reply comments). Verified against Mixpost SocialProviders + provider
 * API reality — NOT all accounts have these:
 * - facebook_page/instagram: full (Messenger Platform + comments traits)
 * - whatsapp/telegram/email/sms/voice/website: messaging-native, no comments
 * - twitter: mentions only (X DMs need dm.read + paid tier — Mixpost never
 *   implemented them; see Services/TwitterService OAuth1-era form)
 * - tiktok/linkedin/linkedin_page/youtube/pinterest/mastodon/bluesky/
 *   threads/facebook_group/gbp: publishing/analytics, no inbox. */
export interface InboxCapability {
  messaging: boolean;
  comments: boolean;
  note: string;
}

export const INBOX_CAPABILITIES: Record<string, InboxCapability> = {
  facebook: { messaging: true, comments: true, note: 'Messenger DMs + post comments (pages_messaging)' },
  instagram: { messaging: true, comments: true, note: 'Business DMs via Messenger Platform + comments' },
  whatsapp: { messaging: true, comments: false, note: 'Cloud API DMs + templates' },
  telegram: { messaging: true, comments: false, note: 'Bot API: getUpdates/webhook + sendMessage' },
  line: { messaging: true, comments: false, note: 'Messaging API: reply/push + webhook events' },
  email: { messaging: true, comments: false, note: 'Gmail OAuth / Microsoft 365 / Zoho / IMAP+SMTP' },
  sms: { messaging: true, comments: false, note: 'Twilio/Bandwidth SMS' },
  voice: { messaging: true, comments: false, note: 'Twilio voice + WhatsApp calling' },
  website: { messaging: true, comments: false, note: 'Live-chat widget' },
  api: { messaging: true, comments: false, note: 'REST + webhooks catch-all' },
  twitter: { messaging: true, comments: true, note: 'Mentions + replies today; X DMs need dm.read + paid tier (roadmap)' },
  tiktok: { messaging: true, comments: true, note: 'Business Messaging API: DMs + comments (open beta, VBA + review)' },
  threads: { messaging: false, comments: true, note: 'Replies via threads_manage_replies/read_replies (no DMs)' },
  youtube: { messaging: false, comments: true, note: 'commentThreads + comments.insert reply (OAuth youtube.force-ssl)' },
  facebook_group: { messaging: false, comments: false, note: 'Groups API removed Apr 2024 — private replies only' },
  linkedin: { messaging: false, comments: false, note: 'Member DMs approved-partners only — no inbox path' },
  linkedin_page: { messaging: false, comments: false, note: 'Page messaging partner-only (Hootsuite etc.) — no inbox path' },
  pinterest: { messaging: false, comments: false, note: 'No comments/DM endpoints in v5' },
  mastodon: { messaging: false, comments: false, note: 'Direct conversations exist but no provider integration yet' },
  bluesky: { messaging: true, comments: false, note: 'chat.bsky DMs via app-password poller (roadmap)' },
  gbp: { messaging: false, comments: true, note: 'Reviews list + reply (business.manage); Q&A API discontinued 2025' },
};

export function inboxCapability(platform: string): InboxCapability {
  return INBOX_CAPABILITIES[platform] ?? { messaging: false, comments: false, note: 'Unknown provider' };
}

/** Borrowable = has at least one inbox direction. Publishing-only providers
 * stay in AllPost; the borrow list explains why instead of silently hiding. */
export function isBorrowable(platform: string): boolean {
  const cap = inboxCapability(platform);
  return cap.messaging || cap.comments;
}

/** Mixpost provider strings → ConvoCX channel platform.
 * Pass-through when Mixpost already uses our platform name.
 *
 * Mixpost-first mapping (matches SocialProviders identifiers exactly):
 * separate providers stay separate — facebook_group is NOT facebook,
 * linkedin_page is NOT linkedin, threads is NOT instagram. Unknown future
 * providers map to 'website' (generic manual channel) rather than null so
 * borrowed rows never silently vanish from the grid. */
export const MIXPOST_PROVIDER_TO_PLATFORM: Record<string, string> = {
  facebook_page: 'facebook',
  facebook: 'facebook',
  instagram: 'instagram',
  instagram_standalone: 'instagram',
  facebook_group: 'facebook_group',
  twitter: 'twitter',
  tiktok: 'tiktok',
  youtube: 'youtube',
  linkedin: 'linkedin',
  linkedin_page: 'linkedin_page',
  pinterest: 'pinterest',
  mastodon: 'mastodon',
  bluesky: 'bluesky',
  threads: 'threads',
  threads_standalone: 'threads',
  gbp: 'website',
};

const CONVOX_PLATFORMS = [
  'email', 'telegram', 'facebook', 'facebook_group', 'instagram',
  'twitter', 'whatsapp', 'tiktok', 'sms', 'voice', 'website', 'linkedin',
  'linkedin_page', 'threads', 'mastodon', 'bluesky', 'youtube', 'pinterest',
] as const;

export function mixpostProviderToPlatform(provider: string): string | null {
  if ((CONVOX_PLATFORMS as readonly string[]).includes(provider)) return provider;
  const mapped = MIXPOST_PROVIDER_TO_PLATFORM[provider];
  if (!mapped) return null;
  return (CONVOX_PLATFORMS as readonly string[]).includes(mapped) ? mapped : 'website';
}

/** Resolve the SSO caller's Mixpost user id from their ConvoCX user id.
 * Used by every borrow endpoint: no link = no borrowing (403, not 500). */
export async function providerUserIdForConvoxUser(
  pg: PgPool,
  convoxUserId: string,
): Promise<string | null> {
  const r = await pg.query<{ provider_user_id: string }>(
    `SELECT provider_user_id FROM sso_links WHERE provider = 'allpost' AND convox_user_id = $1`,
    [convoxUserId],
  );
  return r.rows[0]?.provider_user_id ?? null;
}

/**
 * Inbound sync stub for borrowed channels (B-2 bridge, M2 wiring follow-up).
 * Today: resolves which borrowed rows exist for a convo's workspace so the
 * poller can skip what it cannot serve yet — and, crucially, NEVER throws:
 * borrowed inbound that cannot be served returns an empty batch with the
 * reason, so the poller logs and moves on instead of 500ing the sync.
 */
export interface BorrowedSyncBatch {
  served: boolean;
  reason: string;
  messages: Array<{
    externalId: string;
    direction: 'inbound';
    body: string;
    authorName?: string;
    sentAt: string;
  }>;
}

export async function fetchBorrowedInbound(
  pg: PgPool,
  convoxUserId: string,
  workspaceId: string | null,
): Promise<BorrowedSyncBatch> {
  const providerUserId = await providerUserIdForConvoxUser(pg, convoxUserId);
  if (!providerUserId) {
    return { served: false, reason: 'ALLPOST_NOT_LINKED', messages: [] };
  }
  const rows = await pg.query<{ id: string }>(
    `SELECT id FROM channels WHERE account_id IN
       (SELECT account_id FROM users WHERE id = $1)
       AND workspace_id IS NOT DISTINCT FROM $2::uuid
       AND platform_metadata->>'borrowed' = 'true'`,
    [convoxUserId, workspaceId],
  );
  if (rows.rows.length === 0) {
    return { served: false, reason: 'NO_BORROWED_CHANNELS', messages: [] };
  }
  // Live provider fetch lands in the M2 wiring follow-up (per-provider
  // adapters keyed by mixpostAccountUuid). Until then: honest empty batch.
  return { served: false, reason: 'BRIDGE_INBOUND_PENDING', messages: [] };
}

export interface TelegramBotIdentity {
  valid: boolean;
  reachable: boolean;
  botId?: number;
  botUsername?: string;
  botName?: string;
  error?: string;
}

/**
 * Verify a Telegram bot token with getMe before accepting the channel.
 * Hard-fail shape mirrors the Meta validator: valid / reachable+invalid /
 * unreachable. Without this gate the UI reports success while nothing can
 * ever send or receive (seen live Dec 2026).
 */
export async function validateTelegramBotToken(botToken: string): Promise<TelegramBotIdentity> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/getMe`, { method: 'GET' });
    const body = (await res.json().catch(() => null)) as {
      ok?: boolean;
      result?: { id?: number; username?: string; first_name?: string };
      description?: string;
    } | null;
    if (res.ok && body?.ok && body.result?.id) {
      return {
        valid: true,
        reachable: true,
        botId: body.result.id,
        botUsername: body.result.username,
        botName: body.result.first_name,
      };
    }
    return {
      valid: false,
      reachable: true,
      error: body?.description || 'Bot token rejected by Telegram',
    };
  } catch (err) {
    logger.warn({ err }, 'Telegram API unreachable during bot token validation');
    return { valid: false, reachable: false, error: 'Telegram API unreachable' };
  }
}

/** Default query fn: lazy mysql2 pool against the read-only Mixpost login. */
export async function createMixpostQueryFn(): Promise<MixpostQueryFn> {
  // Dynamic import keeps mysql2 out of the module graph for unit tests and
  // for deploys without Mixpost DB configured (the factory is only called
  // after allpostEnabled() passes).
  const mysql = await import('mysql2/promise');
  const c = config.allpost.mixpostDb;
  // CT112 MySQL 8 uses caching_sha2_password: the driver must either talk TLS
  // (the server presents auto-generated certs; LAN-only link, no CA to verify
  // against, so verification is off) or fetch the RSA key in clear. TLS is the
  // safer of the two. Seen 2026-12-08: without this the login dies with
  // PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED after a good code exchange + verify.
  const pool = mysql.createPool({
    host: c.host,
    port: c.port,
    database: c.database,
    user: c.user,
    password: c.password,
    ssl: { rejectUnauthorized: false },
    waitForConnections: true,
    connectionLimit: 2,
  });
  return async (sql: string, params: unknown[]) => {
    const [rows] = await pool.query(sql, params);
    return rows as Array<Record<string, unknown>>;
  };
}

export interface LinkResult {
  userId: string;
  email: string;
  accountId: string;
  created: boolean;
}

/**
 * Find-or-create the ConvoCX user for an AllPost identity (email match), then
 * record the SSO link. New users get their own starter account named after
 * their first Mixpost workspace (or display name); workspace consolidation
 * across the bundle is an M2-b follow-up, not silent merging.
 */
export async function linkOrCreateConvoxUser(
  pg: PgPool,
  identity: AllpostIdentity,
): Promise<LinkResult> {
  const existing = await pg.query<{ id: string; account_id: string }>(
    'SELECT id, account_id FROM users WHERE email = $1',
    [identity.email],
  );
  if (existing.rows[0]?.account_id) {
    const row = existing.rows[0];
    await pg.query(
      `INSERT INTO sso_links (convox_user_id, provider, provider_user_id, provider_workspace_id)
       VALUES ($1, 'allpost', $2, $3)
       ON CONFLICT (provider, provider_user_id) DO UPDATE SET
         convox_user_id = EXCLUDED.convox_user_id,
         provider_workspace_id = EXCLUDED.provider_workspace_id,
         updated_at = NOW()`,
      [row.id, identity.providerUserId, identity.workspaces[0]?.uuid ?? null],
    );
    return { userId: row.id, email: identity.email, accountId: row.account_id, created: false };
  }

  const client = await pg.connect();
  try {
    await client.query('BEGIN');
    const accountName = identity.workspaces[0]?.name?.trim() || `${identity.displayName}'s workspace`;
    const accountResult = await client.query<{ id: string }>(
      `INSERT INTO accounts (name, plan, plan_status) VALUES ($1, 'starter', 'active') RETURNING id`,
      [accountName.slice(0, 100)],
    );
    const accountId = accountResult.rows[0].id;
    const workspaceId = await ensureDefaultWorkspace(client, accountId, accountName);
    // Password logins stay disabled for SSO-provisioned users: unguessable
    // bcrypt placeholder, must use AllPost (or a future password set flow).
    const placeholder = `$2b$12$${crypto.randomBytes(32).toString('base64').replace(/\+/g, '.').slice(0, 53)}`;
    const userResult = await client.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, display_name, role, account_id, workspace_id, verified)
       VALUES ($1, $2, $3, 'workspace_admin', $4, $5, true) RETURNING id`,
      [identity.email, placeholder, identity.displayName.slice(0, 255), accountId, workspaceId],
    );
    const userId = userResult.rows[0].id;
    await client.query(
      `INSERT INTO sso_links (convox_user_id, provider, provider_user_id, provider_workspace_id)
       VALUES ($1, 'allpost', $2, $3)
       ON CONFLICT (provider, provider_user_id) DO UPDATE SET
         convox_user_id = EXCLUDED.convox_user_id,
         provider_workspace_id = EXCLUDED.provider_workspace_id,
         updated_at = NOW()`,
      [userId, identity.providerUserId, identity.workspaces[0]?.uuid ?? null],
    );
    await client.query('COMMIT');
    return { userId, email: identity.email, accountId, created: true };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
