/**
 * Instagram API with Instagram Login — standalone Instagram OAuth flow.
 *
 * Route prefix: /api/channels/oauth (mounted before channelsRouter so the
 * browser redirect callback is public; authorize/status keep authMiddleware).
 *
 * Flow:
 *  POST /instagram/authorize -> signed state + instagram.com/oauth/authorize
 *  GET  /instagram/callback  -> code -> short-lived token -> 60-day token ->
 *                               profile -> per-workspace channel row
 *                               (platform 'instagram', metadata
 *                               connectionMethod='instagram_login') and
 *                               best-effort /subscribed_apps subscription.
 *
 * The existing /authorize + /callback Meta flow remains the "via Facebook
 * Page" Instagram path (routes/metaOAuth.ts). Both create platform
 * 'instagram' channels; credentials/meta tell the sender which Graph host
 * and token shape to use (graph.instagram.com + Bearer header vs
 * graph.facebook.com + Page token).
 */
import { Router, Response } from 'express';
import type { Pool } from 'pg';
import jwt from 'jsonwebtoken';
import { authMiddleware } from '../middleware/auth';
import { AuthenticatedRequest } from '../middleware/types';
import { config } from '../config';
import { logger } from '../config/logger';
import { resolveOAuthRedirectUri } from '../services/oauthHosts';
import { isChannelOAuthEnabled } from '../services/oauthSettings';
import {
  isInstagramLoginConfigured,
  buildInstagramLoginAuthorizeUrl,
  exchangeInstagramLoginCode,
  exchangeInstagramLoginLongLivedToken,
  getInstagramLoginProfile,
  subscribeInstagramAccountToApp,
} from '../services/instagramLogin';
import { encryptCredentials } from '../utils/crypto';
import { upsertOAuthChannel } from '../services/channelUpsert';
import { validate } from '../validation';
import { oauthAuthorizeSchema } from '../validation/channels';

export const instagramOAuthRouter: Router = Router();

interface InstagramLoginState {
  accountId: string;
  workspaceId: string | null;
  userId: string;
  channelName: string;
  platform: 'instagram';
  method: 'instagram_login';
}

function signState(payload: InstagramLoginState): string {
  return jwt.sign(payload, config.jwt.secret, { expiresIn: '10m' });
}

function verifyState(state: string): InstagramLoginState | null {
  try {
    const payload = jwt.verify(state, config.jwt.secret) as InstagramLoginState;
    return payload?.accountId && payload?.platform === 'instagram' ? payload : null;
  } catch {
    return null;
  }
}

function callbackPath(): string {
  return '/api/channels/oauth/instagram/callback';
}

function instagramLoginRedirect(req: AuthenticatedRequest | { get: (h: string) => string | undefined }): string | null {
  const cfg = (config as unknown as { instagram?: { allowedHosts?: string[]; redirectUri?: string } }).instagram;
  return resolveOAuthRedirectUri(req.get('host'), cfg?.allowedHosts ?? [], callbackPath()) ?? cfg?.redirectUri ?? null;
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
instagramOAuthRouter.post('/instagram/authorize', authMiddleware(true), validate(oauthAuthorizeSchema), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const auth = req.auth!;
    const pg = (req as AuthenticatedRequest & { db?: Pool }).db ?? (req.app.locals.pg as Pool | undefined);
    if (!(await isChannelOAuthEnabled(pg, 'instagram_standalone'))) {
      res.status(403).json({
        error: 'Instagram (standalone) OAuth has been disabled by the platform admin (Services → OAuth provider active toggle).',
        code: 'OAUTH_DISABLED',
      });
      return;
    }
    if (!isInstagramLoginConfigured()) {
      res.status(503).json({
        error: 'Instagram Login is not configured. A super admin needs to add the Instagram App ID and Instagram App Secret in Services → Instagram (standalone), or set INSTAGRAM_APP_ID / INSTAGRAM_APP_SECRET.',
        code: 'INSTAGRAM_LOGIN_NOT_CONFIGURED',
      });
      return;
    }
    const redirectUri = instagramLoginRedirect(req);
    if (!redirectUri) {
      res.status(400).json({ error: 'Could not resolve an Instagram OAuth callback URL for this host' });
      return;
    }
    const state = signState({
      accountId: auth.accountId,
      workspaceId: auth.workspaceId ?? null,
      userId: auth.userId,
      channelName: 'Instagram — connecting…',
      platform: 'instagram',
      method: 'instagram_login',
    });
    res.json({
      url: buildInstagramLoginAuthorizeUrl(state, redirectUri),
      state,
      platform: 'instagram',
      connectionMethod: 'instagram_login',
    });
  } catch (err: unknown) {
    logger.error({ err }, 'Instagram Login authorize failed');
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to start Instagram Login flow' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
instagramOAuthRouter.get('/instagram/status', authMiddleware(true), async (req: AuthenticatedRequest, res: Response) => {
  const pg = (req as AuthenticatedRequest & { db?: Pool }).db ?? (req.app.locals.pg as Pool | undefined);
  const active = await isChannelOAuthEnabled(pg, 'instagram_standalone');
  const configured = isInstagramLoginConfigured() && active;
  res.json({
    platform: 'instagram',
    connectionMethod: 'instagram_login',
    active,
    configured,
    status: configured ? 'ready' : 'pending',
    note: configured
      ? 'Instagram Login (standalone) is ready — professional accounts without a Facebook Page can connect.'
      : !active
        ? 'Instagram (standalone) OAuth has been disabled by the platform admin.'
        : 'Instagram App ID / Instagram App Secret not configured (Services → Instagram (standalone) or INSTAGRAM_APP_ID / INSTAGRAM_APP_SECRET).',
  });
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
instagramOAuthRouter.get('/instagram/callback', async (req: AuthenticatedRequest, res: Response) => {
  const redirectUri = instagramLoginRedirect(req);
  let finishHost: string | null = null;
  try {
    finishHost = redirectUri ? new URL(redirectUri).host : null;
  } catch {
    finishHost = null;
  }
  if (!finishHost) {
    res.status(400).json({ error: 'Unknown host for Instagram OAuth callback' });
    return;
  }
  const finish = (suffix: string) => res.redirect(`https://${finishHost}/#/channels?${suffix}`);

  try {
    const { code, state, error, error_description } = req.query as Record<string, string | undefined>;
    if (error) {
      finish(`meta=denied&reason=${encodeURIComponent(String(error_description || error))}`);
      return;
    }
    if (!code || !state) {
      res.status(400).json({ error: 'Missing code or state' });
      return;
    }
    // Instagram appends `#_` to the redirect; strip any stray suffix.
    const cleanCode = String(code).replace(/#_$/, '');
    const oauth = verifyState(String(state));
    if (!oauth) {
      res.status(400).json({ error: 'Invalid or expired OAuth state' });
      return;
    }
    if (!isInstagramLoginConfigured()) {
      finish('meta=error&reason=Instagram%20Login%20is%20not%20configured');
      return;
    }
    const short = await exchangeInstagramLoginCode(cleanCode, redirectUri!);
    const long = await exchangeInstagramLoginLongLivedToken(short.accessToken);
    const profile = await getInstagramLoginProfile(long.accessToken, short.userId);
    const accountId = profile.id || short.userId;
    if (!accountId) {
      finish('meta=error&reason=Instagram%20did%20not%20return%20an%20account%20id');
      return;
    }
    const grantedScopes = short.permissions.length > 0
      ? short.permissions
      : ['instagram_business_basic', 'instagram_business_manage_messages', 'instagram_business_manage_comments'];
    const displayName = profile.username ? `@${profile.username}` : (profile.name || 'Instagram');
    const finalChannelName = `Instagram (standalone) — ${displayName}`.slice(0, 200);
    const expiresAt = long.expiresIn > 0 ? new Date(Date.now() + long.expiresIn * 1000).toISOString() : null;

    // Keep pageAccessToken as the token field for shared Meta send paths;
    // instagramLogin/connectionMethod tell the sender to use
    // graph.instagram.com with Authorization: Bearer instead of a Page token.
    const credentials: Record<string, string> = {
      accessToken: long.accessToken,
      pageAccessToken: long.accessToken,
      pageId: accountId,
      instagramPageId: accountId,
      instagramUsername: profile.username || '',
      instagramLogin: 'true',
      connectionMethod: 'instagram_login',
      ...(expiresAt ? { tokenExpiresAt: expiresAt } : {}),
    };
    const encryptedCredentials = encryptCredentials(credentials);
    const channelMetadata = {
      oauth: true,
      platform: 'instagram',
      connectionMethod: 'instagram_login',
      instagramLogin: true,
      grantedScopes,
      grantedAt: new Date().toISOString(),
      pageId: accountId,
      pageName: profile.name || displayName,
      instagramAccountId: accountId,
      instagramUsername: profile.username || null,
      profilePictureUrl: profile.profilePictureUrl || null,
    };

    const pg: Pool = req.app.locals.pg;
    const client = await pg.connect();
    try {
      await client.query('SELECT set_config($1, $2, false)', ['app.workspace_id', oauth.workspaceId]);
      await client.query('SELECT set_config($1, $2, false)', ['app.user_id', oauth.userId]);
      await upsertOAuthChannel({
        client,
        accountId: oauth.accountId,
        workspaceId: oauth.workspaceId,
        platform: 'instagram',
        name: finalChannelName,
        metadata: channelMetadata,
        encryptedCredentials,
        identityKey: 'pageId',
      });
    } finally {
      await client.query("SELECT set_config('app.workspace_id', NULL, false)").catch(() => {});
      await client.query("SELECT set_config('app.user_id', NULL, false)").catch(() => {});
      client.release();
    }

    logger.info({ accountId: oauth.accountId, igUserId: accountId }, 'Instagram Login (standalone) connect completed');
    void subscribeInstagramAccountToApp(accountId, long.accessToken);
    finish('meta=connected&platform=instagram_standalone');
  } catch (err: unknown) {
    logger.error({ err }, 'Instagram Login callback failed');
    finish(`meta=error&reason=${encodeURIComponent(err instanceof Error ? err.message : 'Instagram OAuth callback failed')}`);
  }
});
