/**
 * Optional paid discovery providers with workspace-admin keys.
 *
 * Each workspace admin can save their own API key for Google Places,
 * Foursquare, Apollo.io, Brave Search and Companies House in Growth →
 * Playbook. Keys are encrypted at rest with ENCRYPTION_KEY, never returned
 * to the browser, and enabled per provider. Server env keys act as an optional
 * platform fallback when a workspace has not configured its own key.
 * OpenStreetMap stays free and requires no key.
 */
import type { Db } from './conversations';
import { encrypt, decrypt } from '../utils/crypto';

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

export interface DiscoveryProviderStatus {
  key: DiscoveryProviderKey;
  label: string;
  configured: boolean;
  workspaceConfigured: boolean;
  workspaceEnabled: boolean;
  serverConfigured: boolean;
  source: 'workspace' | 'server' | 'none';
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

function decodeWorkspaceKey(stored: StoredProviders, provider: KeyedDiscoveryProvider): string {
  const enc = stored[provider]?.apiKeyEnc;
  if (!enc || typeof enc !== 'string') return '';
  try { return decrypt(enc); } catch { return ''; }
}

export function serverDiscoveryKey(provider: KeyedDiscoveryProvider): string {
  return String(process.env[DISCOVERY_ENV_KEYS[provider]] ?? '').trim();
}

export async function getDiscoveryProviderStatuses(pg: Db, workspaceId: string | null): Promise<DiscoveryProviderStatus[]> {
  const stored = await loadStored(pg, workspaceId);
  const statuses: DiscoveryProviderStatus[] = [{
    key: 'osm', label: DISCOVERY_PROVIDER_LABELS.osm,
    configured: true, workspaceConfigured: true, workspaceEnabled: true,
    serverConfigured: false, source: 'workspace', keyHint: null,
    note: DISCOVERY_PROVIDER_NOTES.osm,
  }];
  for (const provider of KEYED_DISCOVERY_PROVIDERS) {
    const key = decodeWorkspaceKey(stored, provider);
    const workspaceConfigured = Boolean(key);
    const saved = stored[provider];
    // A saved workspace key is enabled unless explicitly disabled; if no
    // workspace key exists, server env keys are the fallback.
    const workspaceEnabled = workspaceConfigured && saved?.enabled !== false;
    const serverConfigured = Boolean(serverDiscoveryKey(provider));
    const configured = workspaceEnabled || (!workspaceConfigured && serverConfigured);
    const source: DiscoveryProviderStatus['source'] = workspaceEnabled ? 'workspace' : (!workspaceConfigured && serverConfigured ? 'server' : 'none');
    statuses.push({
      key: provider,
      label: DISCOVERY_PROVIDER_LABELS[provider],
      configured,
      workspaceConfigured,
      workspaceEnabled,
      serverConfigured,
      source,
      keyHint: key ? key.slice(-4) : null,
      note: `${DISCOVERY_PROVIDER_NOTES[provider]}${serverConfigured ? ' A server-level fallback key is also configured.' : ''}`,
    });
  }
  return statuses;
}

export async function resolveDiscoveryKey(
  pg: Db,
  workspaceId: string | null,
  provider: DiscoveryProviderKey,
): Promise<{ key: string | null; source: 'workspace' | 'server' | 'none' }> {
  if (provider === 'osm') return { key: null, source: 'none' };
  const stored = await loadStored(pg, workspaceId);
  const workspaceKey = decodeWorkspaceKey(stored, provider);
  if (workspaceKey) {
    if (stored[provider]?.enabled === false) return { key: null, source: 'none' };
    return { key: workspaceKey, source: 'workspace' };
  }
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
    const patch = input.providers?.[provider];
    if (!patch || (patch.apiKey === undefined && patch.enabled === undefined && patch.clearKey === undefined)) continue;
    let apiKeyEnc = stored[provider]?.apiKeyEnc;
    if (patch.clearKey) apiKeyEnc = undefined;
    const submitted = patch.apiKey?.trim();
    if (submitted) {
      if (submitted.length < 8 || submitted.length > 400 || /\s/.test(submitted)) {
        const err = new Error(`Enter a valid ${DISCOVERY_PROVIDER_LABELS[provider]} API key.`);
        (err as Error & { status?: number; code?: string }).status = 422;
        (err as Error & { status?: number; code?: string }).code = 'DISCOVERY_KEY_INVALID';
        throw err;
      }
      apiKeyEnc = encrypt(submitted);
    }
    let enabled = patch.enabled !== undefined ? patch.enabled === true : stored[provider]?.enabled !== false;
    if (!apiKeyEnc) enabled = false;
    next[provider] = { enabled, ...(apiKeyEnc ? { apiKeyEnc } : {}) };
  }
  await pg.query(
    `INSERT INTO workspace_settings (workspace_id, key, value, updated_at)
     VALUES ($1, $2, $3::jsonb, NOW())
     ON CONFLICT (workspace_id, key) DO UPDATE SET value = $3::jsonb, updated_at = NOW()`,
    [workspaceId, DISCOVERY_SETTING_KEY, JSON.stringify(next)],
  );
  return getDiscoveryProviderStatuses(pg, workspaceId);
}
