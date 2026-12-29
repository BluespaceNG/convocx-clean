import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

export const config = {
  env: process.env.NODE_ENV || 'development',
  appName: process.env.APP_NAME || 'convox',
  port: parseInt(process.env.APP_PORT || '3001', 10),
  host: process.env.APP_HOST || '0.0.0.0',
  // Fast inbound email polling (faster than the old 60s cadence, still gentle).
  emailPollIntervalMs: Math.max(2_000, parseInt(process.env.EMAIL_POLL_INTERVAL_MS || '15000', 10) || 15000),
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:3000',

  postgres: {
    host: process.env.POSTGRES_HOST || 'localhost',
    port: parseInt(process.env.POSTGRES_PORT || '5432', 10),
    database: process.env.POSTGRES_DB || 'convox',
    user: process.env.POSTGRES_USER || 'convox',
    password: process.env.POSTGRES_PASSWORD || 'convox',
    url: process.env.POSTGRES_URL || 'postgresql://convox:convox@localhost:5432/convox',
  },

  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379', 10),
    password: process.env.REDIS_PASSWORD || '',
    url: process.env.REDIS_URL || 'redis://localhost:6379',
  },

  jwt: {
    secret: process.env.JWT_SECRET ?? 'dev-secret-change-in-production',
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  },

  paystack: {
    secretKey: process.env.PAYSTACK_SECRET_KEY || '',
    plans: {
      starterMonthly: process.env.PAYSTACK_PLAN_STARTER_MONTHLY || '',
      starterAnnual: process.env.PAYSTACK_PLAN_STARTER_ANNUAL || '',
      growthMonthly: process.env.PAYSTACK_PLAN_GROWTH_MONTHLY || '',
      growthAnnual: process.env.PAYSTACK_PLAN_GROWTH_ANNUAL || '',
      businessMonthly: process.env.PAYSTACK_PLAN_BUSINESS_MONTHLY || '',
      businessAnnual: process.env.PAYSTACK_PLAN_BUSINESS_ANNUAL || '',
    },
  },

  // LEGAL 2026-12-06: external inbox provider removed. Native inbox needs no provider keys.

  meta: {
    // Meta Graph API (Facebook Messenger / Instagram DM / WhatsApp Cloud API) —
    // owned-app OAuth credentials (PRD D4, FR-3.2.2 / FR-3.2.4). Populated from
    // the vault once the ConvoCX Meta app is registered (CON-836 runbook §2).
    // Empty until then, which degrades Meta channel connect to manual
    // page-token entry.
    appId: process.env.FACEBOOK_APP_ID || '',
    appSecret: process.env.FACEBOOK_APP_SECRET || '',
    apiVersion: process.env.META_GRAPH_API_VERSION || 'v27.0',
    redirectUri: process.env.META_OAUTH_REDIRECT_URI || '',
    allowedHosts: (process.env.META_ALLOWED_HOSTS || 'staging.convocx.com,inbox.allpost.co')
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
    webhookVerifyToken: process.env.META_WEBHOOK_VERIFY_TOKEN || '',
    appVerificationStatus: process.env.META_APP_VERIFICATION_STATUS || 'pending',
  },

  instagram: {
    // Instagram API with Instagram Login ("standalone" Instagram — no
    // Facebook Page required). Credentials are the Instagram App ID/Secret
    // from App Dashboard → Instagram → API setup with Instagram login
    // (distinct from the Facebook app id/secret above). Services UI saves
    // `oauth.instagram_standalone` into platform_settings and hydration
    // overrides these env fallbacks at request time.
    appId: process.env.INSTAGRAM_APP_ID || '',
    appSecret: process.env.INSTAGRAM_APP_SECRET || '',
    apiVersion: process.env.INSTAGRAM_GRAPH_API_VERSION || process.env.META_GRAPH_API_VERSION || 'v27.0',
    redirectUri: process.env.INSTAGRAM_OAUTH_REDIRECT_URI || '',
    allowedHosts: (process.env.INSTAGRAM_ALLOWED_HOSTS || process.env.META_ALLOWED_HOSTS || 'staging.convocx.com,inbox.allpost.co')
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  },

  gmail: {
    // Owned Gmail OAuth (PRD D4, FR-3.2.5) — ConvoCX registers its own Google
    // Cloud OAuth client; no BYO credentials. Populated from the vault. Empty
    // until then degrades Email connect to generic IMAP/SMTP entry.
    clientId: process.env.GOOGLE_CLIENT_ID || process.env.GMAIL_CLIENT_ID || '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || process.env.GMAIL_CLIENT_SECRET || '',
    redirectUri: process.env.GMAIL_OAUTH_REDIRECT_URI || '',
    allowedHosts: (process.env.GMAIL_ALLOWED_HOSTS || 'staging.convocx.com,inbox.allpost.co')
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
    scopes: (process.env.GMAIL_OAUTH_SCOPES || 'https://www.googleapis.com/auth/gmail.modify')
      .split(/\s+/)
      .filter(Boolean),
  },

  x: {
    // X DM adapter (OAuth 2.0 PKCE user context, pay-per-use $0.010/DM read).
    // Empty until the X developer app is approved + budget exists; until
    // then channels stay manual-key and inbound stays mentions-only.
    clientId: process.env.X_CLIENT_ID || process.env.TWITTER_CLIENT_ID || '',
    clientSecret: process.env.X_CLIENT_SECRET || process.env.TWITTER_CLIENT_SECRET || '',
    redirectUri: process.env.X_OAUTH_REDIRECT_URI || '',
    allowedHosts: (process.env.X_ALLOWED_HOSTS || 'staging.convocx.com,inbox.allpost.co')
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  },

  tiktok: {
    // TikTok Business Messaging (open beta, VBA + privacy review).
    clientKey: process.env.TIKTOK_CLIENT_KEY || '',
    clientSecret: process.env.TIKTOK_CLIENT_SECRET || '',
    redirectUri: process.env.TIKTOK_OAUTH_REDIRECT_URI || '',
  },
  bluesky: {
    // Bluesky chat.bsky poller: handle + app password WITH the DM grant
    // (baked in at creation; without it every call is "Bad token scope").
    handle: process.env.BLUESKY_HANDLE || '',
    appPassword: process.env.BLUESKY_APP_PASSWORD || '',
  },

  encryptionKey: process.env.ENCRYPTION_KEY || '',

  allpost: {
    // AllPost (Mixpost) as OAuth2 IdP for bundle SSO (PRD B-1.1, M2).
    // Mixpost ships a native provider: {issuer}/oauth/authorize + /oauth/token
    // (authorization_code + PKCE S256, scopes: api). Human step: register a
    // client at app.allpost.co → Admin → System → OAuth apps with redirect URI
    // {ALLPOST_REDIRECT_URI}, then set the three secrets below. Empty =
    // SSO disabled (start/callback return the 501 stub contract).
    // ALLPOST_JWT_PUBLIC_KEY verifies the access-token signature (RS256);
    // obtain from Mixpost: SELECT public_key FROM mixpost_oauth_keys LIMIT 1.
    // MIXPOST_DB_* is a least-privilege read-only MySQL login on CT112 used
    // ONLY to resolve the token sub → email/name/workspaces for first login.
    enabled: process.env.ALLPOST_SSO_ENABLED === 'true',
    issuer: (process.env.ALLPOST_ISSUER || 'https://app.allpost.co/in').replace(/\/$/, ''),
    clientId: process.env.ALLPOST_CLIENT_ID || '',
    clientSecret: process.env.ALLPOST_CLIENT_SECRET || '',
    redirectUri: process.env.ALLPOST_REDIRECT_URI || '',
    jwtPublicKey: (process.env.ALLPOST_JWT_PUBLIC_KEY || '').replace(/\\n/g, '\n'),
    // Hosts allowed to initiate/complete SSO. The redirect URI must match a
    // URI registered on the Mixpost OAuth client EXACTLY, so each public
    // hostname gets its own callback (staging + inbox preview today; prod
    // hosts ride the same env at cutover). Unknown hosts get a 400, never a
    // redirect — the start endpoint must not become an open redirector.
    allowedHosts: (process.env.ALLPOST_ALLOWED_HOSTS || 'staging.convocx.com,inbox.allpost.co')
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
    // Extra modules disabled on the AllPost bundle host regardless of the
    // workspace setting (e.g. ALLPOST_DISABLED_MODULES=growth,phone,ai).
    disabledModules: (process.env.ALLPOST_DISABLED_MODULES || '')
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
    // Host(s) that run the AllPost bundle (shared SSO + billing). All other
    // hosts are standalone ConvoCX with independent login and billing.
    bundleHosts: (process.env.ALLPOST_BUNDLE_HOSTS || 'inbox.allpost.co')
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
    mixpostDb: {
      host: process.env.MIXPOST_DB_HOST || '',
      port: parseInt(process.env.MIXPOST_DB_PORT || '3306', 10),
      database: process.env.MIXPOST_DB_NAME || 'mxbluedb',
      user: process.env.MIXPOST_DB_USER || '',
      password: process.env.MIXPOST_DB_PASSWORD || '',
      // Verify the MySQL server certificate by default. Pin a private CA with
      // MIXPOST_DB_TLS_CA (PEM, literal \n accepted); only set
      // MIXPOST_DB_TLS_INSECURE=1 for a deliberately unverified LAN link.
      tlsCa: (process.env.MIXPOST_DB_TLS_CA || '').replace(/\\n/g, '\n'),
      tlsRejectUnauthorized: process.env.MIXPOST_DB_TLS_INSECURE !== '1',
    },
  },

  deployWebhookSecret: process.env.DEPLOY_WEBHOOK_SECRET || '',

  maxBodySize: process.env.MAX_BODY_SIZE || '512kb',

  isProduction: process.env.NODE_ENV === 'production',
  isStaging: process.env.NODE_ENV === 'staging',
  isDevelopment: process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'staging',
} as const;

export function validateConfig(): void {
  const errors: string[] = [];

  if (!config.jwt.secret || config.jwt.secret.length === 0) {
    errors.push('JWT_SECRET is required (got empty string)');
  }

  if (config.jwt.secret && config.jwt.secret.length < 32) {
    errors.push('JWT_SECRET must be at least 32 characters');
  }

  if (!config.encryptionKey || config.encryptionKey.length !== 64) {
    errors.push('ENCRYPTION_KEY must be a 64-character hex string (32 bytes)');
  }

  if (errors.length > 0) {
    const message = `Configuration validation failed:\n${errors.map((e) => `  - ${e}`).join('\n')}`;
    if (config.isProduction || config.isStaging) {
      console.error(message);
      process.exit(1);
    }
    if (config.isDevelopment) {
      console.warn(`WARNING: ${message}`);
    }
  }
}
