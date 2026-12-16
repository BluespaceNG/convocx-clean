import { Router, Response } from 'express';
import type { Pool } from 'pg';
import jwt from 'jsonwebtoken';
import { authMiddleware } from '../middleware/auth';
import { AuthenticatedRequest } from '../middleware/types';
import { config } from '../config';
import { resolveOAuthRedirectUri } from '../services/oauthHosts';
import { logger } from '../config/logger';
import { encryptCredentials } from '../utils/crypto';
import { upsertOAuthChannel } from '../services/channelUpsert';
import { isChannelOAuthEnabled } from '../services/oauthSettings';
import { validate } from '../validation';
import { oauthAuthorizeSchema } from '../validation/channels';
import { buildTikTokAuthorizeUrl, exchangeTikTokCode, isTikTokConfigured } from '../services/tiktokdm';

export const tiktokOAuthRouter: Router = Router();

interface TikTokOAuthState {
  accountId: string;
  workspaceId: string | null;
  userId: string;
  platform: 'tiktok';
}

function signState(payload: TikTokOAuthState): string {
  return jwt.sign(payload, config.jwt.secret, { expiresIn: '10m' });
}

function verifyState(state: string): TikTokOAuthState | null {
  try {
    const payload = jwt.verify(state, config.jwt.secret) as TikTokOAuthState;
    return payload;
  } catch {
    return null;
  }
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
tiktokOAuthRouter.post('/tiktok/authorize', authMiddleware(true), validate(oauthAuthorizeSchema), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pg = (req as AuthenticatedRequest & { db?: Pool }).db ?? (req.app.locals.pg as Pool | undefined);
    if (!(await isChannelOAuthEnabled(pg, 'tiktok'))) {
      res.status(403).json({
        error: 'TikTok OAuth has been disabled by the platform admin (Services → OAuth provider active toggle).',
        code: 'OAUTH_DISABLED',
      });
      return;
    }
    if (!isTikTokConfigured()) {
      res.status(503).json({
        error: 'TikTok OAuth is not configured. TIKTOK_CLIENT_KEY / TIKTOK_CLIENT_SECRET must be set.',
        code: 'TIKTOK_NOT_CONFIGURED',
      });
      return;
    }
    const auth = req.auth!;
    res.json({
      url: buildTikTokAuthorizeUrl(signState({
        accountId: auth.accountId,
        workspaceId: auth.workspaceId,
        userId: auth.userId,
        platform: 'tiktok',
      })),
      platform: 'tiktok',
    });
  } catch (err: unknown) {
    logger.error({ err }, 'TikTok OAuth authorize failed');
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to start TikTok OAuth flow' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
tiktokOAuthRouter.get('/tiktok/status', authMiddleware(true), async (req: AuthenticatedRequest, res: Response) => {
  const pg = (req as AuthenticatedRequest & { db?: Pool }).db ?? (req.app.locals.pg as Pool | undefined);
  const active = await isChannelOAuthEnabled(pg, 'tiktok');
  const configured = isTikTokConfigured() && active;
  res.json({
    platform: 'tiktok',
    active,
    configured,
    status: configured ? 'ready' : 'pending',
    note: configured
      ? 'Business Messaging open beta — needs VBA + privacy review for DMs.'
      : !active
        ? 'TikTok OAuth has been disabled by the platform admin.'
        : 'TikTok app not configured (TIKTOK_CLIENT_KEY / TIKTOK_CLIENT_SECRET).',
  });
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
tiktokOAuthRouter.get('/tiktok/callback', async (req: AuthenticatedRequest, res: Response) => {
  const redirectUri =
    resolveOAuthRedirectUri(req.get('host'), ['staging.convocx.com', 'inbox.allpost.co'], '/api/channels/oauth/tiktok/callback') ??
    config.tiktok.redirectUri;
  let finishHost: string | null = null;
  try {
    finishHost = new URL(redirectUri).host;
  } catch {
    finishHost = null;
  }
  if (!finishHost) {
    res.status(400).json({ error: 'Unknown host for TikTok OAuth callback' });
    return;
  }
  const finish = (suffix: string) => res.redirect(`https://${finishHost}/#/channels?${suffix}`);
  try {
    const { code, state, error, error_description } = req.query;
    if (error) {
      finish(`tiktok=denied&reason=${encodeURIComponent(String(error_description || error))}`);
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
    const tokens = await exchangeTikTokCode(String(code));
    const encrypted = encryptCredentials({
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? '',
      openId: tokens.open_id ?? '',
    });
    const pg: Pool = req.app.locals.pg;
    const client = await pg.connect();
    try {
      await client.query('SELECT set_config($1, $2, false)', ['app.workspace_id', oauth.workspaceId]);
      await client.query('SELECT set_config($1, $2, false)', ['app.user_id', oauth.userId]);
      // TikTok metadata has no asset identity yet; dedupe at platform level:
      // one OAuth TikTok channel per account.
      await upsertOAuthChannel({
        client,
        accountId: oauth.accountId,
        workspaceId: oauth.workspaceId,
        platform: 'tiktok',
        name: 'TikTok — connecting…',
        metadata: { oauth: true, platform: 'tiktok', dmAdapter: 'business-messaging', grantedAt: new Date().toISOString() },
        encryptedCredentials: encrypted,
      });
    } finally {
      await client.query("SELECT set_config('app.workspace_id', NULL, false)").catch(() => {});
      await client.query("SELECT set_config('app.user_id', NULL, false)").catch(() => {});
      client.release();
    }
    logger.info({ accountId: oauth.accountId }, 'TikTok OAuth connect flow completed');
    finish('tiktok=connected&platform=tiktok');
  } catch (err: unknown) {
    logger.error({ err }, 'TikTok OAuth callback failed');
    finish(`tiktok=error&reason=${encodeURIComponent(err instanceof Error ? err.message : 'TikTok OAuth callback failed')}`);
  }
});
