/**
 * Per-workspace integration connections (Shopify, WooCommerce, Paystack,
 * Flutterwave, Monnify, custom webhooks).
 *
 * Model:
 *  - ONE platform-level OAuth app per provider, owned by the super admin in
 *    platform_settings (`integration.<provider>` oauthClientId/Secret) —
 *    registered ONCE in the provider's developer portal.
 *  - Each workspace then one-click connects its own store/account; the
 *    resulting per-workspace token is stored encrypted against the workspace
 *    (workspace_integrations), never shared across tenants.
 *  - Where a provider has no merchant OAuth (Paystack/Flutterwave/Monnify
 *    secret keys, self-hosted WooCommerce API keys), the workspace pastes its
 *    own credentials — still per-workspace, still encrypted, and ConvoCX
 *    registers the webhook for them where the provider API allows (Woo).
 *  - Inbound events arrive at /api/webhooks/integrations/<provider>/<token>
 *    (token = this connection's unguessable webhook_token), are signature-
 *    verified where the provider signs, and the customer is matched/created
 *    as a ConvoCX contact by email/phone — the same record the inbox uses.
 */
import type { Pool } from 'pg';
import crypto from 'crypto';
import { logger } from '../config/logger';

export const INTEGRATION_PROVIDERS = [
  'woocommerce', 'shopify', 'paystack', 'flutterwave', 'monnify', 'bachs', 'paddle', 'custom',
  'slack', 'wordpress', 'zoho-crm', 'stripe', 'openai', 'google-translate', 'dialogflow', 'realtimekit',
  'facebook-leads', 'instagram-leads', 'linkedin-leads', 'google-ads', 'tiktok-leads', 'webhook-leads',
] as const;
export type IntegrationProvider = (typeof INTEGRATION_PROVIDERS)[number];

export interface ProviderFieldDef {
  key: string;
  label: string;
  secret?: boolean;
  required?: boolean;
}

export const PROVIDER_FIELDS: Record<IntegrationProvider, ProviderFieldDef[]> = {
  woocommerce: [
    { key: 'storeUrl', label: 'Store URL', required: true },
    { key: 'consumerKey', label: 'Consumer key', required: true },
    { key: 'consumerSecret', label: 'Consumer secret', secret: true, required: true },
  ],
  shopify: [
    { key: 'storeDomain', label: 'Store domain (xxx.myshopify.com)', required: true },
    { key: 'accessToken', label: 'Admin API access token', secret: true, required: true },
  ],
  paystack: [
    { key: 'signingSecret', label: 'Webhook signing secret (whsec_… — recommended)', secret: true },
    { key: 'secretKey', label: 'Secret key (legacy x-paystack-signature verification, optional)', secret: true },
  ],
  flutterwave: [{ key: 'secretHash', label: 'Secret hash (optional — enables signature verification)', secret: true }],
  monnify: [
    { key: 'apiKey', label: 'API key (optional)', },
    { key: 'contractCode', label: 'Contract code (optional)', },
  ],
  bachs: [
    { key: 'signingSecret', label: 'Bachs webhook signing secret (optional — verifies X-Bachs-Signature)', secret: true },
  ],
  paddle: [
    { key: 'signingSecret', label: 'Paddle notification secret key (optional — verifies Paddle-Signature)', secret: true },
  ],
  custom: [{ key: 'secret', label: 'Shared secret (optional)', secret: true }],
  slack: [],
  wordpress: [],
  stripe: [{ key: 'signingSecret', label: 'Webhook signing secret (whsec_… — optional, for signature verification)', secret: true }],
  'zoho-crm': [{ key: 'dataCenter', label: 'Zoho data centre (com = US, eu, in, au…)' }],
  openai: [{ key: 'apiKey', label: 'OpenAI API key', secret: true, required: true }],
  'google-translate': [{ key: 'targetLanguage', label: 'Default target language (e.g. en, yo, ig, ha)' }],
  dialogflow: [
    { key: 'projectId', label: 'Dialogflow project ID', required: true },
    { key: 'serviceAccountJson', label: 'Service account JSON (one-line paste)', secret: true, required: true },
    { key: 'language', label: 'Language code (default en)' },
  ],
  realtimekit: [],
  'facebook-leads': [
    { key: 'pageAccessToken', label: 'Page access token (optional — fetches full lead details from Facebook)', secret: true },
    { key: 'verifyToken', label: 'Webhook verify token (optional — defaults to the Meta webhook verify token)', secret: true },
  ],
  'instagram-leads': [
    { key: 'pageAccessToken', label: 'Page access token (optional — fetches full lead details)', secret: true },
    { key: 'verifyToken', label: 'Webhook verify token (optional)' , secret: true },
  ],
  'linkedin-leads': [{ key: 'webhookSecret', label: 'LinkedIn webhook secret (optional)', secret: true }],
  'google-ads': [{ key: 'webhookKey', label: 'Google Ads webhook key (optional)', secret: true }],
  'tiktok-leads': [{ key: 'secret', label: 'TikTok webhook secret (optional)', secret: true }],
  'webhook-leads': [{ key: 'secret', label: 'Shared secret (optional)', secret: true }],
};

/** Validate a connect payload; returns an error string or null. */
export function validateCredentials(provider: string, credentials: Record<string, unknown>): string | null {
  const defs = PROVIDER_FIELDS[provider as IntegrationProvider];
  if (!defs) return `Unknown integration provider '${provider}'`;
  for (const f of defs) {
    if (f.required && !String(credentials[f.key] ?? '').trim()) {
      return `${f.label} is required to connect ${provider}`;
    }
  }
  if (provider === 'woocommerce' && !normalizeStoreUrl(String(credentials.storeUrl ?? ''))) {
    return 'Store URL must be a valid public http(s) URL';
  }
  if (provider === 'shopify' && !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(String(credentials.storeDomain ?? '').trim())) {
    return 'Store domain must be a valid <store>.myshopify.com hostname';
  }
  return null;
}

export interface PlatformIntegrationConfig {
  oauthClientId?: string;
  oauthClientSecret?: string;
  apiKey?: string;
  active?: boolean;
}

/** Super-admin-owned platform OAuth app config (integration.<provider>). */
const PLATFORM_ENV_MAP: Record<string, { id?: string; secret?: string; apiKey?: string }> = {
  shopify: { id: 'SHOPIFY_CLIENT_ID', secret: 'SHOPIFY_CLIENT_SECRET' },
  slack: { id: 'SLACK_CLIENT_ID', secret: 'SLACK_CLIENT_SECRET' },
  wordpress: { id: 'WORDPRESS_CLIENT_ID', secret: 'WORDPRESS_CLIENT_SECRET' },
  'zoho-crm': { id: 'ZOHO_CLIENT_ID', secret: 'ZOHO_CLIENT_SECRET' },
  stripe: { id: 'STRIPE_CLIENT_ID', secret: 'STRIPE_CLIENT_SECRET' },
  'google-translate': { apiKey: 'GOOGLE_TRANSLATE_API_KEY' },
  openai: { apiKey: 'OPENAI_API_KEY' },
};

/**
 * Platform app config resolution: DB settings (set via Services UI) win,
 * env vars are the fallback — same precedence as channel OAuth settings.
 * This is the "stored in env" surface: UI saves land in platform_settings
 * (persistent, deploy-proof, no server file edits or restarts needed);
 * ops can equivalently set the env names and skip the UI entirely.
 */
export async function getPlatformIntegrationConfig(
  pg: Pool,
  provider: string,
): Promise<PlatformIntegrationConfig> {
  let db: PlatformIntegrationConfig = {};
  try {
    const { rows } = await pg.query<{ value: unknown }>(
      'SELECT value FROM platform_settings WHERE key = $1 LIMIT 1',
      [`integration.${provider}`],
    );
    let v: unknown = rows[0]?.value;
    if (typeof v === 'string') {
      try { v = JSON.parse(v); } catch { v = null; }
    }
    if (v && typeof v === 'object') db = v as PlatformIntegrationConfig;
  } catch {
    db = {};
  }
  const envMap = PLATFORM_ENV_MAP[provider];
  if (!envMap) return db;
  return {
    oauthClientId: db.oauthClientId || (envMap.id ? process.env[envMap.id] : undefined),
    oauthClientSecret: db.oauthClientSecret || (envMap.secret ? process.env[envMap.secret] : undefined),
    apiKey: db.apiKey || (envMap.apiKey ? process.env[envMap.apiKey] : undefined),
    active: db.active,
  };
}

/**
 * Super-admin activation: an explicit `active: false` on the platform app
 * disables workspace connects even when credentials exist (env or DB).
 * Missing rows / fields stay enabled for backward compatibility.
 */
export function platformIntegrationActive(cfg: PlatformIntegrationConfig): boolean {
  return cfg.active !== false;
}

export function platformApiKeyConfigured(cfg: PlatformIntegrationConfig): boolean {
  return Boolean(cfg.apiKey) && platformIntegrationActive(cfg);
}

export function shopifyOauthConfigured(cfg: PlatformIntegrationConfig): boolean {
  return Boolean(cfg.oauthClientId && cfg.oauthClientSecret) && platformIntegrationActive(cfg);
}

/** Generic platform OAuth app presence (Slack/WordPress/Zoho/Stripe share the fields). */
export function platformOauthConfigured(cfg: PlatformIntegrationConfig): boolean {
  return Boolean(cfg.oauthClientId && cfg.oauthClientSecret) && platformIntegrationActive(cfg);
}

// ── One-click authorize URL builders ──────────────────────────────────────

export function buildStripeConnectAuthorizeUrl(clientId: string, redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    scope: 'read_only',
    redirect_uri: redirectUri,
    state,
  });
  return `https://connect.stripe.com/oauth/authorize?${params.toString()}`;
}

export function buildSlackAuthorizeUrl(clientId: string, redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    scope: 'chat:write,incoming-webhook',
    client_id: clientId,
    redirect_uri: redirectUri,
    state,
  });
  return `https://slack.com/oauth/v2/authorize?${params.toString()}`;
}

export function buildWordpressAuthorizeUrl(clientId: string, redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    state,
  });
  return `https://public-api.wordpress.com/oauth2/authorize?${params.toString()}`;
}

export const ZOHO_ACCOUNTS_URLS: Record<string, string> = {
  com: 'https://accounts.zoho.com',
  eu: 'https://accounts.zoho.eu',
  in: 'https://accounts.zoho.in',
  au: 'https://accounts.zoho.com.au',
  jp: 'https://accounts.zoho.jp',
  ca: 'https://accounts.zohocloud.ca',
  cn: 'https://accounts.zoho.com.cn',
  sa: 'https://accounts.zoho.sa',
};

export function zohoAccountsUrl(dataCenter: string): string {
  return ZOHO_ACCOUNTS_URLS[dataCenter] ?? ZOHO_ACCOUNTS_URLS.com;
}

export function buildZohoAuthorizeUrl(
  dataCenter: string,
  clientId: string,
  redirectUri: string,
  state: string,
): string {
  const params = new URLSearchParams({
    scope: 'ZohoCRM.modules.READ,ZohoCRM.users.READ',
    client_id: clientId,
    response_type: 'code',
    access_type: 'offline',
    prompt: 'consent',
    redirect_uri: redirectUri,
    state,
  });
  return `${zohoAccountsUrl(dataCenter)}/oauth/v2/auth?${params.toString()}`;
}

/** Stripe webhook signature: `t=<unix>,v1=<hex>[,v1=…]`, HMAC-SHA256(secret, `${t}.${rawBody}`), 300s tolerance. */
export function verifyStripeSignature(
  rawBody: string,
  header: string | undefined,
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  if (!header || !secret) return false;
  let t: number | null = null;
  const sigs: string[] = [];
  for (const part of header.split(',')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    const key = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    if (key === 't') {
      if (t !== null || !/^[0-9]+$/.test(value)) return false;
      t = Number(value);
    } else if (key === 'v1') {
      sigs.push(value);
    }
  }
  if (t === null || sigs.length === 0) return false;
  if (Math.abs(nowSeconds - t) > 300) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.`).update(rawBody).digest('hex');
  return sigs.some((s) => safeEqual(expected, s));
}

// ── Customer extraction (identity linking) ────────────────────────────────

export interface ExtractedCustomer {
  email?: string;
  phone?: string;
  name?: string;
  /** Provider-side stable id/reference for this event (order/payment ref). */
  externalRef?: string;
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/**
 * Pull the customer identity out of the common provider payload shapes so an
 * integration event lands on the SAME ConvoCX contact record the inbox uses:
 *  - Paystack:     {event, data:{customer:{email,phone}, reference}}
 *  - Shopify:     order {email, customer:{email,phone,first_name,last_name}, billing_address:{phone}, id, name}
 *  - WooCommerce: order {billing:{email,phone,first_name,last_name}, id}
 *  - Flutterwave: {event, data:{customer:{email,phone_number}, flw_ref, tx_ref}}
 *  - generic:     {customer|contact|visitor:{email,phone,name}, email, phone}
 */
export function extractCustomer(provider: string, payload: unknown): ExtractedCustomer {
  const root = obj(payload);
  // Monnify puts the transaction under eventData; Bachs/Paddle/Flutterwave
  // use data; Stripe nests data.object. Merge all known envelopes without
  // letting an empty object overwrite a real field.
  const eventData = obj(root.eventData);
  const data = { ...obj(root.data), ...eventData };
  const notification = obj(root.notification);
  const customer = obj(root.customer);
  const billing = obj(root.billing);
  const shipping = obj(root.shipping);
  const dataObject = obj(data.object);
  const contactLike = {
    ...customer,
    ...obj(root.customer_details),
    ...obj(data.customer),
    ...obj(data.customer_details),
    ...obj(dataObject.customer_details),
    ...(typeof dataObject.customer === 'object' ? obj(dataObject.customer) : {}),
    ...obj(dataObject.billing_details),
    ...obj(dataObject.shipping),
    ...obj(data.billing),
    ...obj(billing),
    ...obj(shipping),
    ...obj(root.contact),
    ...obj(root.visitor),
    ...obj(dataObject.metadata),
    ...obj(data.metadata),
    ...obj(root.metadata),
  };

  const email =
    str(contactLike.email) ?? str(data.email) ?? str(root.email) ?? str(billing.email) ?? str(shipping.email) ??
    str(data.customer_email) ?? str(data.email_address) ?? str(dataObject.customer_email) ?? str(dataObject.email) ??
    str(obj(data.customer_details).email) ?? str(obj(root.data).customer_email);
  const phone =
    str(contactLike.phone) ?? str(contactLike.phone_number) ?? str(data.phone) ?? str(root.phone) ??
    str(data.phone_number) ?? str(billing.phone) ?? str(obj(billing_addressOf(root)).phone) ??
    str(obj(dataObject.billing_details).phone);
  const first = str(contactLike.first_name) ?? str(billing.first_name);
  const last = str(contactLike.last_name) ?? str(billing.last_name);
  const name =
    str(contactLike.name) ??
    str(contactLike.full_name) ??
    ([first, last].filter(Boolean).join(' ') || undefined) ??
    str(root.name) ?? str(data.name);
  const idStr = (v: unknown): string | undefined =>
    typeof v === 'number' && Number.isFinite(v) ? String(v) : str(v);
  const externalRef =
    str(data.reference) ?? str(data.tx_ref) ?? str(data.flw_ref) ?? str(data.transactionReference) ??
    str(data.paymentReference) ?? str(data.id) ?? str(dataObject.id) ??
    str(root.id) ?? idStr(root.id) ?? idStr(data.id);
  void notification;
  void provider;
  return {
    ...(email ? { email: email.toLowerCase() } : {}),
    ...(phone ? { phone } : {}),
    ...(name ? { name } : {}),
    ...(externalRef ? { externalRef } : {}),
  };
}

function billing_addressOf(root: Record<string, unknown>): Record<string, unknown> {
  return obj(root.billing_address);
}

function normalizePhone(phone: string): string {
  return phone.replace(/[^\d+]/g, '');
}

/**
 * Match an extracted customer to an existing contact in this workspace
 * (by email, then phone) or create one. Also records a contact_identity for
 * the provider reference. Returns contact id or null when no identity at all.
 */
export async function matchOrCreateContact(
  pg: Pool,
  ctx: { accountId: string; workspaceId: string | null; provider: string; customer: ExtractedCustomer },
): Promise<string | null> {
  const { accountId, workspaceId, provider, customer } = ctx;
  const email = customer.email?.toLowerCase();
  const phoneDigits = customer.phone ? normalizePhone(customer.phone).replace(/\D/g, '') : undefined;
  const phone = customer.phone ? normalizePhone(customer.phone) : undefined;
  if (!email && !phoneDigits) return null;
  try {
    // Match by email OR normalized phone digits. Guard each predicate with
    // an explicit NULL check so a payload with only an email can never
    // match a contact whose phone column is empty ('' = '' would collide).
    const found = await pg.query<{ id: string; name: string | null }>(
      `SELECT id, name FROM contacts
       WHERE account_id = $1 AND (
         ($2::text IS NOT NULL AND LOWER(email) = LOWER($2::text)) OR
         ($3::text IS NOT NULL AND regexp_replace(COALESCE(phone, ''), '\\D', '', 'g') = $3::text)
       )
       ORDER BY created_at ASC LIMIT 1`,
      [accountId, email ?? null, phoneDigits ?? null],
    );
    let contactId = found.rows[0]?.id;
    if (!contactId) {
      const ins = await pg.query<{ id: string }>(
        `INSERT INTO contacts (account_id, workspace_id, name, email, phone)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [accountId, workspaceId, customer.name?.slice(0, 255) ?? null, email ?? null, phone ?? null],
      );
      contactId = ins.rows[0].id;
    } else if (customer.name && !found.rows[0].name) {
      await pg.query('UPDATE contacts SET name = $2, updated_at = NOW() WHERE id = $1', [contactId, customer.name.slice(0, 255)]);
    }
    if (contactId && customer.externalRef) {
      await pg.query(
        `INSERT INTO contact_identities (contact_id, channel_id, source_id, provider)
         VALUES ($1, NULL, $2, $3) ON CONFLICT DO NOTHING`,
        [contactId, `${provider}:${customer.externalRef}`.slice(0, 255), provider],
      ).catch(() => undefined);
    }
    return contactId ?? null;
  } catch (err) {
    logger.warn({ err, provider }, 'Integration contact match failed');
    return null;
  }
}

// ── Signatures ────────────────────────────────────────────────────────────

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

/** Paystack: hex HMAC-SHA512 of the raw body with the secret key. */
export function verifyPaystackSignature(rawBody: string, signature: string | undefined, secretKey: string): boolean {
  if (!signature) return false;
  const expected = crypto.createHmac('sha512', secretKey).update(rawBody).digest('hex');
  return safeEqual(expected, signature);
}

/**
 * Paystack's NEW signature scheme (2026 dashboard): header
 * `Paystack-Signature: t=<unix>,v1=<keyid>:<hex>[,v1=…]` where hex is
 * HMAC-SHA512(signingSecret incl. the `whsec_` prefix, `<t>.<rawBody>`).
 * Reject timestamps >300s skewed (replay), check EVERY v1 (rotation window).
 */
export function verifyPaystackSignedHeader(
  rawBody: string,
  header: string | undefined,
  signingSecret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  if (!header || !signingSecret) return false;
  let t: number | null = null;
  const sigs: string[] = [];
  for (const part of header.split(',')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    const key = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    if (key === 't') {
      if (t !== null || !/^[0-9]+$/.test(value)) return false;
      t = Number(value);
    } else if (key === 'v1') {
      const j = value.indexOf(':');
      if (j !== -1) sigs.push(value.slice(j + 1));
    }
  }
  if (t === null || sigs.length === 0) return false;
  if (Math.abs(nowSeconds - t) > 300) return false;
  const expected = crypto.createHmac('sha512', signingSecret).update(`${t}.`).update(rawBody).digest('hex');
  return sigs.some((s) => safeEqual(expected, s));
}

/** Shopify: base64 HMAC-SHA256 of the raw body with the app shared secret. */
export function verifyShopifySignature(rawBody: string, signature: string | undefined, secret: string): boolean {
  if (!signature) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('base64');
  return safeEqual(expected, signature);
}

/** WooCommerce: base64 HMAC-SHA256 of the raw body with the consumer secret. */
export function verifyWooSignature(rawBody: string, signature: string | undefined, secret: string): boolean {
  if (!signature) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('base64');
  return safeEqual(expected, signature);
}

/**
 * Bachs webhook signature verification.
 * Docs: `X-Bachs-Signature` = hex HMAC-SHA256(secret, `${timestamp}.${rawBody}`)
 * with `X-Bachs-Timestamp` (unix seconds); V2 header
 * `X-Bachs-Signature-V2: t=…,v1=…[,v1=…]` (rotation window, accept any v1).
 * Reject timestamps >300s skewed (replay protection).
 */
export function verifyBachsSignature(
  rawBody: string,
  headers: { timestamp?: string; signature?: string; signatureV2?: string },
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  if (!secret) return false;
  const v2 = headers.signatureV2?.trim();
  if (v2) {
    let ts: number | null = null;
    const sigs: string[] = [];
    for (const part of v2.split(',')) {
      const i = part.indexOf('=');
      if (i === -1) continue;
      const key = part.slice(0, i).trim();
      const value = part.slice(i + 1).trim();
      if (key === 't') {
        if (ts !== null || !/^[0-9]+$/.test(value)) return false;
        ts = Number(value);
      } else if (key === 'v1') {
        if (value) sigs.push(value);
      }
    }
    if (ts === null || sigs.length === 0) return false;
    if (Math.abs(nowSeconds - ts) > 300) return false;
    const expected = crypto.createHmac('sha256', secret).update(`${ts}.`).update(rawBody).digest('hex');
    return sigs.some((s) => safeEqual(expected, s));
  }
  const tsRaw = headers.timestamp?.trim() ?? '';
  const sig = headers.signature?.trim() ?? '';
  if (!/^[0-9]+$/.test(tsRaw) || !sig) return false;
  const ts = Number(tsRaw);
  if (Math.abs(nowSeconds - ts) > 300) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${ts}.`).update(rawBody).digest('hex');
  return safeEqual(expected, sig);
}

/**
 * Paddle Billing webhook verification: `Paddle-Signature: ts=<unix>;h1=<hex>`
 * HMAC-SHA256(secret, `${ts}:${rawBody}`), accept any h1, 5s default tol.
 */
export function verifyPaddleSignature(
  rawBody: string,
  header: string | undefined,
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
  toleranceSeconds = 5,
): boolean {
  if (!header || !secret) return false;
  let ts: number | null = null;
  const sigs: string[] = [];
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    const key = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    if (key === 'ts') {
      if (ts !== null || !/^[0-9]+$/.test(value)) return false;
      ts = Number(value);
    } else if (key === 'h1') {
      if (value) sigs.push(value);
    }
  }
  if (ts === null || sigs.length === 0) return false;
  if (Math.abs(nowSeconds - ts) > toleranceSeconds) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${ts}:`).update(rawBody).digest('hex');
  return sigs.some((s) => safeEqual(expected, s));
}

/** Shopify OAuth callback query HMAC (sorted query string, app secret). */
export function verifyShopifyCallbackHmac(query: Record<string, string>, secret: string): boolean {
  const hmac = query.hmac;
  if (!hmac) return false;
  const message = Object.entries(query)
    .filter(([k]) => k !== 'hmac')
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const expected = crypto.createHmac('sha256', secret).update(message, 'utf8').digest('hex');
  return safeEqual(expected, hmac);
}

// ── WooCommerce one-click (built-in Application Authentication endpoint) ──
// WooCommerce ships /wc-auth/v1/authorize for exactly this: the store owner
// approves ConvoCX in their own WP admin, WooCommerce generates a read/write
// key pair and POSTs it to our callback — the user never sees or types a key.

function isBlockedOutboundHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;
  if (host === '::1' || host === '0:0:0:0:0:0:0:1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) return true;
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168);
}

/** Normalize a merchant-entered store URL; null when unusable. */
export function normalizeStoreUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password) return null;
    if (isBlockedOutboundHost(u.hostname)) return null;
    const path = u.pathname.replace(/\/+$/, '');
    return `${u.protocol}//${u.host}${path}`;
  } catch {
    return null;
  }
}

export function buildWooAuthorizeUrl(
  storeUrl: string,
  opts: { state: string; returnUrl: string; callbackUrl: string; appName?: string },
): string {
  const params = new URLSearchParams({
    app_name: opts.appName ?? 'ConvoCX',
    scope: 'read_write',
    user_id: opts.state,
    return_url: opts.returnUrl,
    callback_url: opts.callbackUrl,
  });
  return `${storeUrl.replace(/\/+$/, '')}/wc-auth/v1/authorize?${params.toString()}`;
}
