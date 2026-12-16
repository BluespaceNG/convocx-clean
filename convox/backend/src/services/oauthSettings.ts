/**
 * Settings-backed OAuth credentials (Mixpost ServiceManager parity).
 *
 * Mixpost stores each provider's OAuth client config in the `services` table
 * (encrypted) and consults it at connect time via ServiceManager, with the
 * admin Services UI as the single place to manage it. ConvoCX equivalent:
 * the admin Services page writes `oauth.<provider>` objects into
 * platform_settings; this module hydrates those values onto the runtime
 * `config` singleton so every OAuth route/service (metaGraph, gmail,
 * xOAuth, tiktokOAuth, whatsappOAuth, webhooks) uses them without each
 * consumer needing a signature change.
 *
 * Precedence: platform_settings (DB, admin-managed) OVER process.env.
 * Falls back to env when a provider has no settings row or an incomplete
 * pair, so staging keeps working before an admin saves anything.
 *
 * Hydration errors are swallowed (log + keep env) — a broken/unavailable
 * settings store must never take down OAuth or webhook routes.
 */
import type { Pool } from 'pg';
import { config } from '../config';

/** Short TTL so admin saves take effect quickly without a DB hit per request. */
const CACHE_TTL_MS = 15_000;

interface ServiceConfig {
  appId?: string;
  appSecret?: string;
  apiVersion?: string;
  tier?: string;
  active?: boolean;
  webhooks?: boolean;
}

type ServiceSettings = Record<string, ServiceConfig | undefined>;

let cache: { at: number; data: ServiceSettings } | null = null;

/** Drop the memoized settings snapshot (admin save / tests). */
export function invalidateOAuthSettingsCache(): void {
  cache = null;
}

/** Test hook: drop the memoized settings snapshot. */
export function resetOAuthSettingsCacheForTests(): void {
  invalidateOAuthSettingsCache();
}

/**
 * Is a channel OAuth provider allowed to start new connections?
 *
 * Super admins can deactivate any provider from Services (saved as
 * `oauth.<provider>.active = false`) to hide a not-yet-configured provider
 * or switch off a live one without deleting its credentials. Missing rows
 * stay enabled so env-configured deployments keep working; only an explicit
 * `active: false` disables the provider.
 */
export async function isChannelOAuthEnabled(pg: Pool | undefined, providerId: string): Promise<boolean> {
  if (!pg) return true;
  try {
    const services = await loadServiceSettings(pg);
    const row = services[providerId];
    if (!row) return true;
    return row.active !== false;
  } catch {
    return true;
  }
}

/** Sync test/utility variant for an already-loaded settings snapshot. */
export function isProviderActiveInSettings(services: ServiceSettings, providerId: string): boolean {
  const row = services[providerId];
  return !row || row.active !== false;
}

export async function loadServiceSettings(pg: Pool): Promise<ServiceSettings> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.data;

  const { rows } = await pg.query<{ key: string; value: unknown }>(
    "SELECT key, value FROM platform_settings WHERE key LIKE 'oauth.%'",
  );

  const data: ServiceSettings = {};
  for (const row of rows) {
    const name = row.key.slice('oauth.'.length);
    let parsed: unknown = row.value;
    if (typeof parsed === 'string') {
      try {
        parsed = JSON.parse(parsed);
      } catch {
        continue;
      }
    }
    if (parsed && typeof parsed === 'object') data[name] = parsed as ServiceConfig;
  }

  cache = { at: Date.now(), data };
  return data;
}

/**
 * Hydrate config.meta / config.gmail / config.x / config.tiktok from
 * platform_settings. Only overwrites fields the settings rows actually
 * provide, and only complete credential pairs (id + secret) so a half-saved
 * form can never blank out working env credentials.
 *
 * Provider key mapping (Services page ids → config blocks):
 * - facebook / instagram / whatsapp → config.meta (one Meta app serves all
 *   three; facebook row wins, then instagram, then whatsapp — Mixpost shares
 *   the `facebook` service for facebook_page + instagram the same way)
 * - email (Gmail) → config.gmail (appId = Google Client ID)
 * - twitter (X) → config.x (appId = Client ID)
 * - tiktok → config.tiktok (appId = Client key)
 */
type Writable<T> = { -readonly [K in keyof T]: T[K] };

interface InstagramLoginConfig {
  appId: string;
  appSecret: string;
  apiVersion: string;
  redirectUri: string;
}

export async function hydrateOAuthConfig(pg: Pool): Promise<void> {
  const services = await loadServiceSettings(pg);
  const meta = config.meta as Writable<typeof config.meta>;
  const gmail = config.gmail as Writable<typeof config.gmail>;
  const x = config.x as Writable<typeof config.x>;
  const tiktok = config.tiktok as Writable<typeof config.tiktok>;
  const instagram = (config as unknown as { instagram?: InstagramLoginConfig }).instagram;

  const metaSrc = services.facebook ?? services.instagram ?? services.whatsapp;
  if (metaSrc?.appId && metaSrc.appSecret) {
    meta.appId = metaSrc.appId;
    meta.appSecret = metaSrc.appSecret;
    if (metaSrc.apiVersion) meta.apiVersion = metaSrc.apiVersion;
  }

  const gmailSrc = services.email;
  if (gmailSrc?.appId && gmailSrc.appSecret) {
    gmail.clientId = gmailSrc.appId;
    gmail.clientSecret = gmailSrc.appSecret;
  }

  const xSrc = services.twitter;
  if (xSrc?.appId && xSrc.appSecret) {
    x.clientId = xSrc.appId;
    x.clientSecret = xSrc.appSecret;
  }

  const ttSrc = services.tiktok;
  if (ttSrc?.appId && ttSrc.appSecret) {
    tiktok.clientKey = ttSrc.appId;
    tiktok.clientSecret = ttSrc.appSecret;
  }

  // Standalone Instagram (Instagram API with Instagram Login) uses its own
  // Instagram App ID / Secret, separate from the Meta/Facebook app above.
  const igLoginSrc = services.instagram_standalone;
  if (instagram && igLoginSrc?.appId && igLoginSrc.appSecret) {
    instagram.appId = igLoginSrc.appId;
    instagram.appSecret = igLoginSrc.appSecret;
    if (igLoginSrc.apiVersion) instagram.apiVersion = igLoginSrc.apiVersion;
  }
}
