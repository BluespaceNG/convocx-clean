/**
 * Per-workspace integration connections.
 *
 * GET    /api/integrations                 → catalogue + THIS workspace's connections
 * POST   /api/integrations/:provider/connect (workspace admin, plan-gated)
 * DELETE /api/integrations/:provider       (workspace admin)
 * GET    /api/integrations/:provider/events→ this workspace's deliveries only
 * POST   /api/integrations/shopify/authorize (workspace admin) → {url} one-click
 * GET    /api/integrations/shopify/callback  (Shopify redirect; state-signed)
 *
 * The platform OAuth apps themselves (Shopify client id/secret etc.) are
 * super-admin config in platform_settings `integration.<provider>` — set once
 * in the Admin Console/Services. Workspace admins never see those secrets;
 * they only connect their own store and get per-workspace tokens.
 */
import { Router, Response } from 'express';
import type { Pool } from 'pg';
import jwt from 'jsonwebtoken';
import { authMiddleware } from '../middleware/auth';
import { moduleGate } from '../services/workspaceModules';
import { hasPermission } from '../middleware/permissions';
import { AuthenticatedRequest } from '../middleware/types';
import { config } from '../config';
import { logger } from '../config/logger';
import { encryptCredentials, decryptCredentials } from '../utils/crypto';
import { getPlanLimits, hasPlanFeature } from '../services/planLimits';
import {
  PROVIDER_FIELDS,
  INTEGRATION_PROVIDERS,
  validateCredentials,
  getPlatformIntegrationConfig,
  shopifyOauthConfigured,
  platformOauthConfigured,
  platformApiKeyConfigured,
  normalizeStoreUrl,
  buildWooAuthorizeUrl,
  buildSlackAuthorizeUrl,
  buildWordpressAuthorizeUrl,
  buildZohoAuthorizeUrl,
  zohoAccountsUrl,
  buildStripeConnectAuthorizeUrl,
} from '../services/integrations';
import { parseServiceAccountJson, exchangeServiceAccountToken, detectDialogflowIntent } from '../services/dialogflow';
import { translateText } from '../services/googleTranslate';
import { realtimeKitConfiguredAsync } from '../services/realtimeKit';
import { isLeadProvider, LEAD_PROVIDERS, ingestLeadWebhook, buildTestLeadPayload } from '../services/leadIngest';

/**
 * Host for OAuth redirect URIs and post-auth redirects: validated against
 * the same allowlist model as channel OAuth (configured frontend host +
 * META_ALLOWED_HOSTS / INTEGRATION_ALLOWED_HOSTS). Never echoes an
 * arbitrary Host header (open-redirect / redirect_uri injection guard).
 */
function integrationHost(req: AuthenticatedRequest): string {
  let fallback = 'app.convocx.com';
  try { fallback = new URL(config.frontendUrl).host.toLowerCase(); } catch { /* keep default */ }
  const raw = (req.get('host') ?? '').split(',')[0].trim().toLowerCase().split(':')[0];
  const allowed = new Set<string>([fallback]);
  for (const key of ['INTEGRATION_ALLOWED_HOSTS', 'META_ALLOWED_HOSTS']) {
    for (const h of (process.env[key] || '').split(',')) {
      const clean = h.trim().toLowerCase().split(':')[0];
      if (clean) allowed.add(clean);
    }
  }
  return allowed.has(raw) ? raw : fallback;
}

export const integrationsRouter: Router = Router();
const encCreds = encryptCredentials;

const SHOP_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;
const SHOPIFY_SCOPES = 'read_orders,read_customers,read_fulfillments';

interface ShopifyState {
  accountId: string;
  workspaceId: string | null;
  userId: string;
  shop: string;
  exp?: number;
}

function adminGate(req: AuthenticatedRequest, res: Response): boolean {
  if (hasPermission(req.auth, 'settings.manage')) return true;
  res.status(403).json({ error: 'Only workspace admins can connect integrations' });
  return false;
}

async function planAllowsIntegrations(req: AuthenticatedRequest, res: Response): Promise<boolean> {
  const pg = req.app.locals.pg as Pool;
  const limits = await getPlanLimits(pg, req.auth!.plan.tier, req.auth!.accountId);
  if (hasPlanFeature(limits, 'integrations')) return true;
  res.status(403).json({
    error: 'Integrations are included on Growth plans and above — upgrade your plan to connect apps like Shopify, WooCommerce or Paystack.',
    code: 'FEATURE_NOT_INCLUDED',
    feature: 'integrations',
  });
  return false;
}

function webhookUrlFor(req: AuthenticatedRequest, provider: string, token: string): string {
  const host = integrationHost(req);
  return `https://${host}/api/webhooks/integrations/${provider}/${token}`;
}

interface ConnectionRow {
  id: string;
  provider: string;
  status: string;
  credentials: Record<string, unknown>;
  config: Record<string, unknown>;
  webhook_token: string;
  created_at: string;
  updated_at: string;
}

function publicConnection(req: AuthenticatedRequest, row: ConnectionRow) {
  return {
    id: row.id,
    provider: row.provider,
    status: row.status,
    config: row.config ?? {},
    webhookUrl: webhookUrlFor(req, row.provider, row.webhook_token),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// All routes require a session EXCEPT the Shopify OAuth callback: Shopify
// redirects the browser there with no Authorization header, and the signed
// state JWT (verified in the handler) carries the workspace authz instead.
integrationsRouter.use(((req: AuthenticatedRequest, res: Response, next: () => void) => {
  if (req.path.endsWith('/callback')) return next();
  return (authMiddleware(true) as unknown as (r: AuthenticatedRequest, s: Response, n: () => void) => void)(req, res, next);
}) as never);

integrationsRouter.use(moduleGate('apps'));

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
integrationsRouter.get('/', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  try {
    const [{ rows }, shopifyCfg, slackCfg, wpCfg, zohoCfg, translateCfg, stripeCfg, openaiCfg, rkCfg] = await Promise.all([
      pg.query<ConnectionRow>(
        "SELECT * FROM workspace_integrations WHERE account_id = $1 AND status = 'connected' ORDER BY provider",
        [req.auth!.accountId],
      ),
      getPlatformIntegrationConfig(pg, 'shopify'),
      getPlatformIntegrationConfig(pg, 'slack'),
      getPlatformIntegrationConfig(pg, 'wordpress'),
      getPlatformIntegrationConfig(pg, 'zoho-crm'),
      getPlatformIntegrationConfig(pg, 'google-translate'),
      getPlatformIntegrationConfig(pg, 'stripe'),
      getPlatformIntegrationConfig(pg, 'openai'),
      getPlatformIntegrationConfig(pg, 'realtimekit'),
    ]);
    const limits = await getPlanLimits(pg, req.auth!.plan.tier, req.auth!.accountId);
    res.json({
      providers: PROVIDER_FIELDS,
      connections: rows.map((r) => publicConnection(req, r)),
      platformOauth: {
        shopify: shopifyOauthConfigured(shopifyCfg),
        slack: platformOauthConfigured(slackCfg),
        wordpress: platformOauthConfigured(wpCfg),
        zoho: platformOauthConfigured(zohoCfg),
        googleTranslate: platformApiKeyConfigured(translateCfg),
        openai: platformApiKeyConfigured(openaiCfg),
        stripe: platformOauthConfigured(stripeCfg),
        realtimekit: rkCfg.active !== false && await realtimeKitConfiguredAsync(pg),
      },
      platformDisabled: {
        shopify: shopifyCfg.active === false,
        slack: slackCfg.active === false,
        wordpress: wpCfg.active === false,
        zoho: zohoCfg.active === false,
        googleTranslate: translateCfg.active === false,
        openai: openaiCfg.active === false,
        stripe: stripeCfg.active === false,
        realtimekit: rkCfg.active === false,
      },
      planHasIntegrations: hasPlanFeature(limits, 'integrations'),
    });
  } catch (err) {
    logger.error({ err }, 'Failed to list integrations');
    res.status(500).json({ error: 'Failed to load integrations' });
  }
});

/** Best-effort WooCommerce webhook registration with the workspace's own keys. */
async function registerWooWebhooks(
  storeUrlRaw: string,
  consumerKey: string,
  consumerSecret: string,
  callbackUrl: string,
): Promise<{ ok: boolean; message?: string }> {
  const normalized = normalizeStoreUrl(storeUrlRaw);
  if (!normalized) return { ok: false, message: 'Store URL must be a valid public http(s) URL' };
  const base = normalized;
  const auth = Buffer.from(`${consumerKey}:${consumerSecret}`).toString('base64');
  const topics = ['order.created', 'order.updated', 'refund.created'];
  const results: string[] = [];
  for (const topic of topics) {
    try {
      const r = await fetch(`${base}/wp-json/wc/v3/webhooks`, { // skylos: ignore[SKY-D216] base is normalizeStoreUrl()-validated public http(s) host, not an internal target
        method: 'POST',
        headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: `ConvoCX ${topic}`, topic, delivery_url: callbackUrl, status: 'active' }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!r.ok) {
        const t = (await r.text()).slice(0, 200);
        return { ok: false, message: `WooCommerce rejected webhook for ${topic}: ${t || r.status}` };
      }
      results.push(topic);
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : 'WooCommerce webhook registration failed' };
    }
  }
  return { ok: true, message: `Registered ${results.length} webhooks with your store` };
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
integrationsRouter.post('/:provider/connect', async (req: AuthenticatedRequest, res: Response) => {
  const provider = String(req.params.provider);
  if (!(INTEGRATION_PROVIDERS as readonly string[]).includes(provider)) {
    res.status(404).json({ error: `Unknown integration provider '${provider}'` });
    return;
  }
  if (!adminGate(req, res)) return;
  if (!(await planAllowsIntegrations(req, res))) return;
  if (['slack', 'wordpress', 'zoho-crm', 'shopify'].includes(provider)) {
    res.status(422).json({
      error: `${provider} connects with one-click OAuth — use its Connect with one-click button (a super admin registers the platform app in Services).`,
      code: 'USE_ONE_CLICK',
    });
    return;
  }
  const pg = req.app.locals.pg as Pool;
  if (provider === 'realtimekit') {
    const rkCfg = await getPlatformIntegrationConfig(pg, 'realtimekit');
    if (rkCfg.active === false) {
      res.status(403).json({
        error: 'Cloudflare RealtimeKit has been disabled by the platform admin in Services.',
        code: 'OAUTH_DISABLED',
      });
      return;
    }
    if (!(await realtimeKitConfiguredAsync(pg))) {
      res.status(503).json({
        error: 'Video calls are not configured on this server yet (Cloudflare RealtimeKit platform credentials missing).',
        code: 'REALTIMEKIT_NOT_CONFIGURED',
      });
      return;
    }
  }
  const body = (req.body ?? {}) as { credentials?: Record<string, unknown>; config?: Record<string, unknown> };
  const credentials = { ...(body.credentials ?? {}) };
  if (provider === 'woocommerce' && typeof credentials.storeUrl === 'string') {
    const normalized = normalizeStoreUrl(credentials.storeUrl);
    if (normalized) credentials.storeUrl = normalized;
  }
  if (provider === 'shopify' && typeof credentials.storeDomain === 'string') {
    credentials.storeDomain = credentials.storeDomain.trim().toLowerCase();
  }
  // OpenAI accepts no workspace key when the super admin configured the
  // platform fallback key (Services → Platform OAuth apps) — just Enable.
  let validationError: string | null = null;
  if (provider === 'openai' && !String(credentials.apiKey ?? '').trim()) {
    const plat = await getPlatformIntegrationConfig(pg, 'openai');
    if (!platformApiKeyConfigured(plat)) validationError = 'OpenAI API key is required (no platform key configured by admin)';
  } else {
    validationError = validateCredentials(provider, credentials);
  }
  if (validationError) {
    res.status(422).json({ error: validationError });
    return;
  }
  try {
    const configObj: Record<string, unknown> = { ...(body.config ?? {}) };
    for (const f of PROVIDER_FIELDS[provider as keyof typeof PROVIDER_FIELDS]) {
      if (!f.secret && credentials[f.key]) configObj[f.key] = credentials[f.key];
    }
    const { rows } = await pg.query<ConnectionRow>(
      `INSERT INTO workspace_integrations (account_id, workspace_id, provider, status, credentials, config, connected_by)
       VALUES ($1, $2, $3, 'connected', $4::jsonb, $5::jsonb, $6)
       ON CONFLICT (account_id, provider) DO UPDATE
         SET status = 'connected', credentials = $4::jsonb, config = $5::jsonb,
             workspace_id = $2, connected_by = $6, updated_at = NOW()
       RETURNING *`,
      [
        req.auth!.accountId,
        req.auth!.workspaceId ?? null,
        provider,
        JSON.stringify(encryptCredentials(credentials)),
        JSON.stringify(configObj),
        req.auth!.userId,
      ],
    );
    const conn = rows[0];
    const webhookUrl = webhookUrlFor(req, provider, conn.webhook_token);
    let webhookRegistration: { ok: boolean; message?: string } | undefined;
    if (provider === 'woocommerce') {
      webhookRegistration = await registerWooWebhooks(
        String(credentials.storeUrl ?? ''),
        String(credentials.consumerKey ?? ''),
        String(credentials.consumerSecret ?? ''),
        webhookUrl,
      );
    }
    res.status(201).json({
      connection: publicConnection(req, conn),
      webhookUrl,
      ...(webhookRegistration ? { webhookRegistration } : {}),
    });
  } catch (err) {
    logger.error({ err, provider }, 'Integration connect failed');
    res.status(500).json({ error: 'Failed to connect integration' });
  }
});

// POST /:provider/test-lead — simulate a lead-platform webhook for a
// connected lead provider. Creates a demo lead contact + follow-up task and
// stores the normalized event so admins can verify the pipeline end-to-end.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
integrationsRouter.post('/:provider/test-lead', async (req: AuthenticatedRequest, res: Response) => {
  if (!adminGate(req, res)) return;
  if (!(await planAllowsIntegrations(req, res))) return;
  const provider = String(req.params.provider);
  if (!isLeadProvider(provider)) {
    res.status(404).json({ error: `Unknown lead provider '${provider}'`, supported: LEAD_PROVIDERS });
    return;
  }
  const pg = req.app.locals.pg as Pool;
  try {
    const { rows } = await pg.query<{
      id: string; account_id: string; workspace_id: string | null; credentials: Record<string, unknown>; connected_by: string | null;
    }>(
      `SELECT id, account_id, workspace_id, credentials, connected_by FROM workspace_integrations
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid AND provider = $3 AND status = 'connected' LIMIT 1`,
      [req.auth!.accountId, req.auth!.workspaceId ?? null, provider],
    );
    const conn = rows[0];
    if (!conn) {
      res.status(422).json({ error: `Connect ${provider} first so the lead pipeline has a workspace connection.` });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const payload = buildTestLeadPayload(provider, {
      ...(typeof body.name === 'string' ? { name: body.name } : {}),
      ...(typeof body.email === 'string' ? { email: body.email } : {}),
      ...(typeof body.phone === 'string' ? { phone: body.phone } : {}),
      ...(typeof body.company === 'string' ? { company: body.company } : {}),
      ...(typeof body.message === 'string' ? { message: body.message } : {}),
    });
    const result = await ingestLeadWebhook(pg, {
      id: conn.id,
      account_id: conn.account_id,
      workspace_id: conn.workspace_id,
      credentials: decryptCredentials(conn.credentials ?? {}),
      connected_by: conn.connected_by,
    }, provider, payload);
    const first = result.results[0];
    if (!first) {
      res.status(422).json({ error: 'Test lead did not include an email or phone' });
      return;
    }
    res.status(201).json({
      ok: true,
      provider,
      contactId: first.contactId,
      taskId: first.taskId,
      eventId: first.eventId,
      lead: first.lead,
    });
  } catch (err) {
    logger.error({ err, provider }, 'Test lead ingestion failed');
    res.status(500).json({ error: 'Failed to ingest test lead' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
integrationsRouter.delete('/:provider', async (req: AuthenticatedRequest, res: Response) => {
  if (!adminGate(req, res)) return;
  const pg = req.app.locals.pg as Pool;
  try {
    await pg.query('DELETE FROM workspace_integrations WHERE account_id = $1 AND provider = $2', [
      req.auth!.accountId,
      String(req.params.provider),
    ]);
    res.json({ disconnected: true });
  } catch (err) {
    logger.error({ err }, 'Integration disconnect failed');
    res.status(500).json({ error: 'Failed to disconnect integration' });
  }
});

// GET /:provider/webhook — ensure a stable per-workspace webhook token
// exists for this provider and return the real URL (shown before connecting,
// so users never see a placeholder). The row stays 'pending' until Connect;
// inbound webhooks are ignored until status = 'connected'.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
integrationsRouter.get('/:provider/webhook', async (req: AuthenticatedRequest, res: Response) => {
  if (!adminGate(req, res)) return;
  if (!(await planAllowsIntegrations(req, res))) return;
  const provider = String(req.params.provider);
  if (!(INTEGRATION_PROVIDERS as readonly string[]).includes(provider)) {
    res.status(404).json({ error: `Unknown integration provider '${provider}'` });
    return;
  }
  const pg = req.app.locals.pg as Pool;
  try {
    await pg.query(
      `INSERT INTO workspace_integrations (account_id, workspace_id, provider, status, credentials, config, connected_by)
       VALUES ($1, $2, $3, 'pending', '{}'::jsonb, '{}'::jsonb, $4)
       ON CONFLICT (account_id, provider) DO NOTHING`,
      [req.auth!.accountId, req.auth!.workspaceId ?? null, provider, req.auth!.userId],
    );
    const { rows } = await pg.query<{ webhook_token: string }>(
      'SELECT webhook_token FROM workspace_integrations WHERE account_id = $1 AND provider = $2 LIMIT 1',
      [req.auth!.accountId, provider],
    );
    if (!rows[0]) {
      res.status(500).json({ error: 'Could not provision webhook endpoint' });
      return;
    }
    res.json({ webhookUrl: webhookUrlFor(req, provider, rows[0].webhook_token) });
  } catch (err) {
    logger.error({ err, provider }, 'Failed to provision webhook URL');
    res.status(500).json({ error: 'Failed to provision webhook URL' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
integrationsRouter.get('/:provider/events', async (req: AuthenticatedRequest, res: Response) => {
  if (!adminGate(req, res)) return;
  if (!(await planAllowsIntegrations(req, res))) return;
  const pg = req.app.locals.pg as Pool;
  try {
    const { rows } = await pg.query(
      `SELECT id, provider, payload, event_type, contact_id, created_at
       FROM integration_events
       WHERE account_id = $1 AND provider = $2
       ORDER BY created_at DESC LIMIT 20`,
      [req.auth!.accountId, String(req.params.provider).slice(0, 40)],
    );
    res.json({ events: rows });
  } catch (err) {
    logger.error({ err }, 'Failed to list integration events');
    res.status(500).json({ error: 'Failed to list events' });
  }
});

// ── Shared OAuth helpers (Slack / WordPress / Zoho) ───────────────────────

interface OAuthStatePayload {
  accountId: string;
  workspaceId: string | null;
  userId: string;
  provider: string;
  dataCenter?: string;
  exp?: number;
}

function signOAuthState(payload: OAuthStatePayload): string {
  return jwt.sign(payload, config.jwt.secret, { expiresIn: '10m' });
}

function verifyOAuthState(state: string): OAuthStatePayload | null {
  try {
    const p = jwt.verify(state, config.jwt.secret) as OAuthStatePayload;
    return p.accountId && p.provider ? p : null;
  } catch {
    return null;
  }
}

async function upsertConnection(
  pg: Pool,
  args: { accountId: string; workspaceId: string | null; provider: string; credentials: Record<string, unknown>; config: Record<string, unknown>; userId: string },
): Promise<ConnectionRow> {
  const { rows } = await pg.query<ConnectionRow>(
    `INSERT INTO workspace_integrations (account_id, workspace_id, provider, status, credentials, config, connected_by)
     VALUES ($1, $2, $3, 'connected', $4::jsonb, $5::jsonb, $6)
     ON CONFLICT (account_id, provider) DO UPDATE
       SET status = 'connected', credentials = $4::jsonb, config = $5::jsonb,
           workspace_id = $2, connected_by = $6, updated_at = NOW()
     RETURNING *`,
    [args.accountId, args.workspaceId, args.provider, JSON.stringify(encCreds(args.credentials)), JSON.stringify(args.config), args.userId],
  );
  return rows[0];
}

async function loadConnection(pg: Pool, accountId: string, provider: string): Promise<ConnectionRow | null> {
  const { rows } = await pg.query<ConnectionRow>(
    'SELECT * FROM workspace_integrations WHERE account_id = $1 AND provider = $2 LIMIT 1',
    [accountId, provider],
  );
  return rows[0] ?? null;
}

async function oneClickAuthorize(
  req: AuthenticatedRequest,
  res: Response,
  provider: string,
  build: (cfg: { oauthClientId: string }, state: string) => string,
): Promise<void> {
  if (!adminGate(req, res)) return;
  if (!(await planAllowsIntegrations(req, res))) return;
  const pg = req.app.locals.pg as Pool;
  const cfg = await getPlatformIntegrationConfig(pg, provider);
  if (cfg.active === false) {
    res.status(403).json({
      error: `${provider} one-click OAuth has been disabled by the platform admin in Services.`,
      code: 'OAUTH_DISABLED',
    });
    return;
  }
  if (!platformOauthConfigured(cfg)) {
    res.status(503).json({
      error: `One-click connect is not set up on this platform yet — a super admin registers the ${provider} app under Services → Platform OAuth apps.`,
      code: 'ONE_CLICK_NOT_CONFIGURED',
    });
    return;
  }
  const state = signOAuthState({
    accountId: req.auth!.accountId,
    workspaceId: req.auth!.workspaceId ?? null,
    userId: req.auth!.userId,
    provider,
  });
  res.json({ url: build({ oauthClientId: cfg.oauthClientId! }, state) });
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
integrationsRouter.post('/slack/authorize', async (req: AuthenticatedRequest, res: Response) => {
  const host = integrationHost(req);
  return oneClickAuthorize(req, res, 'slack', (cfg, state) =>
    buildSlackAuthorizeUrl(cfg.oauthClientId, `https://${host}/api/integrations/slack/callback`, state));
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
integrationsRouter.post('/wordpress/authorize', async (req: AuthenticatedRequest, res: Response) => {
  const host = integrationHost(req);
  return oneClickAuthorize(req, res, 'wordpress', (cfg, state) =>
    buildWordpressAuthorizeUrl(cfg.oauthClientId, `https://${host}/api/integrations/wordpress/callback`, state));
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
integrationsRouter.post('/zoho-crm/authorize', async (req: AuthenticatedRequest, res: Response) => {
  const host = integrationHost(req);
  const dc = String((req.body as { dataCenter?: string } | undefined)?.dataCenter ?? 'com').toLowerCase();
  // Re-sign per-request with dataCenter baked into state (oneClickAuthorize
  // signs generically, so do the Zoho variant inline).
  if (!adminGate(req, res)) return;
  if (!(await planAllowsIntegrations(req, res))) return;
  const pg = req.app.locals.pg as Pool;
  const cfg = await getPlatformIntegrationConfig(pg, 'zoho-crm');
  if (cfg.active === false) {
    res.status(403).json({ error: 'Zoho CRM one-click OAuth has been disabled by the platform admin in Services.', code: 'OAUTH_DISABLED' });
    return;
  }
  if (!platformOauthConfigured(cfg)) {
    res.status(503).json({ error: 'One-click connect is not set up on this platform yet — a super admin registers the zoho-crm app under Services → Platform OAuth apps.', code: 'ONE_CLICK_NOT_CONFIGURED' });
    return;
  }
  const state = signOAuthState({
    accountId: req.auth!.accountId, workspaceId: req.auth!.workspaceId ?? null, userId: req.auth!.userId, provider: 'zoho-crm', dataCenter: dc,
  });
  res.json({ url: buildZohoAuthorizeUrl(dc, cfg.oauthClientId!, `https://${host}/api/integrations/zoho-crm/callback`, state) });
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
integrationsRouter.get('/slack/callback', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const host = integrationHost(req);
  const finish = (suffix: string) => res.redirect(`https://${host}/#/integrations?${suffix}`); // skylos: ignore[SKY-D230] host is allowlisted by integrationHost(req)
  try {
    const { code, state } = req.query as Record<string, string | undefined>;
    const parsed = state ? verifyOAuthState(state) : null;
    if (!code || !parsed || parsed.provider !== 'slack') { finish('slack=error'); return; }
    const cfg = await getPlatformIntegrationConfig(pg, 'slack');
    if (!platformOauthConfigured(cfg)) { finish('slack=error'); return; }
    const form = new URLSearchParams({
      client_id: cfg.oauthClientId!, client_secret: cfg.oauthClientSecret!, code,
      redirect_uri: `https://${host}/api/integrations/slack/callback`,
    });
    const tokenRes = await fetch('https://slack.com/api/oauth.v2.access', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
      signal: AbortSignal.timeout(20_000),
    });
    const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
      ok?: boolean; access_token?: string;
      incoming_webhook?: { url?: string; channel?: string; channel_id?: string };
      team?: { id?: string; name?: string };
    };
    if (!tokenRes.ok || !tokenJson.ok || !tokenJson.access_token) { finish('slack=error'); return; }
    await upsertConnection(pg, {
      accountId: parsed.accountId, workspaceId: parsed.workspaceId, provider: 'slack',
      credentials: { accessToken: tokenJson.access_token, webhookUrl: tokenJson.incoming_webhook?.url ?? '' },
      config: { teamName: tokenJson.team?.name ?? '', teamId: tokenJson.team?.id ?? '', channel: tokenJson.incoming_webhook?.channel ?? '', channelId: tokenJson.incoming_webhook?.channel_id ?? '' },
      userId: parsed.userId,
    });
    finish('slack=connected');
  } catch (err) {
    logger.error({ err }, 'Slack OAuth callback failed');
    finish('slack=error');
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
integrationsRouter.post('/slack/test', async (req: AuthenticatedRequest, res: Response) => {
  if (!adminGate(req, res)) return;
  if (!(await planAllowsIntegrations(req, res))) return;
  const pg = req.app.locals.pg as Pool;
  const conn = await loadConnection(pg, req.auth!.accountId, 'slack');
  const creds = conn ? (decryptCredentials(conn.credentials ?? {}) as { webhookUrl?: string }) : {};
  if (!conn || !creds.webhookUrl) {
    res.status(404).json({ error: 'Slack is not connected for this workspace, or no incoming webhook was granted during install.' });
    return;
  }
  try {
    const r = await fetch(creds.webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'ConvoCX is connected to this Slack channel ✓ New conversation notifications will land here.' }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) throw new Error(`Slack webhook returned ${r.status}`);
    res.json({ ok: true, channel: (conn.config as { channel?: string })?.channel ?? '' });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Slack test message failed' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
integrationsRouter.get('/wordpress/callback', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const host = integrationHost(req);
  const finish = (suffix: string) => res.redirect(`https://${host}/#/integrations?${suffix}`); // skylos: ignore[SKY-D230] host is allowlisted by integrationHost(req)
  try {
    const { code, state } = req.query as Record<string, string | undefined>;
    const parsed = state ? verifyOAuthState(state) : null;
    if (!code || !parsed || parsed.provider !== 'wordpress') { finish('wordpress=error'); return; }
    const cfg = await getPlatformIntegrationConfig(pg, 'wordpress');
    if (!platformOauthConfigured(cfg)) { finish('wordpress=error'); return; }
    const form = new URLSearchParams({
      client_id: cfg.oauthClientId!, client_secret: cfg.oauthClientSecret!, code,
      grant_type: 'authorization_code', redirect_uri: `https://${host}/api/integrations/wordpress/callback`,
    });
    const tokenRes = await fetch('https://public-api.wordpress.com/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
      signal: AbortSignal.timeout(20_000),
    });
    const tokenJson = (await tokenRes.json().catch(() => ({}))) as { access_token?: string; blog_id?: number };
    if (!tokenRes.ok || !tokenJson.access_token) { finish('wordpress=error'); return; }
    let siteDomain = '';
    let siteId = tokenJson.blog_id ? String(tokenJson.blog_id) : '';
    try {
      const sitesRes = await fetch('https://public-api.wordpress.com/wpcom/v2/me/sites', {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
        signal: AbortSignal.timeout(15_000),
      });
      const sitesJson = (await sitesRes.json().catch(() => ({}))) as { sites?: Array<{ ID?: number; URL?: string }> };
      const first = sitesJson.sites?.[0];
      if (first) { siteId = siteId || String(first.ID ?? ''); siteDomain = first.URL ?? ''; }
    } catch { /* site details best-effort */ }
    await upsertConnection(pg, {
      accountId: parsed.accountId, workspaceId: parsed.workspaceId, provider: 'wordpress',
      credentials: { accessToken: tokenJson.access_token },
      config: { siteId, siteDomain },
      userId: parsed.userId,
    });
    finish('wordpress=connected');
  } catch (err) {
    logger.error({ err }, 'WordPress OAuth callback failed');
    finish('wordpress=error');
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
integrationsRouter.get('/zoho-crm/callback', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const host = integrationHost(req);
  const finish = (suffix: string) => res.redirect(`https://${host}/#/integrations?${suffix}`); // skylos: ignore[SKY-D230] host is allowlisted by integrationHost(req)
  try {
    const { code, state, location } = req.query as Record<string, string | undefined>;
    const parsed = state ? verifyOAuthState(state) : null;
    if (!code || !parsed || parsed.provider !== 'zoho-crm') { finish('zoho=error'); return; }
    const cfg = await getPlatformIntegrationConfig(pg, 'zoho-crm');
    if (!platformOauthConfigured(cfg)) { finish('zoho=error'); return; }
    const dc = (location && location in { com: 1, eu: 1, in: 1, au: 1, jp: 1, ca: 1, cn: 1, sa: 1 }) ? location : (parsed.dataCenter || 'com');
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: cfg.oauthClientId!, client_secret: cfg.oauthClientSecret!,
      redirect_uri: `https://${host}/api/integrations/zoho-crm/callback`,
      code,
    });
    const tokenRes = await fetch(`${zohoAccountsUrl(dc)}/oauth/v2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
      signal: AbortSignal.timeout(20_000),
    });
    const tokenJson = (await tokenRes.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; api_domain?: string };
    if (!tokenRes.ok || !tokenJson.access_token) { finish('zoho=error'); return; }
    await upsertConnection(pg, {
      accountId: parsed.accountId, workspaceId: parsed.workspaceId, provider: 'zoho-crm',
      credentials: { accessToken: tokenJson.access_token, refreshToken: tokenJson.refresh_token ?? '', apiDomain: tokenJson.api_domain ?? '' },
      config: { dataCenter: dc },
      userId: parsed.userId,
    });
    finish('zoho=connected');
  } catch (err) {
    logger.error({ err }, 'Zoho OAuth callback failed');
    finish('zoho=error');
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
integrationsRouter.post('/openai/test', async (req: AuthenticatedRequest, res: Response) => {
  if (!adminGate(req, res)) return;
  if (!(await planAllowsIntegrations(req, res))) return;
  const pg = req.app.locals.pg as Pool;
  const conn = await loadConnection(pg, req.auth!.accountId, 'openai');
  const fromWorkspace = conn ? (decryptCredentials(conn.credentials ?? {}) as { apiKey?: string }).apiKey : undefined;
  const platformCfg = await getPlatformIntegrationConfig(pg, 'openai').catch(() => ({} as { apiKey?: string; active?: boolean }));
  const apiKey = fromWorkspace || (platformApiKeyConfigured(platformCfg as { apiKey?: string; active?: boolean }) ? (platformCfg as { apiKey?: string }).apiKey : '') || '';
  if (!apiKey) {
    res.status(404).json({ error: 'No OpenAI API key configured for this workspace yet.' });
    return;
  }
  try {
    const r = await fetch('https://api.openai.com/v1/models', {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(15_000),
    });
    const j = (await r.json().catch(() => ({}))) as { data?: unknown[]; error?: { message?: string } };
    if (!r.ok) throw new Error(j.error?.message || `OpenAI returned ${r.status}`);
    res.json({ ok: true, models: Array.isArray(j.data) ? j.data.length : 0 });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'OpenAI test failed' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
integrationsRouter.post('/google-translate/translate', async (req: AuthenticatedRequest, res: Response) => {
  if (!(await planAllowsIntegrations(req, res))) return;
  const pg = req.app.locals.pg as Pool;
  const conn = await loadConnection(pg, req.auth!.accountId, 'google-translate');
  if (!conn) {
    res.status(404).json({ error: 'Google Translate is not enabled for this workspace — connect it in Integrations first.' });
    return;
  }
  const cfg = await getPlatformIntegrationConfig(pg, 'google-translate');
  if (cfg.active === false) {
    res.status(403).json({ error: 'Google Translate has been disabled by the platform admin in Services.', code: 'OAUTH_DISABLED' });
    return;
  }
  const apiKey = platformApiKeyConfigured(cfg) ? cfg.apiKey || '' : '';
  if (!apiKey) {
    res.status(503).json({ error: 'Google Translate is not configured on this platform yet (super admin API key missing).', code: 'TRANSLATE_NOT_CONFIGURED' });
    return;
  }
  const body = (req.body ?? {}) as { text?: string; target?: string; source?: string };
  const text = String(body.text ?? '').slice(0, 5000);
  if (!text) {
    res.status(422).json({ error: 'text is required' });
    return;
  }
  const target = String(body.target || (conn.config as { targetLanguage?: string })?.targetLanguage || 'en').slice(0, 10);
  try {
    const translated = await translateText(apiKey, text, target, body.source);
    res.json({ translatedText: translated, target });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Translation failed' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
integrationsRouter.post('/dialogflow/detect', async (req: AuthenticatedRequest, res: Response) => {
  if (!(await planAllowsIntegrations(req, res))) return;
  const pg = req.app.locals.pg as Pool;
  const conn = await loadConnection(pg, req.auth!.accountId, 'dialogflow');
  if (!conn) {
    res.status(404).json({ error: 'Dialogflow is not connected for this workspace.' });
    return;
  }
  const creds = decryptCredentials(conn.credentials ?? {}) as { projectId?: string; serviceAccountJson?: string; language?: string };
  const configLanguage = String((conn.config as { language?: string })?.language || creds.language || 'en');
  const body = (req.body ?? {}) as { text?: string; sessionId?: string; language?: string };
  const text = String(body.text ?? '').slice(0, 2000);
  if (!text || !creds.projectId || !creds.serviceAccountJson) {
    res.status(422).json({ error: 'text, projectId and service account are required' });
    return;
  }
  try {
    const sa = parseServiceAccountJson(creds.serviceAccountJson);
    const accessToken = await exchangeServiceAccountToken(sa);
    const sessionId = String(body.sessionId || `convocx-${req.auth!.userId}`).replace(/[^a-zA-Z0-9-_]/g, '-').slice(0, 100);
    const result = await detectDialogflowIntent(creds.projectId, sessionId, text, accessToken, String(body.language || configLanguage));
    res.json(result);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Dialogflow detect failed' });
  }
});

// ── Stripe Connect OAuth ──────────────────────────────────────────────────
// Super admin registers a Stripe Connect platform app (client id ca_... +
// secret) in Services; workspaces one-click connect read-only and ConvoCX
// auto-registers the webhook endpoint + stores its signing secret.

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
integrationsRouter.post('/stripe/authorize', async (req: AuthenticatedRequest, res: Response) => {
  const host = integrationHost(req);
  return oneClickAuthorize(req, res, 'stripe', (cfg, state) =>
    buildStripeConnectAuthorizeUrl(cfg.oauthClientId, `https://${host}/api/integrations/stripe/callback`, state));
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
integrationsRouter.get('/stripe/callback', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const host = integrationHost(req);
  const finish = (suffix: string) => res.redirect(`https://${host}/#/integrations?${suffix}`); // skylos: ignore[SKY-D230] host is allowlisted by integrationHost(req)
  try {
    const { code, state, error } = req.query as Record<string, string | undefined>;
    const parsed = state ? verifyOAuthState(state) : null;
    if (error || !code || !parsed || parsed.provider !== 'stripe') { finish('stripe=error'); return; }
    const cfg = await getPlatformIntegrationConfig(pg, 'stripe');
    if (!platformOauthConfigured(cfg)) { finish('stripe=error'); return; }
    const tokenRes = await fetch('https://connect.stripe.com/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_secret: cfg.oauthClientSecret!,
        code,
        grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
      access_token?: string; refresh_token?: string; stripe_user_id?: string; scope?: string;
      error_description?: string;
    };
    if (!tokenRes.ok || !tokenJson.access_token) {
      logger.warn({ status: tokenRes.status, err: tokenJson.error_description }, 'Stripe OAuth token exchange failed');
      finish('stripe=error');
      return;
    }
    let conn = await upsertConnection(pg, {
      accountId: parsed.accountId,
      workspaceId: parsed.workspaceId,
      provider: 'stripe',
      credentials: {
        accessToken: tokenJson.access_token,
        refreshToken: tokenJson.refresh_token ?? '',
        stripeUserId: tokenJson.stripe_user_id ?? '',
      },
      config: { stripeUserId: tokenJson.stripe_user_id ?? '', scope: tokenJson.scope ?? '' },
      userId: parsed.userId,
    });
    // Auto-register the workspace webhook endpoint with the new token and
    // store the returned whsec_ signing secret — zero manual setup.
    try {
      const webhookUrl = webhookUrlFor(req, 'stripe', conn.webhook_token);
      const form = new URLSearchParams();
      form.append('url', webhookUrl);
      form.append('description', 'ConvoCX workspace');
      for (const ev of [
        'checkout.session.completed', 'payment_intent.succeeded', 'charge.succeeded', 'charge.refunded',
        'invoice.paid', 'invoice.payment_failed', 'customer.subscription.created',
        'customer.subscription.updated', 'customer.subscription.deleted',
      ]) form.append('enabled_events[]', ev);
      const whRes = await fetch('https://api.stripe.com/v1/webhook_endpoints', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenJson.access_token}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form,
        signal: AbortSignal.timeout(20_000),
      });
      const whJson = (await whRes.json().catch(() => ({}))) as { id?: string; secret?: string; error?: { message?: string } };
      if (whRes.ok && whJson.id && whJson.secret) {
        conn = await upsertConnection(pg, {
          accountId: parsed.accountId,
          workspaceId: parsed.workspaceId,
          provider: 'stripe',
          credentials: {
            accessToken: tokenJson.access_token,
            refreshToken: tokenJson.refresh_token ?? '',
            stripeUserId: tokenJson.stripe_user_id ?? '',
            signingSecret: whJson.secret,
          },
          config: {
            stripeUserId: tokenJson.stripe_user_id ?? '',
            scope: tokenJson.scope ?? '',
            webhookEndpointId: whJson.id,
            webhookRegistered: true,
          },
          userId: parsed.userId,
        });
      } else {
        logger.warn({ status: whRes.status, err: whJson.error?.message }, 'Stripe auto webhook registration failed; URL remains available');
      }
    } catch (err) {
      logger.warn({ err }, 'Stripe auto webhook registration failed');
    }
    void conn;
    finish('stripe=connected');
  } catch (err) {
    logger.error({ err }, 'Stripe OAuth callback failed');
    finish('stripe=error');
  }
});

// ── Shopify one-click OAuth ───────────────────────────────────────────────
// The platform app itself is registered ONCE by the super admin (Shopify
// Partner dashboard → app → API credentials → platform_settings
// integration.shopify {oauthClientId, oauthClientSecret}). Each workspace
// then connects its own store; tokens stay per-workspace.

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
integrationsRouter.post('/shopify/authorize', async (req: AuthenticatedRequest, res: Response) => {
  if (!adminGate(req, res)) return;
  if (!(await planAllowsIntegrations(req, res))) return;
  const pg = req.app.locals.pg as Pool;
  const shop = String((req.body as { shop?: string } | undefined)?.shop ?? '').trim().toLowerCase();
  if (!SHOP_RE.test(shop)) {
    res.status(422).json({ error: 'Enter your store domain like my-shop.myshopify.com' });
    return;
  }
  const cfg = await getPlatformIntegrationConfig(pg, 'shopify');
  if (cfg.active === false) {
    res.status(403).json({
      error: 'Shopify one-click OAuth has been disabled by the platform admin in Services.',
      code: 'OAUTH_DISABLED',
    });
    return;
  }
  if (!shopifyOauthConfigured(cfg)) {
    res.status(503).json({
      error: 'One-click Shopify connect is not set up on this platform yet — connect with an Admin API access token instead (Shopify admin → Settings → Apps → Develop apps).',
      code: 'ONE_CLICK_NOT_CONFIGURED',
    });
    return;
  }
  const state = jwt.sign(
    { accountId: req.auth!.accountId, workspaceId: req.auth!.workspaceId ?? null, userId: req.auth!.userId, shop } satisfies Omit<ShopifyState, 'exp'>,
    config.jwt.secret,
    { expiresIn: '10m' },
  );
  const host = integrationHost(req);
  const redirectUri = `https://${host}/api/integrations/shopify/callback`;
  const url = `https://${shop}/admin/oauth/authorize?client_id=${encodeURIComponent(cfg.oauthClientId!)}&scope=${encodeURIComponent(SHOPIFY_SCOPES)}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(state)}`;
  res.json({ url, shop });
});

// ── WooCommerce one-click ─────────────────────────────────────────────────
// No platform registration needed: every WooCommerce store ships the
// /wc-auth/v1/authorize approval endpoint. The store owner approves ConvoCX
// inside their own WP admin; WooCommerce then POSTs the generated key pair
// server-to-server to our callback (user_id carries our signed state JWT).

interface WooState {
  accountId: string;
  workspaceId: string | null;
  userId: string;
  storeUrl: string;
  exp?: number;
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
integrationsRouter.post('/woocommerce/authorize', async (req: AuthenticatedRequest, res: Response) => {
  if (!adminGate(req, res)) return;
  if (!(await planAllowsIntegrations(req, res))) return;
  const storeUrl = normalizeStoreUrl(String((req.body as { storeUrl?: string } | undefined)?.storeUrl ?? ''));
  if (!storeUrl) {
    res.status(422).json({ error: 'Enter a valid store URL like https://your-shop.com' });
    return;
  }
  const state = jwt.sign(
    { accountId: req.auth!.accountId, workspaceId: req.auth!.workspaceId ?? null, userId: req.auth!.userId, storeUrl } satisfies Omit<WooState, 'exp'>,
    config.jwt.secret,
    { expiresIn: '30m' },
  );
  const host = integrationHost(req);
  const url = buildWooAuthorizeUrl(storeUrl, {
    state,
    returnUrl: `https://${host}/#/integrations?woocommerce=connected`,
    callbackUrl: `https://${host}/api/integrations/woocommerce/callback`,
  });
  res.json({ url, storeUrl });
});

// WooCommerce POSTs the generated keys here (server-to-server, no Bearer);
// the signed state in user_id is the authz. MUST answer 200 on success —
// WooCommerce deletes the new key if the callback does not.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
integrationsRouter.post('/woocommerce/callback', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const body = (req.body ?? {}) as { consumer_key?: string; consumer_secret?: string; user_id?: string; key_permissions?: string };
  try {
    if (!body.consumer_key || !body.consumer_secret || !body.user_id) {
      res.status(400).json({ error: 'Missing key material' });
      return;
    }
    let parsed: WooState;
    try {
      parsed = jwt.verify(body.user_id, config.jwt.secret) as WooState;
    } catch {
      res.status(400).json({ error: 'Invalid or expired state' });
      return;
    }
    const storeUrl = normalizeStoreUrl(String(parsed.storeUrl ?? ''));
    if (!storeUrl) { res.status(400).json({ error: 'Invalid store URL in state' }); return; }
    const credentials = { storeUrl, consumerKey: body.consumer_key, consumerSecret: body.consumer_secret };
    const { rows } = await pg.query<ConnectionRow>(
      `INSERT INTO workspace_integrations (account_id, workspace_id, provider, status, credentials, config, connected_by)
       VALUES ($1, $2, 'woocommerce', 'connected', $3::jsonb, $4::jsonb, $5)
       ON CONFLICT (account_id, provider) DO UPDATE
         SET status = 'connected', credentials = $3::jsonb, config = $4::jsonb,
             workspace_id = $2, connected_by = $5, updated_at = NOW()
       RETURNING *`,
      [
        parsed.accountId,
        parsed.workspaceId,
        JSON.stringify(encryptCredentials(credentials)),
        JSON.stringify({ storeUrl }),
        parsed.userId,
      ],
    );
    const callbackUrl = webhookUrlFor(req, 'woocommerce', rows[0].webhook_token);
    await registerWooWebhooks(storeUrl, body.consumer_key, body.consumer_secret, callbackUrl)
      .catch((err) => { logger.warn({ err }, 'Woo webhook registration after one-click failed'); return { ok: false }; });
    res.json({ ok: true });
  } catch (err) {
    logger.error({ err }, 'WooCommerce one-click callback failed');
    res.status(500).json({ error: 'Failed to store WooCommerce keys' });
  }
});

// Shopify redirects the browser here — no Bearer header survives that hop, so
// the signed state JWT is the authz (same pattern as Meta OAuth callbacks).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
integrationsRouter.get('/shopify/callback', async (req: AuthenticatedRequest, res: Response) => {
  const pg = req.app.locals.pg as Pool;
  const host = integrationHost(req);
  const finish = (suffix: string) => res.redirect(`https://${host}/#/integrations?${suffix}`); // skylos: ignore[SKY-D230] host is allowlisted by integrationHost(req)
  try {
    const { code, shop, state } = req.query as Record<string, string | undefined>;
    if (!code || !shop || !state || !SHOP_RE.test(shop)) {
      finish('shopify=error&reason=missing_params');
      return;
    }
    const cfg = await getPlatformIntegrationConfig(pg, 'shopify');
    if (!shopifyOauthConfigured(cfg)) {
      finish('shopify=error&reason=not_configured');
      return;
    }
    let parsed: ShopifyState;
    try {
      parsed = jwt.verify(state, config.jwt.secret) as ShopifyState;
    } catch {
      finish('shopify=error&reason=invalid_state');
      return;
    }
    if (parsed.shop !== shop) {
      finish('shopify=error&reason=shop_mismatch');
      return;
    }
    const { verifyShopifyCallbackHmac } = await import('../services/integrations');
    const queryFlat: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.query)) {
      if (typeof v === 'string') queryFlat[k] = v;
    }
    if (!verifyShopifyCallbackHmac(queryFlat, cfg.oauthClientSecret!)) {
      finish('shopify=error&reason=hmac');
      return;
    }
    const tokenRes = await fetch(`https://${shop}/admin/oauth/access_token`, { // skylos: ignore[SKY-D216] shop passed anchored SHOP_RE (*.myshopify.com) and state-shop match
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: cfg.oauthClientId, client_secret: cfg.oauthClientSecret, code }),
      signal: AbortSignal.timeout(20_000),
    });
    const tokenJson = (await tokenRes.json().catch(() => ({}))) as { access_token?: string; error?: string };
    if (!tokenRes.ok || !tokenJson.access_token) {
      logger.warn({ shop }, 'Shopify token exchange failed');
      finish('shopify=error&reason=token_exchange');
      return;
    }
    const accessToken = tokenJson.access_token;
    const { rows } = await pg.query<ConnectionRow>(
      `INSERT INTO workspace_integrations (account_id, workspace_id, provider, status, credentials, config, connected_by)
       VALUES ($1, $2, 'shopify', 'connected', $3::jsonb, $4::jsonb, $5)
       ON CONFLICT (account_id, provider) DO UPDATE
         SET status = 'connected', credentials = $3::jsonb, config = $4::jsonb,
             workspace_id = $2, connected_by = $5, updated_at = NOW()
       RETURNING *`,
      [
        parsed.accountId,
        parsed.workspaceId,
        JSON.stringify(encryptCredentials({ accessToken, storeDomain: shop })),
        JSON.stringify({ storeDomain: shop, providerAccountId: shop }),
        parsed.userId,
      ],
    );
    // Best-effort: register order webhooks pointing at this workspace's URL.
    const callbackUrl = webhookUrlFor(req, 'shopify', rows[0].webhook_token);
    for (const topic of ['orders/create', 'orders/updated', 'refunds/create']) {
      try {
        await fetch(`https://${shop}/admin/api/2024-10/webhooks.json`, { // skylos: ignore[SKY-D216] shop passed anchored SHOP_RE (*.myshopify.com) and state-shop match
          method: 'POST',
          headers: { 'X-Shopify-Access-Token': accessToken, 'Content-Type': 'application/json' },
          body: JSON.stringify({ webhook: { topic, address: callbackUrl, format: 'json' } }),
          signal: AbortSignal.timeout(15_000),
        });
      } catch { /* webhooks can be added later from the dialog URL */ }
    }
    finish('shopify=connected');
  } catch (err) {
    logger.error({ err }, 'Shopify OAuth callback failed');
    finish('shopify=error&reason=callback');
  }
});
