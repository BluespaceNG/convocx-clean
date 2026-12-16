import { Router, Response } from 'express';
import type { Pool } from 'pg';
import jwt from 'jsonwebtoken';
import { authMiddleware } from '../middleware/auth';
import { AuthenticatedRequest } from '../middleware/types';
import { config } from '../config';
import { logger } from '../config/logger';
import { resolveOAuthRedirectUri } from '../services/oauthHosts';
import {
  buildInstagramAuthorizeUrl,
  buildMessengerAuthorizeUrl,
  exchangeCodeForToken,
  exchangeForLongLivedToken,
  getUserPages,
  getInstagramBusinessAccount,
  isMetaConfigured,
  getAppVerificationStatus,
} from '../services/metaGraph';
import { encryptCredentials } from '../utils/crypto';
import { upsertOAuthChannel } from '../services/channelUpsert';
// LEGAL: native channels only - external inbox provider removed.
import { isChannelOAuthEnabled } from '../services/oauthSettings';
import { validate } from '../validation';
import { oauthAuthorizeSchema } from '../validation/channels';

export const metaOAuthRouter: Router = Router();

interface OAuthState {
  accountId: string;
  workspaceId: string | null;
  userId: string;
  channelName: string;
  platform: 'instagram' | 'facebook';
}

function signState(payload: OAuthState): string {
  return jwt.sign(payload, config.jwt.secret, { expiresIn: '10m' });
}

function verifyState(state: string): OAuthState | null {
  try {
    const payload = jwt.verify(state, config.jwt.secret) as OAuthState;
    return payload;
  } catch {
    return null;
  }
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
metaOAuthRouter.post('/authorize', authMiddleware(true), validate(oauthAuthorizeSchema), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const auth = req.auth!;
    const platform = req.body.platform as OAuthState['platform'];
    const pg = (req as AuthenticatedRequest & { db?: Pool }).db ?? (req.app.locals.pg as Pool | undefined);
    if (!(await isChannelOAuthEnabled(pg, platform === 'facebook' ? 'facebook' : 'instagram'))) {
      res.status(403).json({
        error: `${platform === 'instagram' ? 'Instagram' : 'Facebook'} OAuth has been disabled by the platform admin (Services → OAuth provider active toggle).`,
        code: 'OAUTH_DISABLED',
      });
      return;
    }
    if (!isMetaConfigured()) {
      res.status(503).json({
        error: 'Meta OAuth is not configured. FACEBOOK_APP_ID / FACEBOOK_APP_SECRET / META_REDIRECT_URI must be set.',
        code: 'META_NOT_CONFIGURED',
      });
      return;
    }
    // Provisional name — the callback renames to the granted Page/profile
    // (Mixpost parity: card shows the connected profile, not the workspace).
    const channelName = `${platform === 'instagram' ? 'Instagram' : 'Messenger'} — connecting…`;

    // Per-host callback: whoever starts the flow gets finished on the same
    // host (staging vs inbox preview). Falls back to the single configured
    // URI for unknown hosts (tests, legacy deploys).
    const redirectUri =
      resolveOAuthRedirectUri(req.get('host'), config.meta.allowedHosts ?? [], '/api/channels/oauth/callback') ??
      config.meta.redirectUri;

    const state = signState({
      accountId: auth.accountId,
      workspaceId: auth.workspaceId,
      userId: auth.userId,
      channelName,
      platform,
    });

    const url = platform === 'instagram'
      ? buildInstagramAuthorizeUrl(state, redirectUri)
      : buildMessengerAuthorizeUrl(state, redirectUri);

    res.json({ url, state, platform });
  } catch (err: any) {
    logger.error({ err }, 'Meta OAuth authorize failed');
    res.status(500).json({ error: err.message || 'Failed to start Meta OAuth flow' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
metaOAuthRouter.get('/status', authMiddleware(true), async (req: AuthenticatedRequest, res: Response) => {
  const pg = (req as AuthenticatedRequest & { db?: Pool }).db ?? (req.app.locals.pg as Pool | undefined);
  const active = await isChannelOAuthEnabled(pg, 'instagram');
  const status = getAppVerificationStatus();
  res.json({
    platform: 'instagram',
    ...status,
    active,
    configured: Boolean(status.configured) && active,
    authorizeUrl: isMetaConfigured() && active ? buildInstagramAuthorizeUrl('__placeholder__') : null,
  });
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
metaOAuthRouter.get('/callback', async (req: AuthenticatedRequest, res: Response) => {
  // Finish on the host that started the flow (per-host registered callback)
  // so the SPA hash router lands back in the inbox the user came from.
  const redirectUri =
    resolveOAuthRedirectUri(req.get('host'), config.meta.allowedHosts ?? [], '/api/channels/oauth/callback') ??
    config.meta.redirectUri;
  let finishHost: string | null = null;
  try {
    finishHost = new URL(redirectUri).host;
  } catch {
    finishHost = null;
  }
  if (!finishHost) {
    res.status(400).json({ error: 'Unknown host for Meta OAuth callback' });
    return;
  }
  const finish = (suffix: string) => res.redirect(`https://${finishHost}/#/channels?${suffix}`);

  try {
    const { code, state, error, error_description } = req.query;

    if (error) {
      logger.warn({ error, error_description }, 'Meta OAuth callback error');
      finish(`meta=denied&reason=${encodeURIComponent(String(error_description || error))}`);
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

    const shortLived = await exchangeCodeForToken(String(code), redirectUri);
    const longLived = await exchangeForLongLivedToken(shortLived.access_token);
    const userToken = longLived.access_token;

    const pages = await getUserPages(userToken);

    let pageId: string | null = null;
    let pageToken = userToken;
    let instagramAccountId: string | null = null;
    let instagramUsername: string | null = null;

    if (oauth.platform === 'instagram') {
      for (const page of pages) {
        const ig = await getInstagramBusinessAccount(page, page.accessToken || userToken);
        if (ig) {
          pageId = page.id;
          pageToken = page.accessToken || userToken;
          instagramAccountId = ig.id;
          instagramUsername = ig.username ?? null;
          break;
        }
      }
    } else {
      const page = pages[0];
      if (page) {
        pageId = page.id;
        pageToken = page.accessToken || userToken;
      }
    }

    if (!pageId) {
      finish(`meta=error&reason=${encodeURIComponent('No linked Facebook Page / Instagram business account found on this Meta app.')}`);
      return;
    }

    // Profile naming (Mixpost parity): the card shows the granted profile —
    // IG username for Instagram, Page name for Messenger — not the workspace.
    const grantedPage = pages.find((p) => p.id === pageId);
    const profileName =
      oauth.platform === 'instagram'
        ? instagramUsername || grantedPage?.name || oauth.channelName
        : grantedPage?.name || oauth.channelName;
    const finalChannelName = `${oauth.platform === 'instagram' ? 'Instagram' : 'Messenger'} — ${profileName}`.slice(0, 200);

    const credentials: Record<string, string> = oauth.platform === 'instagram'
      ? {
          pageAccessToken: pageToken,
          pageId,
          instagramPageId: instagramAccountId || '',
          instagramUsername: instagramUsername || '',
          longLivedUserToken: userToken,
        }
      : {
          pageAccessToken: pageToken,
          pageId,
          longLivedUserToken: userToken,
        };

    const encryptedCredentials = encryptCredentials(credentials);

    // Granted-scope capture: record what Meta actually approved so Channels
    // can display it (scope self-service). Best-effort — never fails connect.
    let grantedScopes: string[] = [];
    try {
      const { getGrantedScopes } = await import('../services/metaGraph');
      grantedScopes = await getGrantedScopes(userToken);
    } catch {
      grantedScopes = [];
    }

    const pg: Pool = req.app.locals.pg;
    const client = await pg.connect();
    try {
      await client.query('SELECT set_config($1, $2, false)', ['app.workspace_id', oauth.workspaceId]);
      await client.query('SELECT set_config($1, $2, false)', ['app.user_id', oauth.userId]);

      const channelMetadata = {
        oauth: true,
        platform: oauth.platform,
        connectionMethod: 'facebook_page',
        grantedScopes,
        grantedAt: new Date().toISOString(),
        // Profile identity (Mixpost parity) — card shows the granted
        // Page/profile; stored for matching + future renames.
        pageId,
        pageName: grantedPage?.name ?? null,
        instagramAccountId: instagramAccountId || null,
        instagramUsername: instagramUsername || null,
      };

      // Upsert by provider identity: reconnecting the same Page/IG account
      // refreshes the existing channel row instead of duplicating it.
      await upsertOAuthChannel({
        client,
        accountId: oauth.accountId,
        workspaceId: oauth.workspaceId,
        platform: oauth.platform,
        name: finalChannelName,
        metadata: channelMetadata,
        encryptedCredentials,
        identityKey: 'pageId',
      });

      // LEGAL: native-only channels. No external inbox provisioning.
      // All channel writes run on the same GUC-carrying client so RLS policy
      // (workspace visibility) evaluates with the OAuth user's session context.
    } finally {
      await client.query("SELECT set_config('app.workspace_id', NULL, false)").catch(() => {});
      await client.query("SELECT set_config('app.user_id', NULL, false)").catch(() => {});
      client.release();
    }

    logger.info({ accountId: oauth.accountId, platform: oauth.platform }, 'Meta OAuth connect flow completed');

    // Best-effort Page→app subscription so messaging events flow without a
    // manual Graph call. Failures only log: the connect itself succeeded and
    // the human can subscribe from App Dashboard instead (runbook §4).
    if (pageId) {
      const { subscribePageToApp } = await import('../services/metaWebhook');
      void subscribePageToApp(pageId, pageToken);
    }
    finish(`meta=connected&platform=${oauth.platform}`);
  } catch (err: any) {
    logger.error({ err }, 'Meta OAuth callback failed');
    finish(`meta=error&reason=${encodeURIComponent(err.message || 'Meta OAuth callback failed')}`);
  }
});