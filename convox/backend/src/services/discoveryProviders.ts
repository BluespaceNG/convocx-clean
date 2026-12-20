/**
 * Optional paid discovery providers with workspace-admin keys.
 *
 * Workspace admins can save their own API key per provider in Growth →
 * Playbook. Keys are encrypted at rest with ENCRYPTION_KEY, never returned to
 * the browser, and enabled per provider. Super admins can optionally set
 * encrypted platform keys in the Admin Console; server env keys remain a
 * last-resort fallback. Billing for platform-managed fallback usage is gated
 * by the managed_discovery plan feature and metered monthly in discovery_usage.
 * OpenStreetMap stays free and requires no key.
 */
import type { Db } from './conversations';
import { encrypt, decrypt } from '../utils/crypto';
import { getPlanLimits, hasPlanFeature } from './planLimits';

export type KeyedDiscoveryProvider = 'google_places' | 'foursquare' | 'apollo' | 'brave_search' | 'companies_house';
export type DiscoveryProviderKey = 'osm' | KeyedDiscoveryProvider;

export const KEYED_DISCOVERY_PROVIDERS: KeyedDiscoveryProvider[] = [
  'google_places', 'foursquare', 'apollo', 'brave_search', 'companies_house',
];

export const DISCOVERY_PROVIDER_LABELS: Record<DiscoveryProviderKey, string> = {
  osm: 'OpenStreetMap',
  google_places: 'Google Places',
  foursquare: 'Foursquare Places',
  apollo: 'Apollo.io',
  brave_search: 'Brave Search',
  companies_house: 'Companies House',
};

export const DISCOVERY_ENV_KEYS: Record<KeyedDiscoveryProvider, string> = {
  google_places: 'GOOGLE_PLACES_API_KEY',
  foursquare: 'FOURSQUARE_API_KEY',
  apollo: 'APOLLO_API_KEY',
  brave_search: 'BRAVE_SEARCH_API_KEY',
  companies_house: 'COMPANIES_HOUSE_API_KEY',
};

export const DISCOVERY_PROVIDER_NOTES: Record<DiscoveryProviderKey, string> = {
  osm: 'Free public OpenStreetMap data (Nominatim + Overpass). No key needed.',
  google_places: 'Google Places API (New). Per-request Google billing applies; requires a website in results.',
  foursquare: 'Foursquare Places API. Free/paid plan usage applies; returns local businesses with websites and phone.',
  apollo: 'Apollo.io organization search API. Paid Apollo plan credits/API access apply; B2B company filters.',
  brave_search: 'Brave Search API. Paid query usage applies; discovers business websites from web results.',
  companies_house: 'UK Companies House Advanced Search API. Free key, UK registered companies only; no website/email included.',
};

export const DISCOVERY_SETTING_KEY = 'growth_discovery_providers';
export const PLATFORM_DISCOVERY_SETTING_KEY = 'discovery.platform_providers';
const MANAGED_DISCOVERY_DEFAULT_CAPS: Record<string, number> = {
  starter: 0, growth: 100, business: 500, unlimited: Infinity,
};

export interface DiscoveryProviderStatus {
  key: DiscoveryProviderKey;
  label: string;
  configured: boolean;
  workspaceConfigured: boolean;
  workspaceEnabled: boolean;
  serverConfigured: boolean;
  platformConfigured: boolean;
  envConfigured: boolean;
  source: 'workspace' | 'platform' | 'server' | 'none';
  keyHint: string | null;
  note: string;
}

interface StoredProviderConfig {
  enabled?: boolean;
  apiKeyEnc?: string;
}

type StoredProviders = Partial<Record<KeyedDiscoveryProvider, StoredProviderConfig>>;

async function loadStored(pg: Db, workspaceId: string | null): Promise<StoredProviders> {
  if (!workspaceId) return {};
  try {
    const { rows } = await pg.query<{ value: unknown }>(
      'SELECT value FROM workspace_settings WHERE workspace_id = $1 AND key = $2 LIMIT 1',
      [workspaceId, DISCOVERY_SETTING_KEY],
    );
    const raw = rows[0]?.value;
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as StoredProviders : {};
  } catch {
    return {};
  }
}

async function loadPlatformStored(pg: Db): Promise<StoredProviders> {
  try {
    const { rows } = await pg.query<{ value: unknown }>(
      'SELECT value FROM platform_settings WHERE key = $1 LIMIT 1',
      [PLATFORM_DISCOVERY_SETTING_KEY],
    );
    const raw = rows[0]?.value;
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as StoredProviders : {};
  } catch {
    return {};
  }
}

function decodeEncryptedKey(stored: StoredProviders, provider: KeyedDiscoveryProvider): string {
  const enc = stored[provider]?.apiKeyEnc;
  if (!enc || typeof enc !== 'string') return '';
  try { return decrypt(enc); } catch { return ''; }
}

function platformActiveKey(stored: StoredProviders, provider: KeyedDiscoveryProvider): string {
  const key = decodeEncryptedKey(stored, provider);
  if (!key || stored[provider]?.enabled === false) return '';
  return key;
}

export function serverDiscoveryKey(provider: KeyedDiscoveryProvider): string {
  return String(process.env[DISCOVERY_ENV_KEYS[provider]] ?? '').trim();
}

export async function getDiscoveryProviderStatuses(pg: Db, workspaceId: string | null): Promise<DiscoveryProviderStatus[]> {
  const stored = await loadStored(pg, workspaceId);
  const platform = await loadPlatformStored(pg);
  const statuses: DiscoveryProviderStatus[] = [{
    key: 'osm', label: DISCOVERY_PROVIDER_LABELS.osm,
    configured: true, workspaceConfigured: true, workspaceEnabled: true,
    serverConfigured: false, platformConfigured: false, envConfigured: false,
    source: 'workspace', keyHint: null,
    note: DISCOVERY_PROVIDER_NOTES.osm,
  }];
  for (const provider of KEYED_DISCOVERY_PROVIDERS) {
    const key = decodeEncryptedKey(stored, provider);
    const workspaceConfigured = Boolean(key);
    const saved = stored[provider];
    const workspaceEnabled = workspaceConfigured && saved?.enabled !== false;
    const platformKey = platformActiveKey(platform, provider);
    const platformConfigured = Boolean(platformKey);
    const envConfigured = Boolean(serverDiscoveryKey(provider));
    const serverConfigured = platformConfigured || envConfigured;
    const configured = workspaceEnabled || (!workspaceConfigured && (platformConfigured || envConfigured));
    const source: DiscoveryProviderStatus['source'] = workspaceEnabled
      ? 'workspace'
      : (!workspaceConfigured && platformKey ? 'platform' : (!workspaceConfigured && envConfigured ? 'server' : 'none'));
    statuses.push({
      key: provider,
      label: DISCOVERY_PROVIDER_LABELS[provider],
      configured,
      workspaceConfigured,
      workspaceEnabled,
      serverConfigured,
      platformConfigured,
      envConfigured,
      source,
      keyHint: key ? key.slice(-4) : null,
      note: `${DISCOVERY_PROVIDER_NOTES[provider]}${platformConfigured || envConfigured ? ' A server-level fallback key is also configured.' : ''}`,
    });
  }
  return statuses;
}

export async function resolveDiscoveryKey(
  pg: Db,
  workspaceId: string | null,
  provider: DiscoveryProviderKey,
): Promise<{ key: string | null; source: 'workspace' | 'platform' | 'server' | 'none' }> {
  if (provider === 'osm') return { key: null, source: 'none' };
  const stored = await loadStored(pg, workspaceId);
  const workspaceKey = decodeEncryptedKey(stored, provider);
  if (workspaceKey) {
    if (stored[provider]?.enabled === false) return { key: null, source: 'none' };
    return { key: workspaceKey, source: 'workspace' };
  }
  const platform = await loadPlatformStored(pg);
  const platformKey = platformActiveKey(platform, provider);
  if (platformKey) return { key: platformKey, source: 'platform' };
  const envKey = serverDiscoveryKey(provider);
  if (envKey) return { key: envKey, source: 'server' };
  return { key: null, source: 'none' };
}

export interface DiscoveryProviderSaveInput {
  providers: Partial<Record<KeyedDiscoveryProvider, {
    apiKey?: string;
    enabled?: boolean;
    clearKey?: boolean;
  }>>;
}

function validateKey(provider: KeyedDiscoveryProvider, value: string, platform = false): string {
  if (value.length < 8 || value.length > 400 || /\s/.test(value)) {
    const err = new Error(`Enter a valid ${DISCOVERY_PROVIDER_LABELS[provider]}${platform ? ' platform' : ''} API key.`);
    (err as Error & { status?: number; code?: string }).status = 422;
    (err as Error & { code?: string }).code = 'DISCOVERY_KEY_INVALID';
    throw err;
  }
  return value;
}

function applyProviderPatch(
  next: StoredProviders,
  stored: StoredProviders,
  provider: KeyedDiscoveryProvider,
  patch: { apiKey?: string; enabled?: boolean; clearKey?: boolean } | undefined,
  platform = false,
): void {
  if (!patch || (patch.apiKey === undefined && patch.enabled === undefined && patch.clearKey === undefined)) return;
  let apiKeyEnc = stored[provider]?.apiKeyEnc;
  if (patch.clearKey) apiKeyEnc = undefined;
  const submitted = patch.apiKey?.trim();
  if (submitted) apiKeyEnc = encrypt(validateKey(provider, submitted, platform));
  let enabled = patch.enabled !== undefined ? patch.enabled === true : stored[provider]?.enabled !== false;
  if (!apiKeyEnc) enabled = false;
  next[provider] = { enabled, ...(apiKeyEnc ? { apiKeyEnc } : {}) };
}

export async function saveDiscoveryProviderSettings(
  pg: Db,
  workspaceId: string | null,
  input: DiscoveryProviderSaveInput,
): Promise<DiscoveryProviderStatus[]> {
  if (!workspaceId) {
    const err = new Error('Select a workspace before saving discovery provider settings.');
    (err as Error & { status?: number; code?: string }).status = 422;
    (err as Error & { status?: number; code?: string }).code = 'WORKSPACE_REQUIRED';
    throw err;
  }
  const stored = await loadStored(pg, workspaceId);
  const next: StoredProviders = { ...stored };
  for (const provider of KEYED_DISCOVERY_PROVIDERS) {
    applyProviderPatch(next, stored, provider, input.providers?.[provider]);
  }
  await pg.query(
    `INSERT INTO workspace_settings (workspace_id, key, value, updated_at)
     VALUES ($1, $2, $3::jsonb, NOW())
     ON CONFLICT (workspace_id, key) DO UPDATE SET value = $3::jsonb, updated_at = NOW()`,
    [workspaceId, DISCOVERY_SETTING_KEY, JSON.stringify(next)],
  );
  return getDiscoveryProviderStatuses(pg, workspaceId);
}

export interface PlatformDiscoveryStatus {
  key: KeyedDiscoveryProvider;
  label: string;
  configured: boolean;
  platformConfigured: boolean;
  envConfigured: boolean;
  source: 'platform' | 'server' | 'none';
  keyHint: string | null;
  note: string;
}

export async function getPlatformDiscoveryStatuses(pg: Db): Promise<PlatformDiscoveryStatus[]> {
  const stored = await loadPlatformStored(pg);
  return KEYED_DISCOVERY_PROVIDERS.map((provider) => {
    const key = decodeEncryptedKey(stored, provider);
    const platformKey = platformActiveKey(stored, provider);
    const envConfigured = Boolean(serverDiscoveryKey(provider));
    const platformConfigured = Boolean(platformKey);
    const source: PlatformDiscoveryStatus['source'] = platformConfigured ? 'platform' : (envConfigured ? 'server' : 'none');
    return {
      key: provider,
      label: DISCOVERY_PROVIDER_LABELS[provider],
      configured: platformConfigured || envConfigured,
      platformConfigured,
      envConfigured,
      source,
      keyHint: key ? key.slice(-4) : null,
      note: DISCOVERY_PROVIDER_NOTES[provider],
    };
  });
}

export async function savePlatformDiscoverySettings(
  pg: Db,
  input: DiscoveryProviderSaveInput,
): Promise<PlatformDiscoveryStatus[]> {
  const stored = await loadPlatformStored(pg);
  const next: StoredProviders = { ...stored };
  for (const provider of KEYED_DISCOVERY_PROVIDERS) {
    applyProviderPatch(next, stored, provider, input.providers?.[provider], true);
  }
  await pg.query(
    `INSERT INTO platform_settings (key, value, updated_at)
     VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = $2::jsonb, updated_at = NOW()`,
    [PLATFORM_DISCOVERY_SETTING_KEY, JSON.stringify(next)],
  );
  return getPlatformDiscoveryStatuses(pg);
}

export interface ManagedDiscoveryQuota {
  plan: string;
  enabled: boolean;
  used: number;
  limit: number | null;
  remaining: number | null;
  allowed: boolean;
}

export async function getManagedDiscoveryQuota(
  pg: Db,
  accountId: string,
  workspaceId: string | null,
): Promise<ManagedDiscoveryQuota> {
  let plan = 'starter';
  let override: Record<string, unknown> | null = null;
  try {
    const { rows } = await pg.query<{ plan: string; limits_override: Record<string, unknown> | null }>(
      "SELECT COALESCE(plan, 'starter') AS plan, limits_override FROM accounts WHERE id = $1",
      [accountId],
    );
    plan = rows[0]?.plan ?? 'starter';
    override = rows[0]?.limits_override ?? null;
  } catch { /* defaults */ }
  let enabled = false;
  try {
    const limits = await getPlanLimits(pg as never, plan, accountId);
    enabled = hasPlanFeature(limits, 'managed_discovery');
  } catch { enabled = false; }
  let cap = MANAGED_DISCOVERY_DEFAULT_CAPS[plan] ?? 0;
  if (override && Object.prototype.hasOwnProperty.call(override, 'discoverySearches')) {
    const raw = override.discoverySearches;
    if (raw === null || raw === '' || raw === 'unlimited' || raw === -1) cap = Infinity;
    else {
      const n = Number(raw);
      if (Number.isFinite(n) && n >= 0) cap = n;
    }
  }
  if (!enabled) cap = 0;
  let used = 0;
  try {
    const { rows } = await pg.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM discovery_usage
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
         AND source IN ('platform', 'server') AND created_at >= date_trunc('month', NOW())`,
      [accountId, workspaceId],
    );
    used = Number(rows[0]?.count ?? 0);
  } catch { used = 0; }
  const limit = cap === Infinity ? null : cap;
  const remaining = cap === Infinity ? null : Math.max(0, cap - used);
  return { plan, enabled, used, limit, remaining, allowed: enabled && (cap === Infinity || used < cap) };
}

export async function recordDiscoveryUsage(
  pg: Db,
  opts: {
    accountId: string; workspaceId: string | null; provider: string;
    source: 'workspace' | 'platform' | 'server'; actorUserId?: string | null;
    resultsCount: number; query: string; location: string;
  },
): Promise<void> {
  try {
    await pg.query(
      `INSERT INTO discovery_usage (account_id, workspace_id, provider, source, action, query_count, results_count, actor_user_id, metadata)
       VALUES ($1, $2, $3, $4, 'search', 1, $5, $6, $7::jsonb)`,
      [
        opts.accountId, opts.workspaceId, opts.provider, opts.source, opts.resultsCount, opts.actorUserId ?? null,
        JSON.stringify({ query: opts.query.slice(0, 120), location: opts.location.slice(0, 160) }),
      ],
    );
  } catch { /* metering must not break the search */ }
}
