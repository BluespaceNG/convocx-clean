import { Router, Response } from 'express';
import type { Pool } from 'pg';
import jwt from 'jsonwebtoken';
import { authMiddleware } from '../middleware/auth';
import { AuthenticatedRequest } from '../middleware/types';
import { config } from '../config';
import { resolveOAuthRedirectUri } from '../services/oauthHosts';
import { logger } from '../config/logger';
import {
  buildGmailAuthorizeUrl,
  exchangeGmailCodeForToken,
  getGmailProfile,
  isGmailConfigured,
  getGmailAppVerificationStatus,
} from '../services/gmail';
import { encryptCredentials } from '../utils/crypto';
import { upsertOAuthChannel } from '../services/channelUpsert';
// LEGAL: native channels only - external inbox provider removed.
import { isChannelOAuthEnabled } from '../services/oauthSettings';
import { validate } from '../validation';
import { oauthAuthorizeSchema } from '../validation/channels';

export const gmailOAuthRouter: Router = Router();

interface GmailOAuthState {
  accountId: string;
  workspaceId: string | null;
  userId: string;
  channelName: string;
  platform: 'email';
}

function signState(payload: GmailOAuthState): string {
  return jwt.sign(payload, config.jwt.secret, { expiresIn: '10m' });
}

function verifyState(state: string): GmailOAuthState | null {
  try {
    const payload = jwt.verify(state, config.jwt.secret) as GmailOAuthState;
    return payload;
  } catch {
    return null;
  }
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
gmailOAuthRouter.post('/gmail/authorize', authMiddleware(true), validate(oauthAuthorizeSchema), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pg = (req as AuthenticatedRequest & { db?: Pool }).db ?? (req.app.locals.pg as Pool | undefined);
    if (!(await isChannelOAuthEnabled(pg, 'email'))) {
      res.status(403).json({
        error: 'Gmail OAuth has been disabled by the platform admin (Services → OAuth provider active toggle).',
        code: 'OAUTH_DISABLED',
      });
      return;
    }
    if (!isGmailConfigured()) {
      res.status(503).json({
        error: 'Gmail OAuth is not configured. GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GMAIL_OAUTH_REDIRECT_URI must be set.',
        code: 'GMAIL_NOT_CONFIGURED',
      });
      return;
    }

    const auth = req.auth!;
    const channelName = `Email — ${auth.accountName || auth.accountId}`;

    const state = signState({
      accountId: auth.accountId,
      workspaceId: auth.workspaceId,
      userId: auth.userId,
      channelName,
      platform: 'email',
    });

    // Per-host callback (see metaOAuth): finish where the flow started.
    const redirectUri =
      resolveOAuthRedirectUri(req.get('host'), config.gmail.allowedHosts ?? [], '/api/channels/oauth/gmail/callback') ??
      config.gmail.redirectUri;
    const url = buildGmailAuthorizeUrl(state, redirectUri);
    res.json({ url, state, platform: 'email' });
  } catch (err: any) {
    logger.error({ err }, 'Gmail OAuth authorize failed');
    res.status(500).json({ error: err.message || 'Failed to start Gmail OAuth flow' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
gmailOAuthRouter.get('/gmail/status', authMiddleware(true), async (req: AuthenticatedRequest, res: Response) => {
  const pg = (req as AuthenticatedRequest & { db?: Pool }).db ?? (req.app.locals.pg as Pool | undefined);
  const active = await isChannelOAuthEnabled(pg, 'email');
  const status = getGmailAppVerificationStatus();
  res.json({
    platform: 'email',
    ...status,
    active,
    configured: Boolean(status.configured) && active,
    authorizeUrl: isGmailConfigured() && active ? buildGmailAuthorizeUrl('__placeholder__') : null,
  });
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
gmailOAuthRouter.get('/gmail/callback', async (req: AuthenticatedRequest, res: Response) => {
  const redirectUri =
    resolveOAuthRedirectUri(req.get('host'), config.gmail.allowedHosts ?? [], '/api/channels/oauth/gmail/callback') ??
    config.gmail.redirectUri;
  let finishHost: string | null = null;
  try {
    finishHost = new URL(redirectUri).host;
  } catch {
    finishHost = null;
  }
  if (!finishHost) {
    res.status(400).json({ error: 'Unknown host for Gmail OAuth callback' });
    return;
  }
  const finish = (suffix: string) => res.redirect(`https://${finishHost}/#/channels?${suffix}`);

  try {
    const { code, state, error } = req.query;

    if (error) {
      logger.warn({ error }, 'Gmail OAuth callback error');
      finish(`email=denied&reason=${encodeURIComponent(String(error))}`);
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

    const tokens = await exchangeGmailCodeForToken(String(code), redirectUri);
    const accessToken = tokens.access_token ?? '';
    const refreshToken = tokens.refresh_token!;

    const profile = await getGmailProfile(accessToken);

    const credentials: Record<string, string> = {
      email: profile.emailAddress,
      accessToken,
      refreshToken,
    };

    const encryptedCredentials = encryptCredentials(credentials);

    const pg: Pool = req.app.locals.pg;
    const client = await pg.connect();
    try {
      await client.query('SELECT set_config($1, $2, false)', ['app.workspace_id', oauth.workspaceId]);
      await client.query('SELECT set_config($1, $2, false)', ['app.user_id', oauth.userId]);
      await upsertOAuthChannel({
        client,
        accountId: oauth.accountId,
        workspaceId: oauth.workspaceId,
        platform: 'email',
        name: oauth.channelName,
        metadata: { oauth: true, platform: 'email', gmailAddress: profile.emailAddress },
        encryptedCredentials,
        identityKey: 'gmailAddress',
      });

      // LEGAL: native-only channels. The direct Gmail poller streams messages;
      // no external inbox provisioning.
    } finally {
      await client.query("SELECT set_config('app.workspace_id', NULL, false)").catch(() => {});
      await client.query("SELECT set_config('app.user_id', NULL, false)").catch(() => {});
      client.release();
    }

    logger.info({ accountId: oauth.accountId, platform: 'email' }, 'Gmail OAuth connect flow completed');
    finish(`email=connected&address=${encodeURIComponent(profile.emailAddress)}`);
  } catch (err: any) {
    logger.error({ err }, 'Gmail OAuth callback failed');
    finish(`email=error&reason=${encodeURIComponent(err.message || 'Gmail OAuth callback failed')}`);
  }
});