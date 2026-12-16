import { Router, Response } from 'express';
import type { Pool } from 'pg';
import jwt from 'jsonwebtoken';
import { authMiddleware } from '../middleware/auth';
import { AuthenticatedRequest } from '../middleware/types';
import { config } from '../config';
import { resolveOAuthRedirectUri } from '../services/oauthHosts';
import { logger } from '../config/logger';
import { encryptCredentials, decryptCredentials } from '../utils/crypto';
import { upsertOAuthChannel } from '../services/channelUpsert';
import { isChannelOAuthEnabled } from '../services/oauthSettings';
import { validate } from '../validation';
import { oauthAuthorizeSchema } from '../validation/channels';
import {
  buildXAuthorizeUrl,
  exchangeXCode,
  refreshXToken,
  lookupXDMs,
  isXConfigured,
} from '../services/xdm';

export const xOAuthRouter: Router = Router();

interface XOAuthState {
  accountId: string;
  workspaceId: string | null;
  userId: string;
  platform: 'twitter';
}

function signState(payload: XOAuthState): string {
  return jwt.sign(payload, config.jwt.secret, { expiresIn: '10m' });
}

function verifyState(state: string): XOAuthState | null {
  try {
    const payload = jwt.verify(state, config.jwt.secret) as XOAuthState;
    return payload;
  } catch {
    return null;
  }
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
xOAuthRouter.post('/x/authorize', authMiddleware(true), validate(oauthAuthorizeSchema), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pg = (req as AuthenticatedRequest & { db?: Pool }).db ?? (req.app.locals.pg as Pool | undefined);
    if (!(await isChannelOAuthEnabled(pg, 'twitter'))) {
      res.status(403).json({
        error: 'X OAuth has been disabled by the platform admin (Services → OAuth provider active toggle).',
        code: 'OAUTH_DISABLED',
      });
      return;
    }
    if (!isXConfigured()) {
      res.status(503).json({
        error: 'X OAuth is not configured. X_CLIENT_ID / X_CLIENT_SECRET / X_OAUTH_REDIRECT_URI must be set.',
        code: 'X_NOT_CONFIGURED',
      });
      return;
    }
    const auth = req.auth!;
    const redirectUri =
      resolveOAuthRedirectUri(req.get('host'), config.x.allowedHosts ?? [], '/api/channels/oauth/x/callback') ??
      config.x.redirectUri;
    const url = buildXAuthorizeUrl(signState({
      accountId: auth.accountId,
      workspaceId: auth.workspaceId,
      userId: auth.userId,
      platform: 'twitter',
    }), redirectUri);
    res.json({ url, platform: 'twitter' });
  } catch (err: unknown) {
    logger.error({ err }, 'X OAuth authorize failed');
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to start X OAuth flow' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
xOAuthRouter.get('/x/status', authMiddleware(true), async (req: AuthenticatedRequest, res: Response) => {
  const pg = (req as AuthenticatedRequest & { db?: Pool }).db ?? (req.app.locals.pg as Pool | undefined);
  const active = await isChannelOAuthEnabled(pg, 'twitter');
  const configured = isXConfigured() && active;
  res.json({
    platform: 'twitter',
    active,
    configured,
    status: configured ? 'ready' : 'pending',
    note: configured
      ? 'X DM adapter ready (pay-per-use billing applies).'
      : !active
        ? 'X OAuth has been disabled by the platform admin.'
        : 'X app not configured (X_CLIENT_ID / X_CLIENT_SECRET). Mentions still sync via borrow.',
  });
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
xOAuthRouter.get('/x/callback', async (req: AuthenticatedRequest, res: Response) => {
  const redirectUri =
    resolveOAuthRedirectUri(req.get('host'), config.x.allowedHosts ?? [], '/api/channels/oauth/x/callback') ??
    config.x.redirectUri;
  let finishHost: string | null = null;
  try {
    finishHost = new URL(redirectUri).host;
  } catch {
    finishHost = null;
  }
  if (!finishHost) {
    res.status(400).json({ error: 'Unknown host for X OAuth callback' });
    return;
  }
  const finish = (suffix: string) => res.redirect(`https://${finishHost}/#/channels?${suffix}`);
  try {
    const { code, state, error, error_description } = req.query;
    if (error) {
      finish(`x=denied&reason=${encodeURIComponent(String(error_description || error))}`);
      return;
    }
    if (!code || !state) {
      res.status(400).json({ error: 'Missing code or state' });
      return;
    }
    const oauth = verifyState(String(state));
    if (!oauth) {
      res.status(400).json({ error: 'Invalid or expired OAuth state' });
      return;
    }
    const tokens = await exchangeXCode(String(code), redirectUri);
    const encrypted = encryptCredentials({
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? '',
      tokenType: 'bearer',
      dmScopes: 'dm.read dm.write tweet.read users.read',
    });
    const pg: Pool = req.app.locals.pg;
    const client = await pg.connect();
    try {
      await client.query('SELECT set_config($1, $2, false)', ['app.workspace_id', oauth.workspaceId]);
      await client.query('SELECT set_config($1, $2, false)', ['app.user_id', oauth.userId]);
      // X metadata has no asset identity yet (profile fetch lands later);
      // dedupe at platform level: one OAuth X channel per account.
      await upsertOAuthChannel({
        client,
        accountId: oauth.accountId,
        workspaceId: oauth.workspaceId,
        platform: 'twitter',
        name: 'X — connecting…',
        metadata: { oauth: true, platform: 'twitter', dmAdapter: 'x-v2', grantedAt: new Date().toISOString() },
        encryptedCredentials: encrypted,
      });
    } finally {
      await client.query("SELECT set_config('app.workspace_id', NULL, false)").catch(() => {});
      await client.query("SELECT set_config('app.user_id', NULL, false)").catch(() => {});
      client.release();
    }
    logger.info({ accountId: oauth.accountId }, 'X OAuth connect flow completed');
    finish('x=connected&platform=twitter');
  } catch (err: unknown) {
    logger.error({ err }, 'X OAuth callback failed');
    finish(`x=error&reason=${encodeURIComponent(err instanceof Error ? err.message : 'X OAuth callback failed')}`);
  }
});

/** Credential helper: resolve a usable access token (refresh when possible). */
export async function getXAccessToken(creds: Record<string, unknown>): Promise<string> {
  const accessToken = typeof creds.accessToken === 'string' ? creds.accessToken : '';
  const refreshToken = typeof creds.refreshToken === 'string' ? creds.refreshToken : '';
  if (!refreshToken) return accessToken;
  try {
    const tokens = await refreshXToken(refreshToken);
    return tokens.access_token || accessToken;
  } catch {
    return accessToken;
  }
}

/** Poll one X channel's DMs and upsert (idempotent by event id). Shared by the poller. */
export async function pollXChannel(
  pg: Pool,
  redis: { publish: (c: string, m: string) => Promise<unknown> } | undefined,
  channel: { id: string; name: string; account_id: string; workspace_id: string | null; credentials: Record<string, unknown> },
): Promise<{ newConversations: number; newMessages: number }> {
  let creds: Record<string, unknown>;
  try {
    creds = decryptCredentials(channel.credentials ?? {}) as Record<string, unknown>;
  } catch {
    return { newConversations: 0, newMessages: 0 };
  }
  const token = await getXAccessToken(creds);
  if (!token) return { newConversations: 0, newMessages: 0 };
  const { events } = await lookupXDMs(token).catch(() => ({ events: [] as never[] }));
  let newConversations = 0;
  let newMessages = 0;
  for (const ev of events) {
    const convoExt = `x:${ev.conversationId || ev.senderId}`;
    const existing = await pg.query<{ id: string }>(
      'SELECT id FROM conversations WHERE channel_id = $1 AND external_id = $2 LIMIT 1',
      [channel.id, convoExt],
    );
    let convoId = existing.rows[0]?.id;
    if (!convoId) {
      const created = await pg.query<{ id: string }>(
        `INSERT INTO conversations (channel_id, external_id, subject, status, priority, participant_data, last_message_at, account_id, workspace_id)
         VALUES ($1, $2, $3, 'open', 'normal', $4, $5, $6, $7) RETURNING id`,
        [channel.id, convoExt, `X — ${ev.senderId}`.slice(0, 500), JSON.stringify({ name: ev.senderId, source: 'x-dm' }), ev.createdAt, channel.account_id, channel.workspace_id],
      );
      convoId = created.rows[0].id;
      newConversations += 1;
    }
    const msgExists = await pg.query<{ id: string }>(
      'SELECT id FROM messages WHERE conversation_id = $1 AND external_id = $2 LIMIT 1',
      [convoId, ev.eventId],
    );
    if (msgExists.rows[0]) continue;
    const inserted = await pg.query<{ id: string }>(
      `INSERT INTO messages (conversation_id, external_id, direction, body, metadata, sender_data, workspace_id, created_at, delivered_at)
       VALUES ($1, $2, 'inbound', $3, $4, $5, $6, $7, $7) RETURNING id`,
      [convoId, ev.eventId, ev.text, JSON.stringify({ x: { conversationId: ev.conversationId, senderId: ev.senderId } }), JSON.stringify({ name: ev.senderId, type: 'contact' }), channel.workspace_id, ev.createdAt],
    );
    newMessages += 1;
    await pg.query('UPDATE conversations SET last_message_at = $2, updated_at = NOW() WHERE id = $1', [convoId, ev.createdAt]);
    if (redis) {
      const msgEvent = JSON.stringify({ type: 'new_message', message: { id: inserted.rows[0].id, conversation_id: convoId, direction: 'inbound', body: ev.text, created_at: ev.createdAt } });
      const convoEvent = JSON.stringify({ type: 'conversation_updated', conversation: { id: convoId, last_message_preview: ev.text.slice(0, 120), last_message_at: ev.createdAt } });
      await Promise.all([
        redis.publish(`conversation:${convoId}:messages`, msgEvent),
        redis.publish(`conversation:${convoId}:updates`, convoEvent),
        redis.publish(`account:${channel.account_id}:updates`, convoEvent),
      ].map((p) => Promise.resolve(p).catch((e) => logger.error({ err: e }, 'X DM Redis publish failed'))));
    }
  }
  return { newConversations, newMessages };
}
